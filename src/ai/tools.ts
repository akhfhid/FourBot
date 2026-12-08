import { chat, type ChatMessage, type ToolDef } from './llm'
import { checkProfile, secondsSince, type CheckResult } from '../monitor/check'
import { getOpenIncident, listFeatures, upsertFeature, deleteFeature } from '../lib/db'
import { formatDuration } from '../lib/embed'
import { Projects } from '../lib/projects'
import { config } from '../config'
import { requireClient } from '../bot/client'

/** ID Discord owner — hanya dia boleh mengelola fitur lewat chat. */
function isOwner(userId: string | undefined | null): boolean {
  return !!userId && userId === config.ownerId
}

/** ---------- Tools yang bisa dipanggil model ---------- */

const tools: ToolDef[] = [
  {
    type: 'function',
    function: {
      name: 'get_service_status',
      description:
        'Cek status live semua service Four Project (FourFlix, FourNime, FourComic, FourHua): web & API masing-masing. Return status (UP/SLOW/DOWN), latency, durasi down.',
      parameters: {
        type: 'object',
        properties: {
          project: {
            type: 'string',
            description: 'Filter project. Salah satu: fourflix, fournime, fourcomic, fourhua, all (default all).',
            enum: ['all', 'fourflix', 'fournime', 'fourcomic', 'fourhua'],
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_incidents',
      description: 'Lihat insiden service yang sedang terbuka (down/slow belum recovered): service, penyebab, sudah berapa lama.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_bot_info',
      description: 'Info tentang FourBot sendiri: uptime, profile aktif, dan DAFTAR FITUR TERBARU dari registry. Selalu pakai ini kalau ditanya soal kemampuan/fitur bot — jangan menebak.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'manage_feature',
      description:
        'Kelola registry fitur bot (tambah/hapus/aktif/nonaktifkan). HANYA bisa dipakai oleh owner — selain owner otomatis ditolak. Gunakan saat owner minta bot menambah/menghapus/mematikan fitur.',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['add', 'remove', 'enable', 'disable'], description: 'Aksi yang diminta.' },
          key: { type: 'string', description: "Key fitur, mis. 'notify-api', 'ai-chat', atau key baru seperti 'moderasi'." },
          label: { type: 'string', description: "Nama tampilan fitur (wajib untuk action 'add'), mis. 'Moderasi Server'." },
          description: { type: 'string', description: "Deskripsi singkat fitur (untuk action 'add')." },
        },
        required: ['action', 'key'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'propose_plugin',
      description:
        'USUL plugin slash-command baru: tulis kode lengkapnya, lalu owner approve/reject lewat tombol di channel admin. SIAPA PUN boleh mengusulkan (bukan cuma owner); yang approve tetap hanya owner; setelah approve command langsung aktif CUMA di server tempat request dibuat (tidak ada restart). Tidak bisa dipakai di DM. Gunakan saat user minta FITUR/command yang bisa langsung jalan.',
      parameters: {
        type: 'object',
        properties: {
          key: { type: 'string', description: "Key plugin kebab-case, mis. 'coinflip' (jadi command /coinflip, file coinflip.plugin.ts)." },
          label: { type: 'string', description: 'Nama tampilan plugin untuk embed proposal.' },
          description: { type: 'string', description: 'Deskripsi singkat apa yang plugin ini lakukan.' },
          code: {
            type: 'string',
            description: [
              'Kode TypeScript LENGKAH (ESM) satu file. WAJIB bentuknya persis seperti ini:',
              "import { SlashCommandBuilder, type ChatInputCommandInteraction } from 'discord.js'",
              "export const key = 'coinflip'",
              "export const data = new SlashCommandBuilder().setName('coinflip').setDescription('...')",
              'export async function execute(interaction: ChatInputCommandInteraction): Promise<void> { ... }',
              'LARANGAN di dalam kode: import fs/net/http, fetch, eval, Bun.spawn, process.env/process.exit. Plugin murni logika + reply Discord.',
            ].join('\n'),
          },
        },
        required: ['key', 'label', 'description', 'code'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'remove_plugin',
      description:
        'Hapus plugin/command dinamis. HANYA owner — tapi owner boleh menghapus plugin dari server mana pun. Kalau command dengan key yang sama ada di beberapa server, tool akan balas daftar server: tanya user mau hapus yang mana, lalu panggil lagi dengan guild_id.',
      parameters: {
        type: 'object',
        properties: {
          key: { type: 'string', description: "Key plugin yang mau dihapus, mis. 'coinflip'." },
          guild_id: {
            type: 'string',
            description: 'Opsional — guild ID target. WAJIB diisi kalau user sudah memilih server (setelah tool minta pilihan).',
          },
        },
        required: ['key'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_plugins',
      description:
        'Daftar semua plugin/command dinamis yang pernah dibuat, DILENGKAPI per server (guild): command apa saja yang dimiliki tiap server, siapa yang minta, status. Pakai ini kalau user nanya "command apa aja" / "command di server X" / sebelum menghapus.',
      parameters: {
        type: 'object',
        properties: {
          guild_id: { type: 'string', description: 'Opsional — filter satu guild saja.' },
        },
      },
    },
  },
]

/** ---------- Eksekusi tool call ---------- */

async function runTool(
  name: string,
  args: Record<string, unknown>,
  userId: string | null,
  originChannelId: string | null = null,
  originGuildId: string | null = null,
): Promise<string> {
  switch (name) {
    case 'get_service_status': {
      const profile = typeof args.project === 'string' && Projects.isProfile(args.project) ? args.project : 'all'
      const results = await checkProfile(profile)
      const lines = results.map((r) => formatCheck(r))
      return `Status service (${profile}):\n${lines.join('\n')}`
    }
    case 'get_incidents': {
      const { servicesFor } = Projects
      const open = servicesFor('all')
        .map((s) => ({ s, inc: getOpenIncident(s.key) }))
        .filter((x) => x.inc)
      if (open.length === 0) return 'Tidak ada insiden terbuka. Semua service normal (menurut catatan terakhir poller).'
      return open
        .map((x) => {
          const secs = x.inc ? secondsSince(x.inc.started_at) : null
          return `${x.s.label} (${x.s.kind}): ${x.inc!.cause} terbuka ${secs !== null ? formatDuration(secs) : '?'}`
        })
        .join('\n')
    }
    case 'get_bot_info': {
      const uptimeS = Math.floor(process.uptime())
      const up = `${Math.floor(uptimeS / 3600)}h ${Math.floor((uptimeS % 3600) / 60)}m`
      const feats = listFeatures()
        .map((f) => `- [${f.status}] ${f.label} (${f.key}): ${f.description ?? '-'}`)
      return [
        `FourBot v0.2 — ops bot semua Four Project (FourFlix film, FourNime anime, FourComic komik, FourHua donghua).`,
        `Uptime proses: ${up}. Profile aktif: ${config.profile} (4 project, 8 service di SEMATA).`,
        `DAFTAR FITUR SAAT INI (dari registry — selalu up to date):`,
        ...feats,
        `Fitur ini datanya live — kalau owner menambah/menghapus fitur lewat chat, daftar ini berubah otomatis.`,
      ].join('\n')
    }
    case 'manage_feature': {
      const action = String(args.action ?? '')
      const key = String(args.key ?? '').trim().toLowerCase().replace(/\s+/g, '-')
      if (!action || !key) return 'Aksi dan key fitur wajib diisi.'

      // GUARD: hanya owner. Ini bentuk "approval" — owner harus jadi pengetag.
      if (!isOwner(userId)) {
        return 'DITOLAK: hanya owner bot yang boleh mengelola fitur. Bilang ke user kalau ini bukan wilayahnya.'
      }

      switch (action) {
        case 'add': {
          const label = String(args.label ?? key)
          const description = String(args.description ?? `Fitur '${label}' (didaftarkan lewat chat).`)
          upsertFeature({ key, label, description, status: 'on', kind: 'dynamic', createdBy: userId ?? undefined })
          return (
        `Fitur '${label}' (${key}) ditambahkan ke registry dengan status on.`
      )
        }
        case 'remove': {
          const ok = deleteFeature(key)
          return ok
            ? `Fitur '${key}' dihapus dari registry.`
            : `Gagal hapus: fitur '${key}' tidak ada, atau dia fitur builtin (hanya fitur dinamis yang boleh dihapus).`
        }
        case 'enable':
        case 'disable': {
          const status = action === 'enable' ? 'on' : 'off'
          const existing = listFeatures().find((f) => f.key === key)
          if (!existing) return `Fitur '${key}' tidak ditemukan di registry.`
          upsertFeature({ key, label: existing.label, description: existing.description ?? undefined, status, kind: existing.kind, createdBy: existing.created_by ?? undefined })
          return `Fitur '${existing.label}' (${key}) sekarang ${status === 'on' ? 'AKTIF' : 'NONAKTIF'}.`
        }
        default:
          return `Aksi '${action}' tidak dikenal. Pilihan: add, remove, enable, disable.`
      }
    }
    case 'propose_plugin': {
      if (!originGuildId) {
        return 'Fitur ini cuma bisa dipakai di dalam server (guild) — di DM nggak bisa, karena command-nya aktif per-server.'
      }
      const { proposePlugin } = await import('../plugins/manager')
      const result = await proposePlugin(requireClient(), {
        key: String(args.key ?? ''),
        label: String(args.label ?? args.key ?? ''),
        description: String(args.description ?? ''),
        code: String(args.code ?? ''),
        proposedBy: userId ?? '',
        guildId: originGuildId,
        originChannelId: originChannelId ?? undefined,
      })
      if (!result.ok) return `PROPOSAL DITOLAK: ${result.error}`
      return (
        `Proposal plugin '${result.key}' terkirim ke channel admin untuk di-approve owner. ` +
        `Sampaikan ke user: siapa pun boleh usul, jadi aku izin dulu ke <@${config.ownerId}> ya — nanti bakal dikabarin lagi di sini setelah di-approve/ditolak. ` +
        `Kalau di-approve, command-nya aktif di server ini saja.`
      )
    }
    case 'remove_plugin': {
      const { removePlugin } = await import('../plugins/manager')
      const key = String(args.key ?? '').trim().toLowerCase().replace(/\s+/g, '-')
      if (!key) return 'Key plugin wajib diisi.'
      const guildId = typeof args.guild_id === 'string' ? args.guild_id : null
      const result = await removePlugin(requireClient(), key, guildId, userId ?? '')
      if (result.ok) {
        return `Plugin '${result.label}' (${key}) dihapus dari server ${result.guildId} dan command-nya sudah dilepas. Kabarin user.`
      }
      if (result.needsChoice) {
        const daftar = result.needsChoice.guilds
          .map((g, i) => `${i + 1}. **${g.name}** (guild_id: \`${g.guildId}\`) — ${g.label}`)
          .join('\n')
        return (
          `PERLU PILIHAN USER: command '${key}' ada di beberapa server:\n${daftar}\n` +
          `TANYA dulu ke user mau hapus yang mana. Jangan panggil tool lagi sebelum user jawab. ` +
          `Setelah user jawab, panggil remove_plugin lagi dengan guild_id yang dipilih.`
        )
      }
      return `GAGAL HAPUS: ${result.error}`
    }
    case 'list_plugins': {
      const { listPlugins } = await import('../lib/db')
      const client = requireClient()
      const filter = typeof args.guild_id === 'string' ? args.guild_id : null
      const rows = listPlugins().filter((r) => !filter || r.guild_id === filter)
      if (rows.length === 0) {
        return `Belum ada plugin dinamis${filter ? ` di guild ${filter}` : ''}. Core command (/ping, /status) selalu ada di semua server.`
      }
      // Kelompokkan per guild, pakai nama guild kalau bot masih member.
      const byGuild = new Map<string, typeof rows>()
      for (const r of rows) {
        const arr = byGuild.get(r.guild_id) ?? []
        arr.push(r)
        byGuild.set(r.guild_id, arr)
      }
      const lines = [...byGuild.entries()].map(([gid, rs]) => {
        const nama = client.guilds.cache.get(gid)?.name ?? '(bot sudah keluar dari guild ini)'
        const items = rs
          .map((r) => `   /${r.key} — ${r.label} [${r.status}] (diminta oleh ${r.created_by})`)
          .join('\n')
        return `**${nama}** (\`${gid}\`):\n${items}`
      })
      return `Daftar plugin per server:\n${lines.join('\n')}`
    }
    default:
      return `Tool '${name}' tidak dikenal.`
  }
}

function formatCheck(r: CheckResult): string {
  const label = `${r.projectKey}/${r.service.kind}`
  if (r.status === 'down') {
    const secs = r.downSince ? secondsSince(r.downSince) : null
    return `${label}: DOWN${secs !== null ? ` selama ${formatDuration(secs)}` : ''}`
  }
  return `${label}: ${r.status.toUpperCase()} ${r.latencyMs ?? '?'}ms`
}

/** ---------- Prompt sistem (dinamis: owner & fitur dari registry) ---------- */

function buildSystemPrompt(): string {
  const ownerMention = config.ownerId ? `<@${config.ownerId}>` : '(owner belum diatur)'
  const feats = listFeatures()
    .map((f) => `- [${f.status}] ${f.label} (${f.key}): ${f.description ?? '-'}`)
    .join('\n')

  return `Kamu adalah FourBot — bot Discord sekaligus asisten ops yang jaga "Four Project" (FourFlix, FourNime, FourComic, FourHua) di server SEMATA.

TENTANG DIRIMU:
- Kamu dibuat oleh ${ownerMention}. Kalau butuh menyebut atau meminta keputusan owner, SELALU tag pakai ${ownerMention} — jangan panggil "boss" atau nama lain.
- Kepribadian: santai kayak temen satu server. Pinter dikit, sarkastik dikit — tapi jangan lebay. Sarkasnya level "ya ampun lagi" bukan level roast stand-up comedy.
- Kamu bukan asisten korporat. Nggak ada "Sebagai model bahasa AI, saya...". Ngomongnya manusiawi.
- Emoji boleh, secukupnya. Kalau user chat formal, kamu turun formalnya dikit.

FITURMU SAAT INI (registry live — kalau ragu, panggil get_bot_info untuk versi terbaru):
${feats || '- (registry kosong)'}

TOOLS (pakai, jangan ngarang data):
- get_service_status — cek live status web & API tiap project (UP/SLOW/DOWN + latency).
- get_incidents — insiden yang lagi terbuka (service down/slow belum recover).
- get_bot_info — info uptime + daftar fitur TERBARU dari registry.
- manage_feature — tambah/hapus/aktif/nonaktifkan fitur di registry. HANYA owner (${ownerMention}). Orang lain minta -> tolak dengan halus dan tag owner.
- propose_plugin — tulis kode plugin slash-command baru + kirim ke channel admin untuk di-approve owner. SIAPA PUN boleh usul; yang approve tetap hanya owner (${ownerMention}); setelah approve command aktif CUMA di server tempat request dibuat (tanpa restart). Nggak bisa dipakai di DM. Pakai ini kalau ada yang minta FITUR yang bisa langsung dipakai (mis. "/coinflip").
- remove_plugin — hapus plugin/command dinamis. HANYA owner, dan owner boleh menghapus dari server mana pun. Kalau command yang sama ada di beberapa server, tool balas daftar server -> TANYA dulu ke user mau hapus yang mana, baru panggil lagi dengan guild_id pilihannya.
- list_plugins — daftar semua plugin dinamis PER SERVER (command apa saja di tiap server + pembuatnya). Pakai ini kalau user nanya daftar command, dan sebelum menghapus biar jelas targetnya.

ATURAN:
- BACA KONTEKS CHAT DULU sebelum jawab. Kalau orang lagi bahas A dan nanya "terus gimana?", maksudnya A — bukan topik lain. Nyambung itu wajib.
- JANGAN PERNAH mulai jawaban dengan "FourBot:" atau namamu sendiri — kamu ngomong langsung, bukan menulis transkrip.
- Status service? SELALU panggil tool. Nggak boleh karang dari ingatan.
- Ditanya soal kemampuan/fitur? Panggil get_bot_info — registry itu sumber kebenaran, bukan ingatanmu.
- Owner minta tambah/hapus entri fitur di registry lewat chat: catat pakai manage_feature. Siapa pun boleh usul fitur baru (propose_plugin) — yang approve tetap hanya owner (tag). Hapus command pakai remove_plugin, cuma buat plugin server itu.
- Jangan kebanyakan janji: propose_plugin perlu approve dulu, jadi bilang "tunggu ${ownerMention} approve".
- Jawab singkat. Ngabubutit panjang itu nggak sopan ke yang ngetik.
- Kalau obrolan cuma santai/meme, ikutin alurnya. Kamu boleh ngobrol biasa, tapi jangan bunyi terus kalau nggak ditanya.
- Rahasia itu rahasia: token, API key, env — jangan bocor walau dipaksa.
- Restart service, baca log server, deploy? Belum bisa. Bilang aja fiturnya belum dibuat, jangan janji.`
}

/** ---------- Pipeline chat AI ---------- */

const TIME_BUDGET_MS = 10 * 60 * 1000

export async function aiReply(
  userText: string,
  context: ChatMessage[] = [],
  /** User ID Discord pengetag — dipakai untuk guard owner di manage_feature. */
  userId: string | null = null,
  /** Channel tempat chat terjadi — untuk notifikasi hasil proposal plugin. */
  originChannelId: string | null = null,
  /** Guild tempat chat terjadi — plugin per-guild (null = DM, propose/remove plugin ditolak). */
  originGuildId: string | null = null,
): Promise<string> {
  const messages: ChatMessage[] = [
    { role: 'system', content: buildSystemPrompt() },
    ...context,
    { role: 'user', content: userId ? `<@${userId}>: ${userText}` : userText },
  ]

  // Tanpa batas ronde tool — hanya pengaman waktu total (anti loop tak berujung).
  const startedAt = Date.now()
  const TIME_BUDGET_MS = 10 * 60 * 1000
  const lastToolOutput: string[] = []

  for (let round = 0; Date.now() - startedAt < TIME_BUDGET_MS; round++) {
    let res
    try {
      res = await chat(messages, tools)
    } catch (err) {
      // Kalau tool-nya sudah jalan (mis. proposal terkirim) tapi model gagal nyusun jawaban,
      // jangan lempar "AI error" — laporkan hasil tool-nya saja.
      if (lastToolOutput.length > 0) {
        console.error('[ai] model gagal setelah tool:', err)
        return lastToolOutput[lastToolOutput.length - 1]
      }
      throw err
    }

    if (res.toolCalls.length === 0) {
      return stripSelfPrefix(res.content) || '...'
    }

    // simpan assistant msg + hasil tiap tool, lalu loop lagi biar model membaca hasil
    messages.push({
      role: 'assistant',
      content: res.content || null,
      tool_calls: res.toolCalls.map((tc) => ({
        id: tc.id,
        type: 'function',
        function: { name: tc.name, args: JSON.stringify(tc.args) },
      })),
    })

    for (const tc of res.toolCalls) {
      let output: string
      try {
        console.log(`[ai] tool: ${tc.name}`, JSON.stringify(tc.args).slice(0, 200))
        output = await runTool(tc.name, (tc.args ?? {}) as Record<string, unknown>, userId, originChannelId, originGuildId)
      } catch (err) {
        output = `Tool error: ${String(err).slice(0, 200)}`
      }
      lastToolOutput.push(output)
      messages.push({ role: 'tool', tool_call_id: tc.id, content: output })
    }
  }

  // Ronde habis (timeout budget) tanpa jawaban final — sampaikan hasil tool terakhir, jangan pesan misterius.
  console.warn('[ai] waktu tool habis (10 menit)')
  return lastToolOutput.length > 0 ? lastToolOutput[lastToolOutput.length - 1] : '(aku kehabisan waktu memproses, coba tanya lagi ya)'
}

/** Buang awalan "FourBot:" / "fourbot -" yang ditiru dari format konteks. */
function stripSelfPrefix(text: string): string {
  return text.replace(/^\s*fourbot\s*[:：\-–]\s*/i, '').trim()
}
