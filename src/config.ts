import { Projects } from './lib/projects'

/** Config dari environment, divalidasi saat start. */
export const config = {
  discordToken: process.env.DISCORD_TOKEN ?? '',
  guildId: process.env.DISCORD_GUILD_ID ?? '',
  notifyKey: process.env.NOTIFY_KEY ?? 'dev-notify-key',
  adminChannelId: process.env.CH_ADMIN ?? '',
  logChannelId: process.env.CH_LOG ?? '',
  port: Number(process.env.PORT ?? 3011),
  dbPath: process.env.DB_PATH ?? 'data/fourbot.sqlite',

  /** User ID Discord pemilik bot (kontrol penuh: kelola fitur, dsb). */
  ownerId: process.env.OWNER_ID ?? '',

  /** 'all' atau key satu project (fourflix | fournime | fourcomic | fourhua). */
  profile: process.env.FOURBOT_PROFILE ?? 'all',

  /** Interval health poller (ms). */
  pollIntervalMs: 60_000,
  /** Timeout tiap health check (ms). */
  healthTimeoutMs: 3_000,
  /** Latency di atas ini dianggap "slow". */
  slowThresholdMs: 3_000,
}

/** Validasi config saat start; kembalikan daftar error (kosong = OK). */
export function validateConfig(): string[] {
  const errors: string[] = []
  if (!config.discordToken) errors.push('DISCORD_TOKEN belum diisi')
  if (!config.guildId) errors.push('DISCORD_GUILD_ID belum diisi')
  if (!config.adminChannelId) errors.push('CH_ADMIN belum diisi')
  if (!config.logChannelId) errors.push('CH_LOG belum diisi')
  if (!Projects.isProfile(config.profile)) errors.push(`FOURBOT_PROFILE tidak valid: ${config.profile}`)
  if (!config.ownerId) errors.push('OWNER_ID belum diisi (user ID Discord pemilik bot)')
  return errors
}
