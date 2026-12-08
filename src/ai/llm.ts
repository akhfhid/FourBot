import { Elysia } from 'elysia'

/**
 * Klien LLM via provider "kenari" (OpenAI-compatible).
 * Model: solar-mini-4-5:free — reasoning none, tool call didukung bila provider mengizinkan.
 */

const BASE_URL = process.env.KENARI_BASE_URL ?? 'https://api.kenari.ai/v1'
const MODEL = process.env.KENARI_MODEL ?? 'solar-mini-4-5:free'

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

/** Satu panggilan chat completion; mengembalikan konten dan/atau tool calls. */
export async function chat(messages: ChatMessage[], tools?: ToolDef[]): Promise<LlmResult> {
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
      // reasoning none — provider style OpenRouter-style param (abaikan bila tidak didukung)
      reasoning_effort: 'none',
      temperature: 0.7,
      max_tokens: 1024,
    }),
    signal: AbortSignal.timeout(30_000),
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
