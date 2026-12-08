import { Elysia } from 'elysia'

/**
 * Klien LLM via provider "kenari" (OpenAI-compatible).
 * Model: solar-mini-4-5:free — reasoning none, tool call didukung bila provider mengizinkan.
 */

const BASE_URL = process.env.KENARI_BASE_URL ?? 'https://kenari.id/v1'
const MODEL = process.env.KENARI_MODEL ?? 'glm-5-3-flash'

export interface ToolDef {
  type: 'function'
  function: {
    name: string
    description: string
    parameters: Record<string, unknown>
  }
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string | null
  tool_calls?: { id: string; type: 'function'; function: { name: string; args: string } }[]
  tool_call_id?: string
}

export interface LlmResult {
  content: string
  toolCalls: { name: string; args: unknown; id: string }[]
  raw?: unknown
}

/** Satu panggilan chat completion; mengembalikan konten dan/atau tool calls. Retry 1x saat timeout. */
export async function chat(messages: ChatMessage[], tools?: ToolDef[]): Promise<LlmResult> {
  try {
    return await chatOnce(messages, tools)
  } catch (err) {
    // Timeout provider (generate kode/plugin bisa lama) — coba sekali lagi.
    if (err instanceof Error && err.name === 'TimeoutError') {
      console.warn('[llm] timeout, retry 1x...')
      return await chatOnce(messages, tools)
    }
    throw err
  }
}

async function chatOnce(messages: ChatMessage[], tools?: ToolDef[]): Promise<LlmResult> {
  const apiKey = process.env.KENARI_API_KEY
  if (!apiKey) throw new Error('KENARI_API_KEY belum diisi')

  const res = await fetch(`${BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${apiKey}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model: MODEL,
      messages,
      ...(tools && tools.length > 0 ? { tools, tool_choice: 'auto' } : {}),
      // reasoning level — bisa diatur via KENARI_REASONING (none | low | medium | high)
      reasoning_effort: process.env.KENARI_REASONING ?? 'low',
      temperature: 0.7,
      max_tokens: 2048,
    }),
    // 120s: generate kode plugin butuh waktu; timeout di sini, bukan di handler
    signal: AbortSignal.timeout(120_000),
  })

  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`LLM ${res.status}: ${text.slice(0, 300)}`)
  }

  const json = (await res.json()) as {
    choices?: {
      message?: {
        content?: string | null
        tool_calls?: { id: string; type: 'function'; function: { name: string; arguments: string } }[]
      }
    }[]
  }

  const msg = json.choices?.[0]?.message
  return {
    content: msg?.content ?? '',
    toolCalls: (msg?.tool_calls ?? []).map((tc) => ({
      id: tc.id,
      name: tc.function.name,
      args: safeJson(tc.function.arguments),
    })),
    raw: json,
  }
}

function safeJson(s: string | undefined): unknown {
  if (!s) return {}
  try {
    return JSON.parse(s)
  } catch {
    return { _raw: s }
  }
}

export const llm = new Elysia({ name: 'llm.client' }).get('/llm/ping', () => ({ model: MODEL, base: BASE_URL }))
