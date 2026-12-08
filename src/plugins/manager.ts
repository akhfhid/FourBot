import { mkdirSync, writeFileSync, unlinkSync, existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { Client, REST, Routes, ButtonStyle, MessageFlags, Events, type Interaction } from 'discord.js'
import { config } from '../config'
import { upsertPlugin, deletePlugin, getPlugin } from '../lib/db'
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
  /** Guild tempat request fitur dibuat — command aktif CUMA di sini. */
  guildId: string
  label: string
  code: string
  description: string
  proposedBy: string
  pendingFile: string
  /** Channel tempat request fitur dibuat — untuk kabarin "fitur udah jadi". */
  originChannelId?: string
  messageId?: string
}

/** Key map proposal: key+guildId (plugin per-guild, key sama bisa ada di guild lain). */
function proposalId(key: string, guildId: string): string {
  return `${key}:${guildId}`
}

const proposals = new Map<string, Proposal>()

function safeKey(key: string): string | null {
  const k = key.trim().toLowerCase().replace(/\s+/g, '-')
  return /^[a-z0-9][a-z0-9-]{1,31}$/.test(k) ? k : null
}

/** Guild ID Discord: angka saja. */
function safeGuildId(guildId: string | undefined | null): string | null {
  const g = (guildId ?? '').trim()
  return /^\d{5,25}$/.test(g) ? g : null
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
  /** Siapa pun boleh mengusulkan sekarang — bukan cuma owner. */
  proposedBy: string
  /** Guild tempat request dibuat — WAJIB (tolak kalau DM). */
  guildId: string
  /** Channel tempat user meminta fitur — dipakai untuk notifikasi hasil. */
  originChannelId?: string
}

/** Hasil validasi proposal sebelum dikirim ke admin channel. */
export function validateProposal(input: ProposeInput): { ok: true; key: string; guildId: string } | { ok: false; error: string } {
  const guildId = safeGuildId(input.guildId)
  if (!guildId) {
    return { ok: false, error: 'DITOLAK: plugin hanya bisa diusulkan dari dalam server (bukan DM), dan guild-nya harus valid.' }
  }
  const key = safeKey(input.key)
  if (!key) return { ok: false, error: "Key tidak valid. Format: kebab-case 2-32 char, mis. 'coinflip'." }
  if (proposals.has(proposalId(key, guildId))) {
    return { ok: false, error: `Proposal '${key}' di server ini sudah ada dan masih menunggu keputusan.` }
  }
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
  return { ok: true, key, guildId }
}

/** Tulis file pending + metadata json (biar selamat dari restart), kirim embed approve/reject ke channel admin. */
export async function proposePlugin(client: Client, input: ProposeInput): Promise<{ ok: true; key: string } | { ok: false; error: string }> {
  const v = validateProposal(input)
  if (!v.ok) return v
  const { key, guildId } = v

  const pendingFile = join(PENDING_DIR, `${key}.${guildId}.plugin.ts`)
  const metaFile = join(PENDING_DIR, `${key}.${guildId}.json`)
  writeFileSync(pendingFile, input.code, 'utf8')
  writeFileSync(
    metaFile,
    JSON.stringify({ key, label: input.label, description: input.description, proposedBy: input.proposedBy, originChannelId: input.originChannelId ?? null, guildId }),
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
        title: `🧩 Plugin: ${input.label} (${key})`,
        description: input.description || '-',
        fields: [{ name: 'Kode (preview)', value: `\`\`\`ts\n${preview}\n\`\`\`` }],
        footer: { text: `usul dari: ${input.proposedBy} · guild: ${guildId} · file: pending/${key}.${guildId}.plugin.ts` },
        color: 0xfeb737,
      },
    ],
    components: [
      {
        type: 1,
        components: [
          { type: 2, style: ButtonStyle.Success, label: '✅ Approve & Aktifkan', customId: `plugin:approve:${key}:${guildId}`, emoji: undefined },
          { type: 2, style: ButtonStyle.Danger, label: '❌ Tolak', customId: `plugin:reject:${key}:${guildId}`, emoji: undefined },
        ],
      },
    ],
  })

  proposals.set(proposalId(key, guildId), {
    key,
    guildId,
    label: input.label,
    code: input.code,
    description: input.description,
    proposedBy: input.proposedBy,
    pendingFile,
    originChannelId: input.originChannelId,
    messageId: msg.id,
  })
  // simpan messageId ke metadata juga, biar restore bisa cek pesan lama
  writeFileSync(
    metaFile,
    JSON.stringify({ key, label: input.label, description: input.description, proposedBy: input.proposedBy, originChannelId: input.originChannelId ?? null, guildId, messageId: msg.id }),
    'utf8',
  )
  console.log(`[plugins] proposal '${key}' (guild ${guildId}) menunggu approve (metadata tersimpan di ${metaFile})`)
  return { ok: true, key }
}

