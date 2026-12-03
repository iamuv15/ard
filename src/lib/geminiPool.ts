let globalRoundRobinCursor = 0

/**
 * Discovers all configured Gemini API keys dynamically:
 * GEMINI_API_KEY, GEMINI_API_KEY_2..10, and optional comma-separated GEMINI_API_KEYS.
 */
export function getAllGeminiKeys(): string[] {
  const candidates: Array<string | undefined> = [
    process.env.GEMINI_API_KEY,
    process.env.GEMINI_API_KEY_2,
    process.env.GEMINI_API_KEY_3,
    process.env.GEMINI_API_KEY_4,
    process.env.GEMINI_API_KEY_5,
    process.env.GEMINI_API_KEY_6,
    process.env.GEMINI_API_KEY_7,
    process.env.GEMINI_API_KEY_8,
  ]

  if (process.env.GEMINI_API_KEYS) {
    for (const part of process.env.GEMINI_API_KEYS.split(',')) {
      candidates.push(part)
    }
  }

  const seen = new Set<string>()
  const result: string[] = []
  for (const k of candidates) {
    const trimmed = k?.trim()
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed)
      result.push(trimmed)
    }
  }
  return result
}

function nextKeyIndex(keyCount: number): number {
  const idx = globalRoundRobinCursor % keyCount
  globalRoundRobinCursor = (globalRoundRobinCursor + 1) % keyCount
  return idx
}

export function extractJsonFromText(raw: string): Record<string, unknown> {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()
  try {
    return JSON.parse(cleaned)
  } catch {
    const firstBrace = cleaned.indexOf('{')
    const lastBrace = cleaned.lastIndexOf('}')
    if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1))
    }
    throw new Error('Model did not return parseable JSON')
  }
}

function sleep(ms: number) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

export type GeminiPart =
  | { text: string }
  | { inlineData: { mimeType: string; data: string } }

/**
 * Calls Gemini with automatic round-robin key rotation and backoff on 429/5xx.
 */
export async function callGeminiJson<T = Record<string, unknown>>(options: {
  parts: GeminiPart[]
  temperature?: number
  useSearchGrounding?: boolean
  model?: string
}): Promise<{ data: T; webGrounded: boolean }> {
  const keys = getAllGeminiKeys()
  if (keys.length === 0) {
    throw new Error('Missing Gemini API keys in environment.')
  }

  const model = options.model || process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite'
  const temperature = options.temperature ?? 0.2
  const maxAttempts = Math.min(Math.max(keys.length * 2, 4), 8)

  let startOffset = nextKeyIndex(keys.length)
  let lastError = 'Gemini request failed'

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const key = keys[(startOffset + attempt) % keys.length]
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`
    const trySearch = Boolean(options.useSearchGrounding && attempt === 0)

    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: options.parts }],
          ...(trySearch
            ? { tools: [{ google_search: {} }] }
            : {
                generationConfig: {
                  temperature,
                  responseMimeType: 'application/json',
                },
              }),
        }),
      })

      if (!res.ok) {
        const bodyText = await res.text()
        lastError = `Gemini API ${res.status}: ${bodyText.slice(0, 180)}`
        if (res.status === 429 || res.status >= 500) {
          const jitter = Math.floor(Math.random() * 350)
          await sleep(600 * (attempt + 1) + jitter)
        }
        continue
      }

      const json = await res.json()
      const responseParts = json?.candidates?.[0]?.content?.parts || []
      const combinedText = responseParts
        .map((p: { text?: string }) => p.text || '')
        .join('\n')

      if (!combinedText.trim()) {
        lastError = 'Empty response from Gemini'
        continue
      }

      const parsed = extractJsonFromText(combinedText) as T
      return { data: parsed, webGrounded: trySearch }
    } catch (err: unknown) {
      lastError = err instanceof Error ? err.message : 'Network/parse error'
      await sleep(400 * (attempt + 1))
    }
  }

  throw new Error(lastError)
}

/**
 * Bounded concurrent worker pool to process multiple AI chunks in parallel
 * across the round-robin API key pool without exceeding rate limits.
 */
export async function runConcurrentPool<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return []
  const results: R[] = new Array(items.length)
  let nextIndex = 0

  const workerCount = Math.max(1, Math.min(concurrency, items.length))
  const runners = Array.from({ length: workerCount }, async () => {
    while (true) {
      const current = nextIndex++
      if (current >= items.length) break
      results[current] = await worker(items[current], current)
    }
  })

  await Promise.all(runners)
  return results
}
