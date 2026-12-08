/**
 * FourBot — entrypoint.
 * Bot Discord + HTTP API monitoring untuk semua Four Project di server SEMATA.
 */

import { config, validateConfig } from './config'
import { migrate } from './lib/db'
import { Projects } from './lib/projects'
import { startBot } from './bot/client'
import { startApi } from './api/index'
import { startPoller } from './monitor/poller'
import type { Client } from 'discord.js'

const log = (...args: unknown[]) => console.log('[fourbot]', ...args)

async function main() {
  // 1. Validasi config
  const errors = validateConfig()
  if (errors.length > 0) {
    log('config tidak valid:')
    for (const err of errors) log(`  - ${err}`)
    process.exit(1)
  }
  log(`config OK — profile: ${config.profile}, services: ${Projects.servicesFor(config.profile).length}`)

  // 2. Migrasi DB
  migrate()
  log('database siap')

  // 3. Login bot Discord
  let client: Client
  try {
    client = await startBot()
    log(`bot login sebagai ${client.user?.tag ?? '(unknown)'}`)
  } catch (err) {
    log('GAGAL login Discord — cek DISCORD_TOKEN:')
    log(err instanceof Error ? err.message : err)
    process.exit(1)
  }

  // 4. HTTP API
  startApi()
  log(`API listen di 127.0.0.1:${config.port}`)

  // 5. Health poller
  startPoller()
  log(`poller jalan tiap ${config.pollIntervalMs / 1000}s`)

  // 6. Ready
  log(`ready — profile: ${config.profile}`)

  // Graceful shutdown
  let shuttingDown = false
  const shutdown = async (signal: string) => {
    if (shuttingDown) return
    shuttingDown = true
    log(`shutting down (${signal})`)

    try {
      if (client.isReady() && config.adminChannelId) {
        const channel = await client.channels.fetch(config.adminChannelId)
        if (channel?.isTextBased() && 'send' in channel) {
          const { EmbedBuilder } = await import('discord.js')
          const embed = new EmbedBuilder()
            .setColor(0xed4245)
            .setTitle('🔴 FourBot offline')
            .setDescription(`Bot dimatikan (\`${signal}\`).`)
            .setTimestamp()
          // Jangan tunggu lama — Discord bisa lambat saat proses mati
          await Promise.race([
            channel.send({ embeds: [embed] }),
            new Promise((resolve) => setTimeout(resolve, 3000)),
          ])
        }
      }
    } catch {
      // Jangan biarkan error shutdown menggagalkan exit
    }

    try {
      client.destroy()
    } catch {
      // ignore
    }
    process.exit(0)
  }

  process.on('SIGTERM', () => void shutdown('SIGTERM'))
  process.on('SIGINT', () => void shutdown('SIGINT'))
}

main().catch((err) => {
  log('fatal error:', err)
  process.exit(1)
})
