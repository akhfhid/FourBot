import { mkdirSync, writeFileSync, unlinkSync, existsSync, readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { Client, REST, Routes, ButtonStyle, MessageFlags, type Interaction } from 'discord.js'
import { config } from '../config'
import { upsertFeature } from '../lib/db'
import type { FourBotPlugin } from './types'

const SELF_DIR = import.meta.dir
const PENDING_DIR = join(SELF_DIR, 'pending')
const MAX_CODE_LENGTH = 15_000

/** Pola berbahaya yang dilarang di kode plugin (isolasi: tanpa IO/network/proses). */
const FORBIDDEN = [
  'child_process',
  'node:fs',
  'node:net',
  'node:http',
  'node:https',
  'Bun.spawn',
  'Bun.write',
  'Bun.file',
  'process.env',
  'process.exit',
  'process.kill',
  'eval(',
  'Function(',
  'fetch(',
]

interface Proposal {
  key: string
  label: string
  code: string
  description: string
  proposedBy: string
  pendingFile: string
  messageId?: string
}

const proposals = new Map<string, Proposal>()

function safeKey(key: string): string | null {
  const k = key.trim().toLowerCase().replace(/\s+/g, '-')
  return /^[a-z0-9][a-z0-9-]{1,31}$/.test(k) ? k : null
}

/** Client ID dari token (segmen pertama token = base64 application id). */
function clientIdFromToken(): string {
  try {
    return Buffer.from(config.discordToken.split('.')[0], 'base64').toString('utf8').replace(/\D/g, '')
  } catch {
    return process.env.DISCORD_CLIENT_ID ?? ''
  }
}

export interface ProposeInput {
  key: string
  label: string
  description: string
  code: string
  proposedBy: string
}

/** Hasil validasi proposal sebelum dikirim ke admin channel. */
export function validateProposal(input: ProposeInput): { ok: true; key: string } | { ok: false; error: string } {
  if (!config.ownerId || input.proposedBy !== config.ownerId) {
    return { ok: false, error: 'DITOLAK: hanya owner bot yang bisa mengusulkan kode plugin.' }
  }
  const key = safeKey(input.key)
  if (!key) return { ok: false, error: "Key tidak valid. Format: kebab-case 2-32 char, mis. 'coinflip'." }
  if (proposals.has(key)) return { ok: false, error: `Proposal '${key}' sudah ada dan masih menunggu keputusan.` }
  if (input.code.length > MAX_CODE_LENGTH) {
    return { ok: false, error: `Kode terlalu panjang (${input.code.length} > ${MAX_CODE_LENGTH} char).` }
  }
  const lower = input.code.toLowerCase()
  const forbidden = FORBIDDEN.filter((p) => lower.includes(p.toLowerCase()))
  if (forbidden.length > 0) {
    return { ok: false, error: `Kode memuat pola terlarang untuk plugin: ${forbidden.join(', ')}.` }
  }
  if (!/export\s+(const|let)\s+key/.test(input.code) || !/export\s+(async\s+)?function\s+execute/.test(input.code)) {
    return { ok: false, error: "Kode harus export 'key', 'data', dan 'execute' (lihat template di deskripsi tool)." }
  }
  if (!existsSync(PENDING_DIR)) mkdirSync(PENDING_DIR, { recursive: true })
  return { ok: true, key }
}

/** Tulis file pending dan kirim embed approve/reject ke channel admin. */
export async function proposePlugin(client: Client, input: ProposeInput): Promise<{ ok: true; key: string } | { ok: false; error: string }> {
  const v = validateProposal(input)
  if (!v.ok) return v

  const pendingFile = join(PENDING_DIR, `${v.key}.plugin.ts`)
  writeFileSync(pendingFile, input.code, 'utf8')

  const preview = input.code.length > 1400 ? input.code.slice(0, 1400) + '\n// ... (dipotong)' : input.code
  const channel = await client.channels.fetch(config.adminChannelId).catch(() => null)
  if (!channel || !channel.isTextBased() || !('send' in channel)) {
    unlinkSync(pendingFile)
    return { ok: false, error: 'Channel admin tidak tersedia — proposal dibatalkan.' }
  }

  const msg = await channel.send({
    content: `<@${config.ownerId}> **PROPOSAL PLUGIN BARU** — perlu approve kamu`,
    embeds: [
      {
        title: `🧩 Plugin: ${input.label} (${v.key})`,
        description: input.description || '-',
        fields: [{ name: 'Kode (preview)', value: `\`\`\`ts\n${preview}\n\`\`\`` }],
        footer: { text: `usul dari: ${input.proposedBy} · file: pending/${v.key}.plugin.ts` },
        color: 0xfeb737,
      },
    ],
    components: [
      {
        type: 1,
        components: [
          { type: 2, style: ButtonStyle.Success, label: '✅ Approve & Restart', customId: `plugin:approve:${v.key}`, emoji: undefined },
          { type: 2, style: ButtonStyle.Danger, label: '❌ Tolak', customId: `plugin:reject:${v.key}`, emoji: undefined },
        ],
      },
    ],
  })

  proposals.set(v.key, { key: v.key, label: input.label, code: input.code, description: input.description, proposedBy: input.proposedBy, pendingFile, messageId: msg.id })
  console.log(`[plugins] proposal '${v.key}' menunggu approve`)
  return { ok: true, key: v.key }
}

/** Kembalikan isi file pending (untuk embed ulang / cek). */
export function getPendingCode(key: string): string | null {
  const f = join(PENDING_DIR, `${safeKey(key) ?? ''}.plugin.ts`)
  return existsSync(f) ? readFileSync(f, 'utf8') : null
}

/** Hapus proposal (tolak). */
function rejectProposal(key: string): string {
  const p = proposals.get(key)
  if (p && existsSync(p.pendingFile)) unlinkSync(p.pendingFile)
  proposals.delete(key)
  return `Proposal '${key}' ditolak, file pending dihapus.`
}

/** Approve: pindahkan pending -> aktif, deploy command global, restart proses. */
async function approveProposal(client: Client, key: string): Promise<string> {
  const p = proposals.get(key)
  const pendingFile = p?.pendingFile ?? join(PENDING_DIR, `${key}.plugin.ts`)
  if (!existsSync(pendingFile)) return `Tidak ada file pending untuk '${key}'.`

  const activeFile = join(SELF_DIR, `${key}.plugin.ts`)
  try {
    // Validasi dulu: import file pending, cek bentuk modulnya.
    const mod = (await import(`${pendingFile}?t=${Date.now()}`)) as Partial<FourBotPlugin>
    if (!mod.key || !mod.data || typeof mod.execute !== 'function') {
      unlinkSync(pendingFile)
      return `Kode '${key}' tidak valid (butuh export key, data, execute) — file pending dihapus.`
    }

    writeFileSync(activeFile, readFileSync(pendingFile, 'utf8'), 'utf8')
    unlinkSync(pendingFile)
    proposals.delete(key)

    // Daftarkan slash command plugin secara GLOBAL (propagasi bisa beberapa menit).
    try {
      const clientId = clientIdFromToken()
      const rest = new REST().setToken(config.discordToken)
      await rest.put(Routes.applicationCommands(clientId), { body: [mod.data] })
    } catch (err) {
      console.error('[plugins] deploy command gagal (plugin tetap aktif setelah restart):', err)
    }

    // Catat di registry fitur supaya AI tahu.
    upsertFeature({
      key: `plugin-${key}`,
      label: p?.label ?? `Plugin ${key}`,
      description: p?.description ?? `Plugin slash command /${key} (dibuat lewat chat AI + approve owner).`,
      status: 'on',
      kind: 'dynamic',
      createdBy: p?.proposedBy ?? config.ownerId,
    })
  } catch (err) {
    if (existsSync(pendingFile)) unlinkSync(pendingFile)
    proposals.delete(key)
    return `Gagal mengaktifkan '${key}': ${String(err).slice(0, 200)}. File pending dihapus.`
  }

  console.log(`[plugins] '${key}' di-approve oleh owner — restart...`)
  setTimeout(() => restartProcess(client), 2000)
  return `Plugin '${key}' aktif. Bot akan restart dalam 2 detik untuk memuatnya.`
}

/** Restart: coba spawn proses baru (Windows & Linux), lalu exit. */
async function restartProcess(client: Client): Promise<void> {
  console.log('[plugins] memuat ulang proses bot...')
  let relaunch = false
  try {
    const child = Bun.spawn(['bun', 'run', 'src/index.ts'], {
      cwd: process.cwd(),
      stdout: 'inherit',
      stderr: 'inherit',
    })
    child.unref?.()
    relaunch = true
  } catch (err) {
    console.error('[plugins] spawn gagal (biarkan systemd/supervisor yang restart):', err)
  }

  // Kirim pesan terakhir kalau sempat, maksimal 2 detik.
  try {
    const channel = client.channels.cache.get(config.adminChannelId)
    if (channel?.isTextBased() && 'send' in channel) {
      await Promise.race([
        (channel.send as (o: unknown) => Promise<unknown>)({
          content: `♻️ Restart untuk memuat plugin baru — ${relaunch ? 'proses baru sudah diluncurkan' : 'menunggu systemd menghidupkan ulang'}`,
        }),
        new Promise((r) => setTimeout(r, 2000)),
      ])
    }
  } catch {}
  process.exit(relaunch ? 0 : 1)
}

/** Pasang listener tombol approve/reject (owner-only). */
export function initPluginManager(client: Client): void {
  client.on('interactionCreate', async (interaction: Interaction) => {
    try {
      if (!interaction.isButton()) return
      if (!interaction.customId.startsWith('plugin:')) return
      if (interaction.user.id !== config.ownerId) {
        await interaction.reply({ content: ' tombol ini khusus owner bot.', flags: MessageFlags.Ephemeral }).catch(() => {})
        return
      }

      const [, action, keyRaw] = interaction.customId.split(':')
      const key = safeKey(keyRaw ?? '')
      if (!key) return void interaction.reply({ content: 'key tidak valid.', flags: MessageFlags.Ephemeral }).catch(() => {})

      await interaction.deferUpdate()
      const result = action === 'approve' ? await approveProposal(client, key) : rejectProposal(key)
      await interaction.message.edit({ content: `> ${result}`, components: [] }).catch(() => {})
      console.log(`[plugins] ${action} '${key}' oleh owner: ${result}`)
    } catch (err) {
      console.error('[plugins] button error:', err)
    }
  })
}
