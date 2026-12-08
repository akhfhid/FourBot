import {
  Collection,
  type AutocompleteInteraction,
  type ChatInputCommandInteraction,
  type SlashCommandBuilder,
  type SlashCommandOptionsOnlyBuilder,
  type SlashCommandSubcommandsOnlyBuilder,
} from 'discord.js'
import * as ping from './ping'
import * as status from './status'
import { loadPlugins } from '../../plugins/loader'
import type { FourBotPlugin } from '../../plugins/types'

export interface BotCommand {
  data: SlashCommandBuilder | SlashCommandOptionsOnlyBuilder | SlashCommandSubcommandsOnlyBuilder
  execute: (interaction: ChatInputCommandInteraction) => Promise<void>
  /** Autocomplete handler opsional (command dengan opsi autocomplete). */
  autocomplete?: (interaction: AutocompleteInteraction) => void
  /** Kalau diisi: command ini cuma tersedia di guild tersebut (plugin per-guild). */
  guildId?: string
}

/** Registry semua slash command. */
export const commands = new Collection<string, BotCommand>()

commands.set(ping.data.name, { data: ping.data, execute: ping.execute })
commands.set(status.data.name, {
  data: status.data,
  execute: status.execute,
  autocomplete: status.autocomplete,
})

/**
 * Plugin dinamis (src/plugins/*.plugin.ts) — sinkron saat import pertama.
 * Loader async; kita jalankan dan merge sekali di startup.
 *
 * Registry key: `${key}:${guildId}` untuk plugin per-guild (key sama boleh
 * hidup di beberapa server), plain `${key}` untuk core & plugin global legacy.
 */
let pluginsLoaded = false
let registeredPlugins: FourBotPlugin[] = []
export function registryKeyFor(key: string, guildId?: string): string {
  return guildId ? `${key}:${guildId}` : key
}
export async function ensurePluginsLoaded(): Promise<FourBotPlugin[]> {
  if (pluginsLoaded) return registeredPlugins
  pluginsLoaded = true
  const loaded = await loadPlugins()
  const added: FourBotPlugin[] = []
  for (const { plugin } of loaded) {
    const rk = registryKeyFor(plugin.key, plugin.guildId)
    if (commands.has(rk)) {
      console.warn(`[plugins] '${rk}' bentrok dengan command lain — dilewati`)
      continue
    }
    commands.set(rk, {
      data: plugin.data as BotCommand['data'],
      execute: plugin.execute.bind(plugin),
      guildId: plugin.guildId,
    })
    added.push(plugin)
  }
  registeredPlugins = added
  return added
}

/**
 * Lookup command untuk interaksi: coba scoped guild dulu (plugin per-guild),
 * lalu plain (core command & plugin global legacy).
 */
export function findBotCommand(name: string, guildId?: string | null): BotCommand | undefined {
  if (guildId) {
    const scoped = commands.get(`${name}:${guildId}`)
    if (scoped) return scoped
  }
  const plain = commands.get(name)
  // plain entry yang scoped ke guild lain tidak boleh kepakai di guild ini
  if (plain && plain.guildId && plain.guildId !== guildId) return undefined
  return plain
}

/**
 * Daftar JSON command untuk satu guild: core (ping/status) + plugin global + plugin guild itu.
 * (instan — dipakai deploy per-guild).
 */
export async function commandDataForGuild(guildId: string): Promise<unknown[]> {
  await ensurePluginsLoaded()
  return commands
    .filter((c) => c.guildId === undefined || c.guildId === guildId)
    .map((c) => c.data.toJSON())
}

/** Semua command (static + plugin, lintas guild) — kompatibilitas manager hot-load. */
export async function commandDataAsync() {
  await ensurePluginsLoaded()
  return commands.map((c) => c.data.toJSON())
}

/** Sinkron (tanpa memuat plugin) — untuk handler runtime. */
export function commandData() {
  return commands.map((c) => c.data.toJSON())
}
