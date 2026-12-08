import { readdirSync } from 'node:fs'
import { join, basename } from 'node:path'
import type { FourBotPlugin } from './types'

const SELF_DIR = import.meta.dir

/**
 * Muat semua plugin aktif (src/plugins/*.plugin.ts).
 * Folder pending/ diabaikan — file di sana menunggu approve owner.
 */
export async function loadPlugins(): Promise<{ plugin: FourBotPlugin; file: string }[]> {
  const files = readdirSync(SELF_DIR).filter(
    (f) => f.endsWith('.plugin.ts') && !f.startsWith('_'),
  )
  const loaded: { plugin: FourBotPlugin; file: string }[] = []

  for (const file of files) {
    try {
      const mod = await import(join(SELF_DIR, file))
      const plugin = mod as Partial<FourBotPlugin>
      if (!plugin.key || !plugin.data || typeof plugin.execute !== 'function') {
        console.warn(`[plugins] ${file} tidak valid (butuh export key, data, execute) — dilewati`)
        continue
      }
      const expected = basename(file).replace('.plugin.ts', '')
      if (plugin.key !== expected) {
        console.warn(`[plugins] ${file}: key '${plugin.key}' tidak cocok dengan nama file ('${expected}') — dilewati`)
        continue
      }
      loaded.push({ plugin: plugin as FourBotPlugin, file })
      console.log(`[plugins] loaded: ${plugin.key}`)
    } catch (err) {
      console.error(`[plugins] gagal load ${file}:`, err)
    }
  }
  return loaded
}
