import { mkdirSync, writeFileSync, unlinkSync, existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { Client, REST, Routes, ButtonStyle, MessageFlags, Events, type Interaction } from 'discord.js'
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
  /** Channel tempat request fitur dibuat — untuk kabarin "fitur udah jadi". */
  originChannelId?: string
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
  /** Channel tempat user meminta fitur — dipakai untuk notifikasi hasil. */
  originChannelId?: string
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

/** Tulis file pending + metadata json (biar selamat dari restart), kirim embed approve/reject ke channel admin. */
export async function proposePlugin(client: Client, input: ProposeInput): Promise<{ ok: true; key: string } | { ok: false; error: string }> {
  const v = validateProposal(input)
  if (!v.ok) return v

  const pendingFile = join(PENDING_DIR, `${v.key}.plugin.ts`)
  const metaFile = join(PENDING_DIR, `${v.key}.json`)
  writeFileSync(pendingFile, input.code, 'utf8')
  writeFileSync(
    metaFile,
    JSON.stringify({ key: v.key, label: input.label, description: input.description, proposedBy: input.proposedBy, originChannelId: input.originChannelId ?? null }),
    'utf8',
  )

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
          { type: 2, style: ButtonStyle.Success, label: '✅ Approve & Aktifkan', customId: `plugin:approve:${v.key}`, emoji: undefined },
          { type: 2, style: ButtonStyle.Danger, label: '❌ Tolak', customId: `plugin:reject:${v.key}`, emoji: undefined },
        ],
      },
    ],
  })

  proposals.set(v.key, { key: v.key, label: input.label, code: input.code, description: input.description, proposedBy: input.proposedBy, pendingFile, originChannelId: input.originChannelId, messageId: msg.id })
  // simpan messageId ke metadata juga, biar restore bisa cek pesan lama
  writeFileSync(metaFile, JSON.stringify({ key: v.key, label: input.label, description: input.description, proposedBy: input.proposedBy, originChannelId: input.originChannelId ?? null, messageId: msg.id }), 'utf8')
  console.log(`[plugins] proposal '${v.key}' menunggu approve (metadata tersimpan di ${metaFile})`)
  return { ok: true, key: v.key }
}

/** Kembalikan isi file pending (untuk embed ulang / cek). */
export function getPendingCode(key: string): string | null {
  const f = join(PENDING_DIR, `${safeKey(key) ?? ''}.plugin.ts`)
  return existsSync(f) ? readFileSync(f, 'utf8') : null
}

/** Muat metadata proposal dari disk (kalau proses baru selesai restart). */
function loadMeta(key: string): Partial<Proposal> {
  const metaFile = join(PENDING_DIR, `${key}.json`)
  try {
    return JSON.parse(readFileSync(metaFile, 'utf8')) as Partial<Proposal>
  } catch {
    return {}
  }
}

function deleteMeta(key: string): void {
  try {
    unlinkSync(join(PENDING_DIR, `${key}.json`))
  } catch {}
}

