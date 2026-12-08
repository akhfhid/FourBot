import type { Client, Interaction } from 'discord.js'
import { MessageFlags } from 'discord.js'
import { commands } from '../commands'

/**
 * Pasang semua event handler interaksi ke client:
 * - ChatInputCommand -> eksekusi command dari registry (dengan try/catch).
 * - Autocomplete -> handler autocomplete per command (mis. field `project` di /status).
 */
export function registerInteractionHandlers(client: Client): void {
  client.on('interactionCreate', async (interaction: Interaction) => {
    try {
      if (interaction.isAutocomplete()) {
        const command = commands.get(interaction.commandName)
        if (command?.autocomplete) await command.autocomplete(interaction)
        return
      }

      if (!interaction.isChatInputCommand()) return

      const command = commands.get(interaction.commandName)
      if (!command) {
        await interaction.reply({ content: '❓ Unknown command.', flags: MessageFlags.Ephemeral })
        return
      }

      // Plugin per-guild: command hanya berlaku di guild pembuatnya.
      if (command.guildId && interaction.guildId !== command.guildId) {
        await interaction.reply({
          content: '🔒 Command ini cuma tersedia di server pembuatnya.',
          flags: MessageFlags.Ephemeral,
        })
        return
      }

      await command.execute(interaction)
    } catch (err) {
      const name = interaction.isChatInputCommand() ? interaction.commandName : 'interaction'
      console.error(`[cmd] error pada /${name}:`, err)
      await replyError(interaction)
    }
  })
}

/** Balas error sesuai state interaksi (deferred / belum di-reply). */
async function replyError(interaction: Interaction): Promise<void> {
  if (!interaction.isRepliable()) return
  const content = '⚠️ Terjadi error saat menjalankan command.'
  try {
    if (interaction.deferred || interaction.replied) {
      await interaction.editReply({ content })
    } else if (interaction.isChatInputCommand()) {
      await interaction.reply({ content, flags: MessageFlags.Ephemeral })
    }
  } catch (replyErr) {
    console.error('[cmd] gagal mengirim pesan error:', replyErr)
  }
}
