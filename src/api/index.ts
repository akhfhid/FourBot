import { Elysia } from 'elysia'
import { config } from '../config'
import { Projects } from '../lib/projects'
import { getStatus } from '../lib/db'
import { healthRoutes } from './routes/health'
import { notifyRoutes } from './routes/notify'

/** Start HTTP API (Elysia) di 127.0.0.1:config.port. */
export function startApi(): void {
  const app = new Elysia({ name: 'api' })
    .use(healthRoutes)
    .use(notifyRoutes)
    .get('/status', (ctx) => {
      // ---- auth sama seperti /notify ----
      if (ctx.headers['x-notify-key'] !== config.notifyKey) {
        ctx.set.status = 401
        return { error: 'unauthorized' }
      }

      const services = Projects.servicesFor(config.profile).map((svc) => ({
        key: svc.key,
        label: svc.label,
        kind: svc.kind,
        url: svc.url,
        systemd: svc.systemd,
        status: getStatus(svc.key) ?? null,
      }))

      return {
        profile: config.profile,
        checked_at: new Date().toISOString(),
        services,
      }
    })
    .listen({ port: config.port, hostname: '127.0.0.1' })

  console.log(`[api] listening on 127.0.0.1:${app.server?.port ?? config.port}`)
}
