import { Elysia, t } from 'elysia'
import { config } from '../../config'
import { PROJECTS } from '../../lib/projects'
import { logNotification } from '../../lib/db'
import { notifyEmbed, type Level } from '../../lib/embed'
import { requireClient } from '../../bot/client'

/**
 * POST /notify/:project — webhook notifikasi antar project.
 * Auth: header X-Notify-Key harus sama dengan config.notifyKey.
 */
export const notifyRoutes = new Elysia({ name: 'routes.notify' }).post(
  '/notify/:project',
  async (ctx) => {
    try {
      // ---- auth ----
      if (ctx.headers['x-notify-key'] !== config.notifyKey) {
        ctx.set.status = 401
        return { error: 'unauthorized' }
      }

      // ---- project ----
      const project = PROJECTS[ctx.params.project]
      if (!project) {
        ctx.set.status = 404
        return { error: 'unknown project' }
      }

      // ---- body (sudah divalidasi t => 422 otomatis kalau tidak sesuai) ----
      const body = ctx.body
      const level: Level = body.level ?? 'info'
      const embed = notifyEmbed({
        projectKey: project.key,
        level,
        event: body.event,
        title: body.title,
        message: body.message,
        data: body.data,
      })

      // ---- kirim ke channel ----
      const channelId = body.channelId ?? project.notifyChannelId ?? config.logChannelId
      let messageId: string
      try {
        const client = requireClient()
        const channel = await client.channels.fetch(channelId)
        if (!channel || !channel.isTextBased() || !('send' in channel)) {
          throw new Error('not text-based')
        }
        const message = await channel.send({ embeds: [embed] })
        messageId = message.id
      } catch (err) {
        console.warn(`[api] channel unavailable (${channelId}): ${String(err)}`)
        ctx.set.status = 502
        return { error: 'channel unavailable' }
      }

      // ---- audit log ----
      logNotification({
        project: project.key,
        event: body.event,
        level,
        title: body.title,
        message: body.message,
        data: body.data,
        messageId,
      })

      ctx.set.status = 201
      return { sent: true, messageId }
    } catch (err) {
      console.error('[api] /notify error:', err)
      ctx.set.status = 500
      return { error: 'internal error' }
    }
  },
  {
    body: t.Object({
      event: t.String({ minLength: 1 }),
      level: t.Optional(t.Union([t.Literal('info'), t.Literal('warn'), t.Literal('error')])),
      title: t.Optional(t.String()),
      message: t.Optional(t.String()),
      data: t.Optional(t.Record(t.String(), t.Any())),
      channelId: t.Optional(t.String()),
    }),
  },
)
