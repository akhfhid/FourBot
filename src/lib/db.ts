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
  // v2: registry fitur (untuk AI self-knowledge)
  `
  CREATE TABLE IF NOT EXISTS features (
    key         TEXT PRIMARY KEY,             -- 'health-poller', 'notify-api', dst
    label       TEXT NOT NULL,
    description TEXT,
    status      TEXT NOT NULL DEFAULT 'on',   -- on | off
    kind        TEXT NOT NULL DEFAULT 'builtin', -- builtin | dynamic (dibuat lewat chat AI)
    created_by  TEXT,                          -- owner / user id
    created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );`,
  // v3: registry plugin per-guild
  `
  CREATE TABLE IF NOT EXISTS plugins (
    key         TEXT NOT NULL,
    guild_id    TEXT NOT NULL,          -- guild pemilik plugin
    label       TEXT NOT NULL,
    description TEXT,
    created_by  TEXT NOT NULL,          -- user id yang minta
    status      TEXT NOT NULL DEFAULT 'on',  -- on | off
    file        TEXT NOT NULL,          -- nama file plugin, mis 'dice.123.plugin.ts'
    created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    PRIMARY KEY (key, guild_id)
  );`,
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
  seedFeatures()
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

// ---------- helper features (registry fitur untuk AI) ----------

export interface FeatureRow {
  key: string
  label: string
  description: string | null
  status: 'on' | 'off'
  kind: 'builtin' | 'dynamic'
  created_by: string | null
  created_at: string
}

/** Seed fitur bawaan — idempotent, hanya insert yang belum ada. */
export function seedFeatures(): void {
  const builtin: [string, string, string][] = [
    ['health-poller', 'Health Poller', 'Cek live semua service tiap 60 detik, kirim alert ke channel admin saat ada yang down/slow/recovered.'],
    ['slash-commands', 'Slash Commands', '/status (cek live semua service + filter project), /ping (latency bot).'],
    ['notify-api', 'Notify API', 'POST /notify/:project dengan header X-Notify-Key — service lain bisa kirim notifikasi ke Discord lewat bot.'],
    ['ai-chat', 'AI Chat', 'Tag atau reply bot -> dia jawab pakai AI (kenari/solar-mini-4-5) dengan akses tool status/insiden.'],
    ['ops-api', 'Ops API', 'GET /health dan GET /status (JSON) untuk monitoring eksternal.'],
  ]
  const insert = db.query(
    `INSERT OR IGNORE INTO features (key, label, description, status, kind, created_by)
     VALUES (?, ?, ?, 'on', 'builtin', 'system')`,
  )
  for (const [key, label, description] of builtin) insert.run(key, label, description)
}

export function listFeatures(): FeatureRow[] {
  return db.query<FeatureRow, []>('SELECT * FROM features ORDER BY kind, key').all()
}

export function upsertFeature(f: {
  key: string
  label: string
  description?: string
  status?: 'on' | 'off'
  kind?: 'builtin' | 'dynamic'
  createdBy?: string
}): void {
  db.query(
    `INSERT INTO features (key, label, description, status, kind, created_by)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET
       label = excluded.label,
       description = excluded.description,
       status = excluded.status,
       kind = excluded.kind,
       created_by = excluded.created_by`,
  ).run(f.key, f.label, f.description ?? null, f.status ?? 'on', f.kind ?? 'dynamic', f.createdBy ?? null)
}

export function deleteFeature(key: string): boolean {
  const r = db.query('DELETE FROM features WHERE key = ? AND kind = ?').run(key, 'dynamic')
  return r.changes > 0
}

// ---------- helper plugins (registry plugin per-guild) ----------

export interface PluginRow {
  key: string
  guild_id: string
  label: string
  description: string | null
  created_by: string
  status: 'on' | 'off'
  file: string
  created_at: string
}

/** Daftar plugin; tanpa argumen = semua guild. */
export function listPlugins(guildId?: string): PluginRow[] {
  if (guildId === undefined) return db.query<PluginRow, []>('SELECT * FROM plugins ORDER BY guild_id, key').all()
  return db.query<PluginRow, [string]>('SELECT * FROM plugins WHERE guild_id = ? ORDER BY key').all(guildId)
}

export function getPlugin(key: string, guildId: string): PluginRow | undefined {
  return (
    db.query<PluginRow, [string, string]>('SELECT * FROM plugins WHERE key = ? AND guild_id = ?').get(key, guildId) ??
    undefined
  )
}

export function upsertPlugin(p: {
  key: string
  guildId: string
  label: string
  description?: string
  createdBy: string
  status?: 'on' | 'off'
  file: string
}): void {
  db.query(
    `INSERT INTO plugins (key, guild_id, label, description, created_by, status, file)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(key, guild_id) DO UPDATE SET
       label = excluded.label,
       description = excluded.description,
       created_by = excluded.created_by,
       status = excluded.status,
       file = excluded.file`,
  ).run(p.key, p.guildId, p.label, p.description ?? null, p.createdBy, p.status ?? 'on', p.file)
}

export function deletePlugin(key: string, guildId: string): boolean {
  const r = db.query('DELETE FROM plugins WHERE key = ? AND guild_id = ?').run(key, guildId)
  return r.changes > 0
}
