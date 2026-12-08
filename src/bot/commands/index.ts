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
 */
let pluginsLoaded = false
export async function ensurePluginsLoaded(): Promise<FourBotPlugin[]> {
  if (pluginsLoaded) return []
  pluginsLoaded = true
  const loaded = await loadPlugins()
  const added: FourBotPlugin[] = []
  for (const { plugin } of loaded) {
    if (commands.has(plugin.key)) {
      console.warn(`[plugins] '${plugin.key}' bentrok dengan command lain — dilewati`)
      continue
    }
    commands.set(plugin.key, {
      data: plugin.data as BotCommand['data'],
      execute: plugin.execute.bind(plugin),
    })
    added.push(plugin)
  }
  return added
}

/** Data JSON semua command (static + plugin) untuk deploy ke Discord. */
export async function commandDataAsync() {
  await ensurePluginsLoaded()
  return commands.map((c) => c.data.toJSON())
}

/** Sinkron (tanpa memuat plugin) — untuk handler runtime. */
export function commandData() {
  return commands.map((c) => c.data.toJSON())
}
