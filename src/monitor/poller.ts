import { config } from '../config'
import { Projects, type ServiceDef } from '../lib/projects'
import {
  getStatus,
  upsertStatus,
  openIncident,
  resolveIncident,
  getOpenIncident,
  type ServiceStatus,
} from '../lib/db'
import { statusEmbed, formatDuration, type Level } from '../lib/embed'
import { requireClient } from '../bot/client'
import type { EmbedBuilder } from 'discord.js'

type Status = 'up' | 'down' | 'slow'

/** Simpan messageId pesan Discord insiden yang masih terbuka (per service). */
const openMessages = new Map<string, { messageId: string; channelId: string }>()

/** Ringkasan error pendek untuk description embed. */
function shortReason(err: unknown): string {
  const e = err as { name?: string; message?: string; cause?: { code?: string } } | null
  if (e?.name === 'TimeoutError' || e?.name === 'AbortError') return `timeout ${config.healthTimeoutMs}ms`
  if (e?.cause?.code) return e.cause.code // mis. ECONNREFUSED
  return (e?.message ?? 'unknown error').slice(0, 200)
}

/** Kirim embed ke channel Discord; return messageId kalau sukses. */
async function sendEmbed(channelId: string, embed: EmbedBuilder): Promise<string | undefined> {
  try {
    const client = requireClient()
    if (!client.isReady()) {
      console.warn('[poller] discord belum ready, notifikasi dilewati')
      return undefined
    }
    const channel = await client.channels.fetch(channelId)
    if (!channel || !channel.isTextBased() || !('send' in channel)) {
      console.warn(`[poller] channel tidak tersedia: ${channelId}`)
      return undefined
    }
    const message = await channel.send({ embeds: [embed] })
    return message.id
  } catch (err) {
    console.warn(`[poller] gagal kirim embed ke ${channelId}: ${String(err)}`)
    return undefined
  }
}

/** Kirim embed "down/slow" ke admin channel + buka insiden. */
async function announceDown(
  svc: ServiceDef,
  cause: Extract<Status, 'down' | 'slow'>,
  reason: string,
  prev: ServiceStatus | undefined,
): Promise<void> {
  openIncident(svc.key, cause)

  const emoji = cause === 'down' ? '🔴' : '🟡'
  const title = cause === 'down' ? `🔴 ${svc.label} DOWN` : `🟡 ${svc.label} LAMBAT`
  const level: Level = cause === 'down' ? 'error' : 'warn'
  const lastLatency = prev?.latency_ms != null ? `${prev.latency_ms}ms` : 'n/a'

  const embed = statusEmbed({
    title,
    description: `${reason} · latency terakhir: ${lastLatency}`,
    color: level === 'error' ? 0xed4245 : 0xfee75c,
    fields: [{ name: 'URL', value: svc.url, inline: true }],
    footer: `service: ${svc.systemd}`,
  })

  const messageId = await sendEmbed(config.adminChannelId, embed)
  if (messageId) openMessages.set(svc.key, { messageId, channelId: config.adminChannelId })
}

/** Resolve insiden terbuka + edit pesan lama jadi 🟢 RECOVERED (fallback: kirim baru). */
async function announceRecovered(svc: ServiceDef): Promise<void> {
  const incident = getOpenIncident(svc.key)
  if (incident) resolveIncident(incident.id, incident.started_at)

  const durationS = incident
    ? Math.max(0, Math.round((Date.now() - Date.parse(incident.started_at)) / 1000))
    : 0

  const embed = statusEmbed({
    title: `🟢 ${svc.label} RECOVERED`,
    description: `downtime ${formatDuration(durationS)}`,
    color: 0x57f287,
    fields: [{ name: 'duration_s', value: String(durationS), inline: true }],
    footer: `service: ${svc.systemd}`,
  })

  const saved = openMessages.get(svc.key)
  openMessages.delete(svc.key)

  if (saved) {
    try {
      const client = requireClient()
      if (client.isReady()) {
        const channel = await client.channels.fetch(saved.channelId)
        if (channel?.isTextBased() && 'send' in channel) {
          await channel.messages.edit(saved.messageId, { embeds: [embed] })
          return
        }
      }
    } catch (err) {
      console.warn(`[poller] edit pesan insiden gagal (${svc.key}): ${String(err)}`)
    }
  }

  // Fallback / tidak ada pesan tersimpan: kirim embed recovered baru.
  await sendEmbed(config.adminChannelId, embed)
}

/** Health check satu service + penanganan transisi status. */
async function checkService(svc: ServiceDef): Promise<void> {
  try {
    const start = performance.now()
    let status: Status
    let reason: string | undefined

    try {
      await fetch(svc.url, {
        signal: AbortSignal.timeout(config.healthTimeoutMs),
        headers: { 'user-agent': 'FourBot/health' },
      })
      const latency = Math.round(performance.now() - start)
      status = latency > config.slowThresholdMs ? 'slow' : 'up'
    } catch (err) {
      reason = shortReason(err)
      status = 'down'
    }

    const latencyMs = status === 'down' ? null : Math.round(performance.now() - start)
    const prev = getStatus(svc.key)
    const prevStatus = prev?.status

    // Tidak berubah → diam (anti-spam).
    if (prevStatus === status) return

    upsertStatus(svc.key, status, latencyMs)
    console.log(`[poller] ${svc.key} ${status} ${latencyMs != null ? `${latencyMs}ms` : '-'}`)

    // Transisi naik → turun.
    if (prevStatus === 'up' && (status === 'down' || status === 'slow')) {
      await announceDown(svc, status, reason ?? `latency ${latencyMs}ms`, prev)
      return
    }

    // Transisi turun → naik.
    if ((prevStatus === 'down' || prevStatus === 'slow') && status === 'up') {
      await announceRecovered(svc)
    }
  } catch (err) {
    console.error(`[poller] error check ${svc.key}:`, err)
  }
}

/** Cek semua service aktif untuk profile saat ini, paralel. */
export async function checkAll(): Promise<void> {
  const services = Projects.servicesFor(config.profile)
  if (services.length === 0) return
  await Promise.allSettled(services.map(checkService))
}

/** Jalankan poller: langsung sekali, lalu tiap config.pollIntervalMs. */
export function startPoller(): void {
  console.log(`[poller] start (profile: ${config.profile}, interval: ${config.pollIntervalMs}ms)`)
  void checkAll()
  setInterval(() => void checkAll(), config.pollIntervalMs)
}
