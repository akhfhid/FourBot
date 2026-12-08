import type { Client, Message } from 'discord.js'
import { aiReply } from '../../ai/tools'
import type { ChatMessage } from '../../ai/llm'
import { listFeatures } from '../../lib/db'

/** Fitur ai-chat dimatikan lewat registry? Kalo iya, diam. */
function aiChatEnabled(): boolean {
  const f = listFeatures().find((x) => x.key === 'ai-chat')
  return !f || f.status === 'on'
}

/** Ambil konteks percakapan channel (beberapa pesan terakhir). */
async function buildContext(message: Message, limit = 14): Promise<ChatMessage[]> {
  const msgs = await message.channel.messages.fetch({ limit, before: message.id }).catch(() => null)
  if (!msgs) return []
  return msgs
    .reverse() // urut waktu
    .filter((m) => !m.author.bot || m.author.id === message.client.user.id) // buang bot lain
    .map((m) => ({
      role: m.author.id === message.client.user.id ? ('assistant' as const) : ('user' as const),
      content: `${m.author.username}: ${m.content}`.slice(0, 500),
    }))
}

/** Deteksi semua bentuk panggilan ke bot: mention asli, reply, atau teks mentah @<id>. */
function isAddressedToBot(message: Message, client: Client): boolean {
  // 1) mention asli (render biru)
  if (message.mentions.users.has(client.user!.id)) return true

  // 2) teks mentah: "@1579749051568750594" atau "<@1579749051568750594>" (gagal resolve di mobile/client)
  if (new RegExp(`@!?${client.user!.id}`).test(message.content)) return true

  // 3) sebut nama bot langsung ("fourbot", "@fourbot", "FourBot gimana statusnya")
  if (/(^|\W)fourbot(\W|$)/i.test(message.content)) return true

  return false
}

async function isReplyToBot(message: Message, client: Client): Promise<boolean> {
  if (!message.reference?.messageId) return false
  try {
    const replied = await message.fetchReference()
    return replied.author.id === client.user!.id
  } catch {
    return false
  }
}

/** Pisah teks >2000 char jadi beberapa pesan. */
function split(text: string): string[] {
  if (text.length <= 2000) return [text]
  const parts: string[] = []
  let rest = text
  while (rest.length > 0) {
    parts.push(rest.slice(0, 2000))
    rest = rest.slice(2000)
  }
  return parts
}

export function registerMessageHandlers(client: Client): void {
  client.on('messageCreate', async (message) => {
    try {
      if (message.author.bot) return
      if (!aiChatEnabled()) return
      if (!isAddressedToBot(message, client) && !(await isReplyToBot(message, client))) return

      const clean = message.content.replace(/<@!?\d+>/g, '').trim() || '(tag tanpa teks)'
      const context = await buildContext(message)

      await message.channel.sendTyping()
      const typingLoop = setInterval(() => void message.channel.sendTyping().catch(() => {}), 8000)

      let reply: string
      try {
        reply = await aiReply(clean, context, message.author.id, message.channelId, message.guildId)
      } catch (err) {
        console.error('[ai] error:', err)
        reply = '⚠️ AI lagi error. Coba lagi nanti ya.'
      } finally {
        clearInterval(typingLoop)
      }

      for (const part of split(reply)) {
        await message.reply({ content: part, allowedMentions: { repliedUser: false } })
      }
      console.log(`[ai] balas ${message.author.username} di #${(message.channel as { name?: string }).name ?? 'dm'}`)
    } catch (err) {
      console.error('[ai] handler error:', err)
    }
  })
}
