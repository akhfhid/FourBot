import { EmbedBuilder, type ColorResolvable } from 'discord.js'
import { PROJECTS } from './projects'

export type Level = 'info' | 'warn' | 'error'

export const LEVEL_COLOR: Record<Level, number> = {
  info: 0x57f287,
  warn: 0xfee75c,
  error: 0xed4245,
}

const STATUS_EMOJI: Record<string, string> = {
  up: '🟢',
  down: '🔴',
  slow: '🟡',
}

/** Embed notifikasi generik dari POST /notify/:project. */
export function notifyEmbed(opts: {
  projectKey: string
  level: Level
  event: string
  title?: string
  message?: string
  data?: Record<string, unknown>
}): EmbedBuilder {
  const project = PROJECTS[opts.projectKey]
  const embed = new EmbedBuilder()
    .setColor(project?.color ?? LEVEL_COLOR[opts.level])
    .setTitle(opts.title ?? `${project?.label ?? opts.projectKey} — ${opts.event}`)
    .setTimestamp()

  if (opts.message) embed.setDescription(opts.message)

  embed.addFields(
    { name: 'Project', value: project?.label ?? opts.projectKey, inline: true },
    { name: 'Event', value: opts.event, inline: true },
    { name: 'Level', value: opts.level, inline: true },
  )

  if (opts.data && Object.keys(opts.data).length > 0) {
    const lines = Object.entries(opts.data)
      .map(([k, v]) => `\`${k}\`: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
      .join('\n')
    embed.addFields({ name: 'Detail', value: lines.slice(0, 1024) })
  }

  return embed
}

/** Embed status service (dipakai poller & /status). */
export function statusEmbed(opts: {
  title: string
  description?: string
  color: ColorResolvable
  fields?: { name: string; value: string; inline?: boolean }[]
  footer?: string
}): EmbedBuilder {
  const embed = new EmbedBuilder()
    .setTitle(opts.title)
    .setColor(opts.color)
    .setTimestamp()

  if (opts.description) embed.setDescription(opts.description)
  if (opts.fields?.length) embed.addFields(opts.fields)
  if (opts.footer) embed.setFooter({ text: opts.footer })

  return embed
}

export function statusEmoji(status: string): string {
  return STATUS_EMOJI[status] ?? '⚪'
}

/** Format durasi dari detik -> "4m 12s". */
export function formatDuration(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)}s`
  const m = Math.floor(seconds / 60)
  const s = Math.round(seconds % 60)
  if (m < 60) return `${m}m ${s}s`
  const h = Math.floor(m / 60)
  return `${h}h ${m % 60}m`
}
