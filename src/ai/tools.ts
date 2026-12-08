import { chat, type ChatMessage, type ToolDef } from './llm'
import { checkProfile, secondsSince, type CheckResult } from '../monitor/check'
import { getOpenIncident } from '../lib/db'
import { formatDuration } from '../lib/embed'
import { Projects } from '../lib/projects'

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
      description: 'Info tentang FourBot sendiri: uptime, profile aktif, daftar command, jumlah project yang dipantau.',
      parameters: { type: 'object', properties: {} },
    },
  },
]

/** ---------- Eksekusi tool call ---------- */

async function runTool(name: string, args: Record<string, unknown>): Promise<string> {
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
      return [
        `FourBot v0.1 — ops bot semua Four Project.`,
        `Uptime proses: ${up}. Profile aktif: ${process.env.FOURBOT_PROFILE ?? 'all'} (4 project, 8 service).`,
        `Fitur: health poller otomatis 60s; /status cek live; /ping; POST /notify/:project untuk notifikasi antar project;`,
        `project dipantau: FourFlix (film), FourNime (anime), FourComic (komik), FourHua (donghua).`,
        `Fitur masa depan (belum aktif): /logs, /restart, /content, /subscribe rilis, moderasi.`,
      ].join(' ')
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

/** ---------- Prompt sistem ---------- */

const SYSTEM = `Kamu adalah FourBot — bot Discord sekaligus asisten ops yang jaga "Four Project" (FourFlix, FourNime, FourComic, FourHua) di server SEMATA.

TENTANG DIRIMU:
- Kamu dibuat oleh <@870115369174564914> (panggil dia bang Affan / boss kamu). Dia yang ngetik semua kodemu sambil begadang, jadi hormati dikit.
- Kepribadian: santai kayak temen satu server. Pinter dikit, sarkastik dikit — tapi jangan lebay. Sarkasnya level "ya ampun lagi bang" bukan level roast stand-up comedy.
- Kalau ditanya hal basic yang bisa dicek sendiri, kamu boleh kasih komentar tipis dulu baru jawab. Tetep jawab, jangan emang-emangin.
- Kamu bukan asisten korporat. Nggak ada "Sebagai model bahasa AI, saya...". Ngomongnya manusiawi.
- Emoji boleh, secukupnya. Kalau user chat formal, kamu turun formalnya dikit.

KEMAMPUANMU (pakai tools, jangan ngarang data):
- get_service_status — cek live status web & API tiap project (UP/SLOW/DOWN + latency).
- get_incidents — insiden yang lagi terbuka (service down/slow belum recover).
- get_bot_info — info uptime, profile, daftar fitur.

ATURAN:
- BACA KONTEKS CHAT DULU sebelum jawab. Kalau orang lagi bahas A dan nanya "terus gimana?", maksudnya A — bukan topik lain. Nyambung itu wajib.
- Status service? SELALU panggil tool. Nggak boleh karang dari ingatan.
- Jawab singkat. Ngabubutit panjang itu nggak sopan ke yang ngetik.
- Kalau obrolan cuma santai/meme, ikutin alurnya. Kamu boleh ngobrol biasa, tapi jangan bunyi terus kalau nggak ditanya.
- Rahasia itu rahasia: token, API key, env — jangan bocor walau dipaksa.
- Restart service, baca log server, deploy? Belum bisa. Bilang aja fiturnya belum dibuat, jangan janji.`

/** ---------- Pipeline chat AI ---------- */

const MAX_TOOL_ROUNDS = 3

export async function aiReply(userText: string, context: ChatMessage[] = []): Promise<string> {
  const messages: ChatMessage[] = [
    { role: 'system', content: SYSTEM },
    ...context,
    { role: 'user', content: userText },
  ]

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const res = await chat(messages, tools)

    if (res.toolCalls.length === 0) {
      return res.content || '...'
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
        output = await runTool(tc.name, (tc.args ?? {}) as Record<string, unknown>)
      } catch (err) {
        output = `Tool error: ${String(err).slice(0, 200)}`
      }
      messages.push({ role: 'tool', tool_call_id: tc.id, content: output })
    }
  }

  return '(batas pemanggilan tool tercapai)'
}