/** Kembalikan isi file pending (untuk embed ulang / cek). */
export function getPendingCode(key: string, guildId: string): string | null {
  const f = join(PENDING_DIR, `${safeKey(key) ?? ''}.${safeGuildId(guildId) ?? ''}.plugin.ts`)
  return existsSync(f) ? readFileSync(f, 'utf8') : null
}

/** Muat metadata proposal dari disk (kalau proses baru selesai restart). */
function loadMeta(key: string, guildId: string): Partial<Proposal> {
  const metaFile = join(PENDING_DIR, `${key}.${guildId}.json`)
  try {
    return JSON.parse(readFileSync(metaFile, 'utf8')) as Partial<Proposal>
  } catch {
    return {}
  }
}

function deleteMeta(key: string, guildId: string): void {
  try {
    unlinkSync(join(PENDING_DIR, `${key}.${guildId}.json`))
  } catch {}
}

/** Deploy ulang command satu guild (body = semua command guild itu, biar PUT overwrite nggak menghapus yang lain). */
async function deployGuildCommands(guildId: string): Promise<void> {
  const { commandDataForGuild } = await import('../bot/commands')
  const body = await commandDataForGuild(guildId)
  const rest = new REST().setToken(config.discordToken)
  await rest.put(Routes.applicationGuildCommands(clientIdFromToken(), guildId), { body })
}

/** Approve: pindahkan pending -> aktif, hot-load langsung ke registry (tanpa restart). */
async function approveProposal(client: Client, key: string, guildId: string): Promise<string> {
  // Metadata bisa hilang dari memori (setelah restart) — ambil dari disk.
  const p =
    proposals.get(proposalId(key, guildId)) ??
    ({ key, guildId, pendingFile: join(PENDING_DIR, `${key}.${guildId}.plugin.ts`), ...loadMeta(key, guildId) } as Proposal)
  const pendingFile = p.pendingFile ?? join(PENDING_DIR, `${key}.${guildId}.plugin.ts`)
  if (!existsSync(pendingFile)) return `Tidak ada file pending untuk '${key}'.`

  const activeFile = join(SELF_DIR, `${key}.${guildId}.plugin.ts`)
  try {
    // Validasi dulu: import file pending, cek bentuk modulnya.
    const mod = (await import(`${pendingFile}?t=${Date.now()}`)) as Partial<FourBotPlugin>
    if (!mod.key || !mod.data || typeof mod.execute !== 'function') {
      unlinkSync(pendingFile)
      return `Kode '${key}' tidak valid (butuh export key, data, execute) — file pending dihapus.`
    }

    writeFileSync(activeFile, readFileSync(pendingFile, 'utf8'), 'utf8')
    unlinkSync(pendingFile)

    // Catat plugin per-guild di DB sebelum hot-load (biar removePlugin bisa nemuin dia).
    upsertPlugin({
      key,
      guildId,
      label: p.label ?? `Plugin ${key}`,
      description: p.description ?? `Plugin slash command /${key} (dibuat lewat chat AI + approve owner).`,
      createdBy: p.proposedBy ?? config.ownerId,
      status: 'on',
      file: `${key}.${guildId}.plugin.ts`,
    })

    // ---- HOT LOAD: daftarkan langsung ke registry command runtime (composite key per-guild) ----
    const { commands, registryKeyFor } = await import('../bot/commands')
    const rk = registryKeyFor(mod.key, guildId)
    if (commands.has(rk)) {
      return `Command '/${mod.key}' di guild ini sudah ada di registry — plugin tidak dimuat ulang.`
    }
    commands.set(rk, {
      data: mod.data as never,
      execute: mod.execute.bind(mod),
      guildId,
    })

    // Deploy command PER-GUILD saja (instan) — tidak ada deploy global lagi.
    try {
      await deployGuildCommands(guildId)
    } catch (err) {
      console.error('[plugins] deploy command ke Discord gagal (tetap hot-loaded):', err)
      return `Plugin '${key}' hot-loaded, TAPI gagal deploy ke Discord API: ${String(err).slice(0, 150)}. Command mungkin baru muncul setelah restart berikutnya.`
    }

    deleteMeta(key, guildId)
    proposals.delete(proposalId(key, guildId))
  } catch (err) {
    // Hot load gagal (mis. sintaks error yang lolos scan) — rollback bersih.
    if (existsSync(activeFile)) unlinkSync(activeFile)
    if (existsSync(pendingFile)) unlinkSync(pendingFile)
    deleteMeta(key, guildId)
    proposals.delete(proposalId(key, guildId))
    const { commands } = await import('../bot/commands')
    if (commands.has(`${key}:${guildId}`)) commands.delete(`${key}:${guildId}`)
    if (commands.has(key)) commands.delete(key)
    return `Gagal hot-load '${key}': ${String(err).slice(0, 200)}. File di-rollback, tidak ada perubahan.`
  }

  console.log(`[plugins] '${key}' di-approve & hot-loaded oleh owner (guild ${guildId}, tanpa restart)`)

  // Kabarin channel tempat request dibuat — tag pengusul + owner sebagai approver.
  if (p.originChannelId) {
    try {
      const origin = await client.channels.fetch(p.originChannelId)
      if (origin?.isTextBased() && 'send' in origin) {
        await origin.send(
          `<@${p.proposedBy}> ✅ **/${key}** udah di-approve <@${config.ownerId}> dan LANGSUNG AKTIF di server ini! (${p.label})\n` +
            `Kalau command-nya belum muncul di daftar, tunggu beberapa menit — Discord lagi propagasi.`,
        )
      }
    } catch (err) {
      console.error('[plugins] gagal kirim notifikasi ke channel asal:', err)
    }
  }

  return `Plugin '${key}' LANGSUNG AKTIF di guild ${guildId} (tanpa restart). /${key} muncul di Discord dalam beberapa menit (propagasi Discord).`
}

