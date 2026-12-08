import { Client, Events, GatewayIntentBits, REST, Routes } from 'discord.js'
import { config } from '../config'
import { registerInteractionHandlers } from './handlers/interaction'
import { registerMessageHandlers } from './handlers/message'
import { initPluginManager } from '../plugins/manager'
import { ensurePluginsLoaded } from './commands'

/**
 * Client bot level module. Dibuat sekali di startBot(),
 * bisa diambil ulang lewat getClient() dari modul lain (mis. notifier).
 */
let client: Client | null = null

export function getClient(): Client | null {
  return client
}

/** Client yang pasti sudah login; throw kalau bot belum di-start. */
export function requireClient(): Client {
  if (!client) throw new Error('[bot] client belum di-start (panggil startBot() dulu)')
  return client
}

/** Buat client, pasang event handlers, dan login ke Discord. */
export async function startBot(): Promise<Client> {
  if (client) return client

  client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent],
  })

  registerInteractionHandlers(client)
  registerMessageHandlers(client)
  initPluginManager(client)

  client.once(Events.ClientReady, async (c) => {
    console.log(`[bot] logged in as ${c.user.tag}`)
    try {
      await ensurePluginsLoaded()
      // Sinkronkan command per-guild biar plugin yang di-approve langsung muncul instan.
      try {
        const { commandDataAsync } = await import('./commands')
        const body = await commandDataAsync()
        const clientId = c.application.id
        const rest = new REST().setToken(config.discordToken)
        await Promise.allSettled(
          c.guilds.cache.map((g) => rest.put(Routes.applicationGuildCommands(clientId, g.id), { body })),
        )
        console.log(`[plugins] command tersinkron instan ke ${c.guilds.cache.size} guild`)
      } catch (err) {
        console.error('[plugins] sinkronisasi guild command gagal:', err)
      }
    } catch (err) {
      console.error('[bot] gagal memuat plugin:', err)
    }
  })

  client.on(Events.Error, (err) => {
    console.error('[bot] client error:', err)
  })

  await client.login(config.discordToken)
  return client
}
