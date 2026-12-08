import { Elysia } from 'elysia'
import { db } from '../../lib/db'
import { getClient } from '../../bot/client'

/** Cek koneksi DB cepat (SELECT 1). */
function dbOk(): boolean {
  try {
    db.query('SELECT 1').get()
    return true
  } catch {
    return false
  }
}

/**
 * GET /health — tanpa auth, untuk uptime monitor.
 * Status selalu 'ok' selama proses hidup; discord/db hanya boolean.
 */
export const healthRoutes = new Elysia({ name: 'routes.health' }).get('/health', () => {
  let discord = false
  try {
    discord = getClient()?.isReady() ?? false
  } catch {
    discord = false
  }

  return {
    status: 'ok' as const,
    uptime: process.uptime(),
    discord,
    db: dbOk(),
  }
})
