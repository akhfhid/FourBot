/**
 * Deploy slash commands PER-GUILD (jalan sekali manual / saat deploy):
 *   bun run src/bot/deploy-commands.ts
 *
 * - Command GLOBAL dihapus sekali (tidak dipakai lagi — semua per-guild, instan).
 * - Untuk tiap guild: PUT applicationGuildCommands dengan commandDataForGuild(guildId).
 */
import { Client, GatewayIntentBits, REST, Routes } from 'discord.js'
import { config } from '../config'
import { commandDataForGuild } from './commands'

async function main(): Promise<void> {
  if (!config.discordToken) {
    console.error('[deploy] DISCORD_TOKEN belum diisi')
    process.exit(1)
  }

  // Login minimal untuk dapat clientId + daftar guild.
  const client = new Client({ intents: [GatewayIntentBits.Guilds] })
  await client.login(config.discordToken)
  const clientId = client.application?.id
  if (!clientId) {
    console.error('[deploy] tidak bisa mendapat application id dari token')
    await client.destroy()
    process.exit(1)
  }

  try {
    // Pastikan plugin ter-load sebelum ambil data command.
    const { ensurePluginsLoaded } = await import('./commands')
    await ensurePluginsLoaded()

    const rest = new REST().setToken(config.discordToken)

    // Bersihkan command global sekali (tidak dipakai lagi).
    await rest.put(Routes.applicationCommands(clientId), { body: [] })
    console.log('[deploy] command global dihapus (semua command sekarang per-guild)')

    // Daftar guild via REST (bukan cache gateway — login minimal belum cache guild).
    const guilds = (await rest.get(Routes.userGuilds())) as { id: string; name?: string }[]
    console.log(`[deploy] sinkronisasi command ke ${guilds.length} guild...`)

    for (const guild of guilds) {
      const body = await commandDataForGuild(guild.id)
      const result = (await rest.put(Routes.applicationGuildCommands(clientId, guild.id), { body })) as unknown[]
      console.log(`[deploy] guild ${guild.id}${guild.name ? ` (${guild.name})` : ''}: ${result.length} command terdaftar`)
    }
  } catch (err) {
    console.error('[deploy] gagal deploy commands:', err)
    process.exit(1)
  } finally {
    await client.destroy()
  }
}

void main()
