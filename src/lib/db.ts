import { Database } from 'bun:sqlite'
import { config } from '../config'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

mkdirSync(dirname(config.dbPath), { recursive: true })

export const db = new Database(config.dbPath, { create: true })

db.exec('PRAGMA journal_mode = WAL;')

/** Migrasi sederhana versi berurutan. */
const migrations: string[] = [
  // v1: tabel inti
  `
  CREATE TABLE IF NOT EXISTS service_status (
    key            TEXT PRIMARY KEY,
    status         TEXT NOT NULL DEFAULT 'up',   -- up | down | slow
    latency_ms     INTEGER,
    last_ok_at     TEXT,
    last_change_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );

  CREATE TABLE IF NOT EXISTS incident_history (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    service_key  TEXT NOT NULL,
    cause        TEXT NOT NULL,                  -- down | slow
    started_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    resolved_at  TEXT,
    duration_s   INTEGER
  );

  CREATE TABLE IF NOT EXISTS notification_log (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    project     TEXT NOT NULL,
    event       TEXT NOT NULL,
    level       TEXT NOT NULL DEFAULT 'info',    -- info | warn | error
    title       TEXT,
    message     TEXT,
    data        TEXT,                            -- JSON
    message_id  TEXT,
    created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );

  CREATE TABLE IF NOT EXISTS guild_config (
    guild_id         TEXT PRIMARY KEY,
    admin_channel_id TEXT,
    log_channel_id   TEXT,
    notify_key       TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_incident_service
    ON incident_history (service_key, started_at DESC);
  `,
]

export function migrate(): void {
  db.exec(`CREATE TABLE IF NOT EXISTS _migrations (version INTEGER PRIMARY KEY, applied_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')))`)
  const applied = new Set(
    db.query<{ version: number }, []>('SELECT version FROM _migrations').all().map((r) => r.version),
  )
  migrations.forEach((sql, i) => {
    const version = i + 1
    if (applied.has(version)) return
    db.transaction(() => {
      db.exec(sql)
      db.query('INSERT INTO _migrations (version) VALUES (?)').run(version)
    })()
    console.log(`[db] migration v${version} applied`)
  })
}

// ---------- helper service_status ----------

export interface ServiceStatus {
  key: string
  status: 'up' | 'down' | 'slow'
  latency_ms: number | null
  last_ok_at: string | null
  last_change_at: string
}

export function getStatus(key: string): ServiceStatus | undefined {
  return db.query<ServiceStatus, [string]>('SELECT * FROM service_status WHERE key = ?').get(key) ?? undefined
}

export function upsertStatus(key: string, status: 'up' | 'down' | 'slow', latencyMs: number | null): void {
  db.query(
    `INSERT INTO service_status (key, status, latency_ms, last_ok_at, last_change_at)
     VALUES (?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
     ON CONFLICT(key) DO UPDATE SET
       status = excluded.status,
       latency_ms = excluded.latency_ms,
       last_ok_at = excluded.last_ok_at,
       last_change_at = CASE WHEN service_status.status != excluded.status
                             THEN excluded.last_change_at ELSE service_status.last_change_at END`,
  ).run(key, status, latencyMs, status !== 'down' ? new Date().toISOString() : null)
}

export function openIncident(serviceKey: string, cause: 'down' | 'slow'): number {
  const r = db.query<{ id: number }, [string, string]>(
    `INSERT INTO incident_history (service_key, cause) VALUES (?, ?) RETURNING id`,
  ).get(serviceKey, cause)
  if (!r) throw new Error(`openIncident: gagal insert untuk ${serviceKey}`)
  return r.id
}

export function resolveIncident(id: number, startedAt: string): void {
  db.query(
    `UPDATE incident_history
       SET resolved_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'),
           duration_s  = CAST((julianday('now') - julianday(?)) * 86400 AS INTEGER)
     WHERE id = ?`,
  ).run(startedAt, id)
}

export function getOpenIncident(serviceKey: string): { id: number; started_at: string; cause: string } | undefined {
  return (
    db
      .query<{ id: number; started_at: string; cause: string }, [string]>(
        `SELECT id, started_at, cause FROM incident_history
       WHERE service_key = ? AND resolved_at IS NULL
       ORDER BY started_at DESC LIMIT 1`,
      )
      .get(serviceKey) ?? undefined
  )
}

export function logNotification(row: {
  project: string
  event: string
  level: string
  title?: string
  message?: string
  data?: unknown
  messageId?: string
}): void {
  db.query(
    `INSERT INTO notification_log (project, event, level, title, message, data, message_id)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(row.project, row.event, row.level, row.title ?? null, row.message ?? null, row.data ? JSON.stringify(row.data) : null, row.messageId ?? null)
}
