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
      // Sinkronkan command PER-GUILD (plugin per-guild: body beda tiap guild) + wipe global sekali.
      try {
        const { commandDataForGuild } = await import('./commands')
        const clientId = c.application.id
        const rest = new REST().setToken(config.discordToken)
        // Pembersihan: command global tidak dipakai lagi (semua per-guild, instan).
        await rest.put(Routes.applicationCommands(clientId), { body: [] })
        await Promise.allSettled(
          c.guilds.cache.map(async (g) =>
            rest
              .put(Routes.applicationGuildCommands(clientId, g.id), { body: await commandDataForGuild(g.id) })
              .then(() => console.log(`[plugins] command tersinkron instan ke guild ${g.id}`)),
          ),
        )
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
