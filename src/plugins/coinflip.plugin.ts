import { SlashCommandBuilder, type ChatInputCommandInteraction } from 'discord.js'

export const key = 'coinflip'
export const data = new SlashCommandBuilder()
  .setName('coinflip')
  .setDescription('Koin dilempar: Head atau Tail?')

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const result = Math.random() < 0.5 ? 'Head' : 'Tail'
  const emoji = result === 'Head' ? '🪙' : '🎯'
  await interaction.reply(`${emoji} Koin mendarat di... **${result}**!`)
}