/** Tolak proposal + kabarin channel asal. */
function rejectProposal(key: string, guildId: string, client?: Client): string {
  const p =
    proposals.get(proposalId(key, guildId)) ??
    ({ key, guildId, pendingFile: join(PENDING_DIR, `${key}.${guildId}.plugin.ts`), ...loadMeta(key, guildId) } as Proposal)
  if (existsSync(p.pendingFile)) unlinkSync(p.pendingFile)
  deleteMeta(key, guildId)
  proposals.delete(proposalId(key, guildId))

  if (p.originChannelId && client) {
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

/**
 * Hapus plugin. HANYA owner, dan owner boleh menghapus dari guild mana pun
 * (tidak harus guild tempat dia ngasih perintah).
 * - guildId diisi  -> hapus persis plugin (key, guildId) itu.
 * - guildId kosong -> cari plugin dengan key itu:
 *     0 -> error; 1 -> langsung hapus; >1 -> needsChoice (AI harus nanya user).
 */
export async function removePlugin(
  client: Client,
  key: string,
  guildId: string | null,
  requestedBy: string,
): Promise<
  | { ok: true; label: string; guildId: string }
  | { ok: false; error: string; needsChoice?: { key: string; guilds: { guildId: string; name: string; label: string }[] } }
> {
  // GUARD: eksekusi cuma owner — tapi owner boleh lintas server.
  if (!config.ownerId || requestedBy !== config.ownerId) {
    return { ok: false, error: `hanya owner bot (<@${config.ownerId}>) yang bisa menghapus plugin.` }
  }

  const { listPlugins } = await import('../lib/db')
  const targetGuild = guildId ? safeGuildId(guildId) : null
  if (guildId && !targetGuild) return { ok: false, error: 'guild_id tidak valid.' }

  const candidates = targetGuild
    ? (() => {
        const row = getPlugin(key, targetGuild)
        return row ? [row] : []
      })()
    : listPlugins().filter((r) => r.key === key)

  if (candidates.length === 0) {
    return { ok: false, error: `plugin '${key}' tidak ditemukan${targetGuild ? ' di server itu' : ' di server mana pun'}.` }
  }
  if (candidates.length > 1) {
    return {
      ok: false,
      error: `command '/${key}' ada di ${candidates.length} server — tanya user mau hapus yang mana, lalu panggil lagi dengan guild_id.`,
      needsChoice: {
        key,
        guilds: candidates.map((r) => ({
          guildId: r.guild_id,
          name: client.guilds.cache.get(r.guild_id)?.name ?? r.guild_id,
          label: r.label,
        })),
      },
    }
  }

  const row = candidates[0]
  const g = row.guild_id

  // Lepas dari registry command runtime (composite key + legacy plain).
  const { commands } = await import('../bot/commands')
  commands.delete(`${key}:${g}`)
  commands.delete(key)

  // Hapus file aktif (per-guild & legacy tanpa guildId).
  for (const f of [`${key}.${g}.plugin.ts`, `${key}.plugin.ts`]) {
    const activeFile = join(SELF_DIR, f)
    if (existsSync(activeFile)) {
      try {
        unlinkSync(activeFile)
      } catch (err) {
        console.error(`[plugins] gagal hapus file ${activeFile}:`, err)
      }
    }
  }

  // Hapus dari DB.
  deletePlugin(key, g)

  // Deploy ulang command guild (PUT overwrite tanpa command yang dihapus).
  try {
    await deployGuildCommands(g)
  } catch (err) {
    console.error('[plugins] deploy ulang setelah hapus plugin gagal:', err)
  }

  console.log(`[plugins] '${key}' dihapus dari guild ${g} oleh owner`)
  return { ok: true, label: row.label, guildId: g }
}

/**
 * Restore proposal yang pending saat bot mati/restart:
 * muat semua metadata {key}.{guildId}.json dari disk + kirim ulang embed approve kalau pesan aslinya nggak ada.
 */
async function restorePendingProposals(client: Client): Promise<void> {
  if (!existsSync(PENDING_DIR)) return
  const jsons = readdirSync(PENDING_DIR).filter((f) => f.endsWith('.json'))
  for (const jf of jsons) {
    // Konvensi nama: {key}.{guildId}.json
    const base = jf.replace(/\.json$/, '')
    const dot = base.lastIndexOf('.')
    const key = base.slice(0, dot)
    const guildId = base.slice(dot + 1)
    if (!safeKey(key) || !safeGuildId(guildId)) {
      console.warn(`[plugins] nama file metadata tidak sesuai konvensi, dilewati: ${jf}`)
      continue
    }
    const meta = loadMeta(key, guildId)
    const pendingFile = join(PENDING_DIR, `${key}.${guildId}.plugin.ts`)
    if (!existsSync(pendingFile)) {
      deleteMeta(key, guildId)
      continue
    }
    const code = readFileSync(pendingFile, 'utf8')
    proposals.set(proposalId(key, guildId), {
      key,
      guildId,
      label: meta.label ?? `Plugin ${key}`,
      code,
      description: meta.description ?? '',
      proposedBy: meta.proposedBy ?? config.ownerId,
      pendingFile,
      originChannelId: meta.originChannelId,
      messageId: meta.messageId,
    })
    console.log(`[plugins] proposal '${key}' (guild ${guildId}) di-restore dari disk`)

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
              footer: { text: `usul dari: ${meta.proposedBy ?? config.ownerId} · guild: ${guildId} · file: pending/${key}.${guildId}.plugin.ts` },
              color: 0xfeb737,
            },
          ],
          components: [
            {
              type: 1,
              components: [
                { type: 2, style: ButtonStyle.Success, label: '✅ Approve & Aktifkan', customId: `plugin:approve:${key}:${guildId}`, emoji: undefined },
                { type: 2, style: ButtonStyle.Danger, label: '❌ Tolak', customId: `plugin:reject:${key}:${guildId}`, emoji: undefined },
              ],
            },
          ],
        })
        const p = proposals.get(proposalId(key, guildId))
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

      // Format customId: plugin:{approve|reject}:{key}:{guildId}
      const [, action, keyRaw, guildIdRaw] = interaction.customId.split(':')
      const key = safeKey(keyRaw ?? '')
      const guildId = safeGuildId(guildIdRaw)
      if (!key || !guildId) return void interaction.reply({ content: 'key/guild tidak valid.', flags: MessageFlags.Ephemeral }).catch(() => {})

      await interaction.deferUpdate()
      const result = action === 'approve' ? await approveProposal(client, key, guildId) : rejectProposal(key, guildId, client)
      await interaction.message.edit({ content: `> ${result}`, components: [] }).catch(() => {})
      console.log(`[plugins] ${action} '${key}' (guild ${guildId}) oleh owner: ${result}`)
    } catch (err) {
      console.error('[plugins] button error:', err)
    }
  })
}