/** Approve: pindahkan pending -> aktif, hot-load langsung ke registry (tanpa restart). */
async function approveProposal(client: Client, key: string): Promise<string> {
  // Metadata bisa hilang dari memori (setelah restart) — ambil dari disk.
  const p = proposals.get(key) ?? { key, pendingFile: join(PENDING_DIR, `${key}.plugin.ts`), ...loadMeta(key) } as Proposal
  const pendingFile = p.pendingFile ?? join(PENDING_DIR, `${key}.plugin.ts`)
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
    deleteMeta(key)
    proposals.delete(key)

    // ---- HOT LOAD: daftarkan langsung ke registry command runtime ----
    const { commands } = await import('../bot/commands')
    if (commands.has(mod.key)) {
      return `Command '/${mod.key}' sudah ada di registry — plugin tidak dimuat ulang.`
    }
    commands.set(mod.key, {
      data: mod.data as never,
      execute: mod.execute.bind(mod),
    })

    // Daftarkan slash command: PER-GUILD (instan) + GLOBAL (untuk guild baru).
    // Body = SEMUA command biar PUT overwrite nggak menghapus yang lain.
    try {
      const { commandDataAsync } = await import('../bot/commands')
      const body = await commandDataAsync()
      const clientId = clientIdFromToken()
      const rest = new REST().setToken(config.discordToken)

      await Promise.allSettled(
        client.guilds.cache.map((g) =>
          rest.put(Routes.applicationGuildCommands(clientId, g.id), { body }).then(() => console.log(`[plugins] command terdeploy instan ke guild ${g.id}`)),
        ),
      )
      await rest.put(Routes.applicationCommands(clientId), { body }).catch((err) => console.error('[plugins] deploy global gagal:', err))
    } catch (err) {
      console.error('[plugins] deploy command ke Discord gagal (tetap hot-loaded):', err)
      return `Plugin '${key}' hot-loaded, TAPI gagal deploy ke Discord API: ${String(err).slice(0, 150)}. Command mungkin baru muncul setelah restart berikutnya.`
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
    // Hot load gagal (mis. sintaks error yang lolos scan) — rollback bersih.
    if (existsSync(activeFile)) unlinkSync(activeFile)
    if (existsSync(pendingFile)) unlinkSync(pendingFile)
    deleteMeta(key)
    proposals.delete(key)
    const { commands } = await import('../bot/commands')
    if (commands.has(key)) commands.delete(key)
    return `Gagal hot-load '${key}': ${String(err).slice(0, 200)}. File di-rollback, tidak ada perubahan.`
  }

  console.log(`[plugins] '${key}' di-approve & hot-loaded oleh owner (tanpa restart)`)

  // Kabarin channel tempat request dibuat (kalau beda dengan channel admin).
  if (p?.originChannelId && p.originChannelId !== config.adminChannelId) {
    try {
      const origin = await client.channels.fetch(p.originChannelId)
      if (origin?.isTextBased() && 'send' in origin) {
        await origin.send(
          `<@${p.proposedBy}> ✅ **/${key}** udah di-approve <@${config.ownerId}> dan LANGSUNG AKTIF! (${p.label})\n` +
            `Kalau command-nya belum muncul di daftar, tunggu beberapa menit — Discord lagi propagasi.`,
        )
      }
    } catch (err) {
      console.error('[plugins] gagal kirim notifikasi ke channel asal:', err)
    }
  }

  return `Plugin '${key}' LANGSUNG AKTIF (tanpa restart). /${key} muncul di Discord dalam beberapa menit (propagasi Discord).`
}

/** Tolak proposal + kabarin channel asal. */
function rejectProposal(key: string, client?: Client): string {
  const p = proposals.get(key) ?? { key, pendingFile: join(PENDING_DIR, `${key}.plugin.ts`), ...loadMeta(key) } as Proposal
  if (existsSync(p.pendingFile)) unlinkSync(p.pendingFile)
  deleteMeta(key)
  proposals.delete(key)

  if (p?.originChannelId && client) {
    client.channels
      .fetch(p.originChannelId)
      .then((origin) => {
        if (origin?.isTextBased() && 'send' in origin) {
          void origin.send(`<@${p.proposedBy}> ❌ Proposal **${p.label}** (${key}) ditolak <@${config.ownerId}>. Mau minta revisi? Tinggal tag bot lagi.`)
        }
      })
      .catch(() => {})
  }

  return `Proposal '${key}' ditolak, file pending dihapus.`
}

