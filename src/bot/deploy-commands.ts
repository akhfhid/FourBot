/**
 * Deploy slash commands ke guild (jalan sekali manual / saat deploy):
 *   bun run src/bot/deploy-commands.ts
 *
 * Overwrite semua command guild dengan data dari commandData().
 */
import { Client, GatewayIntentBits, REST, Routes } from 'discord.js'
import { config } from '../config'
import { commandData } from './commands'

async function resolveApplicationId(rest: REST): Promise<string> {
  // 1) Env override.
  const fromEnv = process.env.DISCORD_CLIENT_ID
  if (fromEnv) return fromEnv

  // 2) Login bot minimal untuk ambil application id, lalu destroy.
  const client = new Client({ intents: [GatewayIntentBits.Guilds] })
  await client.login(config.discordToken)
  const appId = client.application?.id
  await client.destroy()
  if (!appId) throw new Error('[deploy] tidak bisa mendapat application id dari token')
  return appId
}

async function main(): Promise<void> {
  if (!config.discordToken) {
    console.error('[deploy] DISCORD_TOKEN belum diisi')
    process.exit(1)
  }

  const rest = new REST().setToken(config.discordToken)
  const body = commandData()
  // Argumen "global" -> daftarkan command global (berlaku semua server,
  // propagasi bisa sampai ±1 jam). Tanpa argumen -> guild-scoped (instan).
  const global = process.argv.includes('global')

  try {
    const clientId = await resolveApplicationId(rest)

    if (global) {
      const result = (await rest.put(Routes.applicationCommands(clientId), { body })) as unknown[]
      console.log(`[deploy] ${result.length} slash command GLOBAL terdaftar (propagasi bisa beberapa menit s/d 1 jam)`)
    } else {
      if (!config.guildId) {
        console.error('[deploy] DISCORD_GUILD_ID belum diisi (atau jalankan: bun run src/bot/deploy-commands.ts global)')
        process.exit(1)
      }
      const result = (await rest.put(Routes.applicationGuildCommands(clientId, config.guildId), { body })) as unknown[]
      console.log(`[deploy] ${result.length} slash command terdaftar di guild ${config.guildId}`)
    }
  } catch (err) {
    console.error('[deploy] gagal deploy commands:', err)
    process.exit(1)
  }
}

void main()
