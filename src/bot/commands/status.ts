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

  // ---- ringkasan global ----
  const total = results.length
  const countUp = results.filter((r) => r.status === 'up').length
  const countSlow = results.filter((r) => r.status === 'slow').length
  const countDown = results.filter((r) => r.status === 'down').length
  const avgLatency = (() => {
    const ups = results.filter((r) => r.latencyMs !== null) as (CheckResult & { latencyMs: number })[]
    if (ups.length === 0) return null
    return Math.round(ups.reduce((a, r) => a + r.latencyMs, 0) / ups.length)
  })()

  const summaryParts = [`${countUp}/${total} up`]
  if (countSlow > 0) summaryParts.push(`${countSlow} slow`)
  if (countDown > 0) summaryParts.push(`${countDown} down`)
  if (avgLatency !== null) summaryParts.push(`rata-rata ${avgLatency}ms`)

  const headline =
    countDown === 0
      ? `**Semua service sehat** — ${summaryParts.join(' · ')}`
      : `**${countDown} dari ${total} service down** — ${summaryParts.join(' · ')}`

  // ---- diagram topologi: 4 app memakai 4 instansi FourAPI (tanpa port) ----
  const markOf = (key: string): string => {
    const r = results.find((x) => x.service.key === key)
    return r?.status === 'up' ? 'o' : r?.status === 'slow' ? '~' : 'x'
  }
  const apiMark = (app: string): string => {
    const api = groups.find((g) => g.project.key === app)?.checks.find((c) => c.service.kind === 'api')
    return api?.status === 'up' ? 'o' : api?.status === 'slow' ? '~' : 'x'
  }
  const diagram = [
    '  FourAPI — satu core API, empat instansi',
    '  ────────────────────────────────────────',
    `  ${markOf('fourflix-web')} fourflix   ->  ${apiMark('fourflix')} fourapi`,
    `  ${markOf('fournime-web')} fournime   ->  ${apiMark('fournime')} fourapi`,
    `  ${markOf('fourcomic-web')} fourcomic  ->  ${apiMark('fourcomic')} fourapi`,
    `  ${markOf('fourhua-web')} fourhua    ->  ${apiMark('fourhua')} fourapi`,
    '  ',
    '  o = up   ~ = slow   x = down',
    '  fourbot: komponen ini (3011)',
  ].join('\n')

  // ---- field per project (grid 2x2) ----
  const fields = groups.map(({ project, checks }, i) => {
    const rows = checks.map((r) => {
      if (r.status === 'down') {
        const since = r.downSince ? secondsSince(r.downSince) : null
        return `\`${r.service.kind.padEnd(4)}\` DOWN${since !== null ? ` ${formatDuration(since)}` : ''}`
      }
      return `\`${r.service.kind.padEnd(4)}\` ${r.status === 'slow' ? 'SLOW' : 'UP'} **${r.latencyMs ?? '?'}ms**`
    })

    return {
      name: project.label,
      value: rows.join('\n'),
      // 2 project per baris: inline kecuali tiap pasangan terakhir.
      inline: !(groups.length >= 2 && i % 2 === 1),
    }
  })

  const anyDown = results.some((r) => r.status === 'down')
  const anySlow = results.some((r) => r.status === 'slow')
  const color = anyDown ? LEVEL_COLOR.error : anySlow ? LEVEL_COLOR.warn : LEVEL_COLOR.info

  const uptimeS = Math.floor(process.uptime())
  const embed = statusEmbed({
    title: 'Four Project — Status',
    description: `${headline}\n\`\`\`\n${diagram}\n\`\`\``,
    color,
    fields,
    footer: `FourBot · profile ${scope} · uptime ${formatDuration(uptimeS)}`,
  })

  await interaction.editReply({ embeds: [embed] })
}
