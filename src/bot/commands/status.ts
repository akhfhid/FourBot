import { SlashCommandBuilder, type AutocompleteInteraction, type ChatInputCommandInteraction } from 'discord.js'
import { config } from '../../config'
import { getStatus, type ServiceStatus } from '../../lib/db'
import { LEVEL_COLOR, formatDuration, statusEmbed, statusEmoji } from '../../lib/embed'
import { PROJECTS, Projects, type ServiceDef } from '../../lib/projects'

export const data = new SlashCommandBuilder()
  .setName('status')
  .setDescription('Cek status semua service Four Project')
  .addStringOption((opt) =>
    opt
      .setName('project')
      .setDescription('Filter project (default: all)')
      .setAutocomplete(true),
  )

/** Autocomplete untuk opsi `project`: 'all' + semua key project. */
export function autocomplete(interaction: AutocompleteInteraction): void {
  const focused = interaction.options.getFocused(true)
  if (focused.name !== 'project') return void interaction.respond([])
  const choices = ['all', ...Projects.list().map((p) => p.key)]
    .filter((k) => k.toLowerCase().includes(focused.value.toLowerCase()))
    .slice(0, 25)
    .map((k) => ({ name: k === 'all' ? 'all (semua project)' : PROJECTS[k].label, value: k }))
  void interaction.respond(choices)
}

interface CheckResult {
  service: ServiceDef
  projectKey: string
  status: 'up' | 'slow' | 'down'
  latencyMs: number | null
  downSince: string | null
}

/** Ping satu service, ukur latency. Never throw (pakai allSettled di caller, tapi tetap aman). */
async function checkService(projectKey: string, service: ServiceDef): Promise<CheckResult> {
  const started = performance.now()
  try {
    const res = await fetch(service.url, { signal: AbortSignal.timeout(2000) })
    const latencyMs = Math.round(performance.now() - started)
    if (!res.ok) {
      return { service, projectKey, status: 'down', latencyMs: null, downSince: new Date().toISOString() }
    }
    return {
      service,
      projectKey,
      status: latencyMs > config.slowThresholdMs ? 'slow' : 'up',
      latencyMs,
      downSince: null,
    }
  } catch {
    return { service, projectKey, status: 'down', latencyMs: null, downSince: new Date().toISOString() }
  }
}

/** Detik sejak timestamp ISO db (guard kalau format tidak valid). */
function secondsSince(iso: string): number | null {
  const t = Date.parse(iso)
  return Number.isNaN(t) ? null : Math.max(0, (Date.now() - t) / 1000)
}

/** Gabungkan hasil live check dengan status terakhir di db. */
function mergeDb(result: CheckResult, row: ServiceStatus | undefined): CheckResult {
  if (result.status !== 'down' || !row) return result
  // Lama down: kalau db juga mencatat down, pakai last_change_at dari db.
  if (row.status === 'down' && row.last_change_at) {
    return { ...result, downSince: row.last_change_at }
  }
  return result
}

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply()

  const profile = interaction.options.getString('project') ?? 'all'
  const scope = profile !== 'all' && Projects.get(profile) ? profile : 'all'

  // Live check semua service paralel, per project.
  const scoped = Projects.list().filter((p) => scope === 'all' || p.key === scope)
  const groups = await Promise.all(
    scoped.map(async (project) => {
      const settled = await Promise.allSettled(project.services.map((s) => checkService(project.key, s)))
      const checks = settled.map((r, i) => {
        if (r.status === 'fulfilled') return r.value
        // fetch melempar di luar checkService seharusnya tidak terjadi, tapi jaga-jaga.
        return {
          service: project.services[i],
          projectKey: project.key,
          status: 'down' as const,
          latencyMs: null,
          downSince: new Date().toISOString(),
        }
      })
      return { project, checks }
    }),
  )

  const results = groups.flatMap((g) => g.checks).map((r) => mergeDb(r, getStatus(r.service.key)))

  // Baris per project: "FourFlix — 🟢 web 31ms · 🟢 api 28ms"
  const lines = groups.map(({ project, checks }) => {
    const parts = checks.map((r) => {
      const emoji = statusEmoji(r.status)
      if (r.status === 'down') {
        const since = r.downSince ? secondsSince(r.downSince) : null
        return `${emoji} ${r.service.kind} DOWN${since !== null ? ` ${formatDuration(since)}` : ''}`
      }
      return `${emoji} ${r.service.kind} ${r.latencyMs ?? '?'}ms`
    })
    return `**${project.label}** — ${parts.join(' · ')}`
  })

  const anyDown = results.some((r) => r.status === 'down')
  const anySlow = results.some((r) => r.status === 'slow')
  const color = anyDown ? LEVEL_COLOR.error : anySlow ? LEVEL_COLOR.warn : LEVEL_COLOR.info

  const uptimeS = Math.floor(process.uptime())
  const embed = statusEmbed({
    title: '📊 FourBot Status',
    description: lines.join('\n') || '_Tidak ada service untuk profile ini._',
    color,
    footer: `profile: ${scope} · uptime: ${formatDuration(uptimeS)}`,
  })

  await interaction.editReply({ embeds: [embed] })
}
