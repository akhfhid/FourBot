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

/** Data JSON semua command untuk deploy ke Discord. */
export function commandData() {
  return commands.map((c) => c.data.toJSON())
}