/** Restart: strategi per-platform. Windows: spawn detached via Start-Process. Linux (systemd): exit(1) agar systemd menghidupkan ulang. */
async function restartProcess(client: Client): Promise<void> {
  console.log('[plugins] memuat ulang proses bot...')
  // Di bawah systemd (INVOCATION_ID di-set), jangan spawn anak — cukup exit non-zero,
  // systemd (Restart=on-failure) yang hidupkan ulang. Anak proses justru dibunuh systemd.
  const systemdManaged = !!process.env.INVOCATION_ID

  let relaunch = false
  if (!systemdManaged) {
    try {
      if (process.platform === 'win32') {
        // Windows: Start-Process bikin proses benar-benar terpisah (tidak ikut mati saat parent exit).
        const cwd = process.cwd().replace(/'/g, "''")
        Bun.spawn(
          ['powershell', '-NoProfile', '-Command', `Start-Process bun -ArgumentList 'run','src/index.ts' -WorkingDirectory '${cwd}' -WindowStyle Hidden`],
          { stdout: 'ignore', stderr: 'ignore' },
        )
      } else {
        const child = Bun.spawn(['bun', 'run', 'src/index.ts'], {
          cwd: process.cwd(),
          stdout: 'ignore',
          stderr: 'ignore',
        })
        child.unref?.()
      }
      relaunch = true
    } catch (err) {
      console.error('[plugins] spawn gagal (biarkan supervisor yang restart):', err)
    }
  }

  // Kirim pesan terakhir kalau sempat, maksimal 2 detik.
  try {
    const channel = client.channels.cache.get(config.adminChannelId)
    if (channel?.isTextBased() && 'send' in channel) {
      await Promise.race([
        (channel.send as (o: unknown) => Promise<unknown>)({
          content: `♻️ Restart untuk memuat plugin baru — ${systemdManaged ? 'systemd menghidupkan ulang' : relaunch ? 'proses baru sudah diluncurkan' : 'menunggu supervisor'}`,
        }),
        new Promise((r) => setTimeout(r, 2000)),
      ])
    }
  } catch {}
  process.exit(systemdManaged || relaunch ? 0 : 1)
}

/**
 * Restore proposal yang pending saat bot mati/restart:
 * muat metadata dari disk + kirim ulang embed approve kalau pesan aslinya nggak ada.
 */
async function restorePendingProposals(client: Client): Promise<void> {
  if (!existsSync(PENDING_DIR)) return
  const jsons = readdirSync(PENDING_DIR).filter((f) => f.endsWith('.json'))
  for (const jf of jsons) {
    const key = jf.replace('.json', '')
    const meta = loadMeta(key)
    const pendingFile = join(PENDING_DIR, `${key}.plugin.ts`)
    if (!existsSync(pendingFile)) {
      deleteMeta(key)
      continue
    }
    const code = readFileSync(pendingFile, 'utf8')
    proposals.set(key, {
      key,
      label: meta.label ?? `Plugin ${key}`,
      code,
      description: meta.description ?? '',
      proposedBy: meta.proposedBy ?? config.ownerId,
      pendingFile,
      originChannelId: meta.originChannelId,
    })
    console.log(`[plugins] proposal '${key}' di-restore dari disk`)

    // Coba kirim ulang embed approve (kalau pesan lama nggak ketemu).
    try {
      const channel = await client.channels.fetch(config.adminChannelId)
      if (channel?.isTextBased() && 'send' in channel) {
        if (meta.messageId) {
          const old = await channel.messages.fetch(meta.messageId).catch(() => null)
          if (old && old.components.length > 0) continue // masih ada, jangan spam
        }
        const preview = code.length > 1400 ? code.slice(0, 1400) + '\n// ... (dipotong)' : code
        const msg = await channel.send({
          content: `<@${meta.proposedBy ?? config.ownerId}> proposal plugin '**${meta.label ?? key}**' belum diberesin (bot sempat restart) — tolong diputusin ya`,
          embeds: [
            {
              title: `🧩 Plugin: ${meta.label ?? key} (${key})`,
              description: meta.description || '-',
              fields: [{ name: 'Kode (preview)', value: `\`\`\`ts\n${preview}\n\`\`\`` }],
              footer: { text: `usul dari: ${meta.proposedBy ?? config.ownerId} · file: pending/${key}.plugin.ts` },
              color: 0xfeb737,
            },
          ],
          components: [
            {
              type: 1,
              components: [
                { type: 2, style: ButtonStyle.Success, label: '✅ Approve & Aktifkan', customId: `plugin:approve:${key}`, emoji: undefined },
                { type: 2, style: ButtonStyle.Danger, label: '❌ Tolak', customId: `plugin:reject:${key}`, emoji: undefined },
              ],
            },
          ],
        })
        const p = proposals.get(key)
        if (p) p.messageId = msg.id
      }
    } catch (err) {
      console.error(`[plugins] gagal kirim ulang embed proposal '${key}':`, err)
    }
  }
}

/** Pasang listener tombol approve/reject (owner-only). */
export function initPluginManager(client: Client): void {
  client.once(Events.ClientReady, () => {
    void restorePendingProposals(client).catch((err) => console.error('[plugins] restore gagal:', err))
  })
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
      const result = action === 'approve' ? await approveProposal(client, key) : rejectProposal(key, client)
      await interaction.message.edit({ content: `> ${result}`, components: [] }).catch(() => {})
      console.log(`[plugins] ${action} '${key}' oleh owner: ${result}`)
    } catch (err) {
      console.error('[plugins] button error:', err)
    }
  })
}
