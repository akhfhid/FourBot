import type { ChatInputCommandInteraction, SlashCommandBuilder } from 'discord.js'

/**
 * Kontrak plugin FourBot: SATU slash command per file.
 * Plugin tidak boleh akses env, filesystem, network, atau child process
 * (divalidasi statis sebelum approve, lihat manager.ts).
 */
export interface FourBotPlugin {
  /** Key unik kebab-case, harus sama dengan nama file (mis. 'coinflip' -> coinflip.plugin.ts). */
  key: string
  /** Kalau diisi: plugin ini cuma aktif untuk guild tersebut. Kalau undefined: semua guild (legacy/global). */
  guildId?: string
  data: SlashCommandBuilder | ReturnType<SlashCommandBuilder['toJSON']> | { toJSON(): unknown }
  execute(interaction: ChatInputCommandInteraction): Promise<void>
}
