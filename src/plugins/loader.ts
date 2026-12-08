import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { FourBotPlugin } from './types'

const SELF_DIR = import.meta.dir

/**
 * Konvensi nama file plugin:
 * - `dice.123456789012345678.plugin.ts` -> plugin 'dice' scoped ke guild 123456789012345678
 * - `coinflip.plugin.ts` (tanpa guildId) -> plugin legacy global (semua guild)
 *
 * Return { plugin, file } dengan plugin.guildId terisi (undefined untuk plugin global).
 */
export async function loadPlugins(): Promise<{ plugin: FourBotPlugin; file: string }[]> {
  const files = readdirSync(SELF_DIR).filter(
    (f) => f.endsWith('.plugin.ts') && !f.startsWith('_'),
  )
  const loaded: { plugin: FourBotPlugin; file: string }[] = []

  for (const file of files) {
    // Parse key + guildId dari nama file: <key>[.<guildId>].plugin.ts
    const stem = file.replace(/\.plugin\.ts$/, '')
    const segments = stem.split('.')
    const key = segments[0]
    const guildId = segments.length > 1 ? segments[segments.length - 1] : undefined
    if (guildId !== undefined && !/^\d{15,21}$/.test(guildId)) {
      console.warn(`[plugins] ${file}: guildId '${guildId}' bukan snowflake valid — dilewati`)
      continue
    }

    try {
      const mod = (await import(join(SELF_DIR, file))) as Partial<FourBotPlugin>
      if (!mod.key || !mod.data || typeof mod.execute !== 'function') {
        console.warn(`[plugins] ${file} tidak valid (butuh export key, data, execute) — dilewati`)
        continue
      }
      if (mod.key !== key) {
        console.warn(`[plugins] ${file}: key '${mod.key}' tidak cocok dengan nama file ('${key}') — dilewati`)
        continue
      }
      const plugin: FourBotPlugin = {
        key,
        guildId,
        data: mod.data,
        execute: mod.execute,
      }
      loaded.push({ plugin, file })
      console.log(`[plugins] loaded: ${plugin.key}${guildId ? ` (guild ${guildId})` : ' (global)'}`)
    } catch (err) {
      console.error(`[plugins] gagal load ${file}:`, err)
    }
  }
  return loaded
}
