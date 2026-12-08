import { Client, Events, GatewayIntentBits } from 'discord.js'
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
