import { config } from '../config'
import { getStatus, type ServiceStatus } from '../lib/db'
import type { ServiceDef } from '../lib/projects'

export interface CheckResult {
  service: ServiceDef
  projectKey: string
  status: 'up' | 'slow' | 'down'
  latencyMs: number | null
  downSince: string | null
}

/** Ping satu service, ukur latency. Tidak pernah throw.
 * Klasifikasi: respons HTTP apa pun (termasuk 404) = service hidup -> up/slow.
 * Hanya error jaringan, timeout, atau 5xx yang dianggap down. */
export async function checkService(projectKey: string, service: ServiceDef): Promise<CheckResult> {
  const started = performance.now()
  try {
    const res = await fetch(service.url, { signal: AbortSignal.timeout(config.healthTimeoutMs) })
    const latencyMs = Math.round(performance.now() - started)
    if (res.status >= 500) {
      return { service, projectKey, status: 'down', latencyMs, downSince: new Date().toISOString() }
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
export function secondsSince(iso: string): number | null {
  const t = Date.parse(iso)
  return Number.isNaN(t) ? null : Math.max(0, (Date.now() - t) / 1000)
}

/** Gabungkan hasil live check dengan status terakhir di db. */
export function mergeDb(result: CheckResult, row: ServiceStatus | undefined): CheckResult {
  if (result.status !== 'down' || !row) return result
  if (row.status === 'down' && row.last_change_at) {
    return { ...result, downSince: row.last_change_at }
  }
  return result
}

/** Live check semua service untuk profile tertentu, digabung data db. */
export async function checkProfile(profile: string): Promise<CheckResult[]> {
  const { Projects } = await import('../lib/projects')
  const scoped = Projects.list().filter((p) => profile === 'all' || p.key === profile)
  const settled = await Promise.allSettled(
    scoped.flatMap((project) => project.services.map((s) => checkService(project.key, s))),
  )
  const all = settled.map((r) =>
    r.status === 'fulfilled' ? r.value : ({ status: 'down', latencyMs: null, downSince: new Date().toISOString() } as CheckResult),
  )
  return all.map((r) => mergeDb(r, getStatus(r.service.key)))
}
