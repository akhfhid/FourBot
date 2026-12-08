import { SlashCommandBuilder, type ChatInputCommandInteraction } from 'discord.js'

export const key = 'dice'

export const data = new SlashCommandBuilder()
  .setName('dice')
  .setDescription('Lempar dadu, keluar angka plus status ganjil/genap')
  .addIntegerOption((option) =>
    option
      .setName('sisi')
      .setDescription('Jumlah sisi dadu (default 6, min 2, max 100)')
      .setMinValue(2)
      .setMaxValue(100)
  )

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const sides = interaction.options.getInteger('sisi') ?? 6
  const result = Math.floor(Math.random() * sides) + 1
  const parity = result % 2 === 0 ? 'GENAP' : 'GANJIL'
  await interaction.reply(`🎲 Dadu ${sides} sisi dilempar... hasilnya **${result}** — **${parity}**!`)
}