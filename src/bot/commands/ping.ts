import { SlashCommandBuilder, type ChatInputCommandInteraction } from 'discord.js'
import { MessageFlags } from 'discord.js'

export const data = new SlashCommandBuilder().setName('ping').setDescription('Cek latency bot ke Discord')

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const wsPing = Math.round(interaction.client.ws.ping)
  const uptimeS = Math.floor(process.uptime())
  const up = `${Math.floor(uptimeS / 60)}m ${uptimeS % 60}s`
  await interaction.reply({ content: `🏓 Pong! \`${wsPing}ms\` · uptime \`${up}\``, flags: MessageFlags.Ephemeral })
}
