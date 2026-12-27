import fs from 'node:fs'
import path from 'node:path'

/**
 * Loads .env manually if variables are not yet present in process.env.
 */
export function loadEnvFile() {
  const envPath = path.join(process.cwd(), '.env')
  if (!fs.existsSync(envPath)) return
  for (const raw of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const eq = line.indexOf('=')
    if (eq === -1) continue
    const key = line.slice(0, eq).trim()
    let val = line.slice(eq + 1).trim()
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1)
    }
    if (!process.env[key]) process.env[key] = val
  }
}

/**
 * Dynamically discovers ALL unique Gemini API keys from process.env:
 * GEMINI_API_KEY, GEMINI_API_KEY_2, ..., GEMINI_API_KEY_N, and GEMINI_API_KEYS.
 */
export function getAllGeminiKeys() {
  const entries = []
  if (process.env.GEMINI_API_KEY) {
    entries.push([0, process.env.GEMINI_API_KEY])
  }
  const numbered = []
  for (const [k, v] of Object.entries(process.env)) {
    const m = k.match(/^GEMINI_API_KEY_(\d+)$/)
    if (m && v) numbered.push([Number(m[1]), v])
  }
  numbered.sort((a, b) => a[0] - b[0])
  entries.push(...numbered)

  if (process.env.GEMINI_API_KEYS) {
    for (const part of process.env.GEMINI_API_KEYS.split(',')) {
      entries.push([999, part])
    }
  }

  const seen = new Set()
  const out = []
  for (const [, raw] of entries) {
    const trimmed = String(raw || '').trim()
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed)
      out.push(trimmed)
    }
  }
  return out
}

export function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

export function extractJson(raw) {
  const cleaned = String(raw || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()

  try {
    return JSON.parse(cleaned)
  } catch {
    const first = cleaned.indexOf('{')
    const last = cleaned.lastIndexOf('}')
    if (first !== -1 && last > first) {
      const slice = cleaned.slice(first, last + 1)
      try {
        return JSON.parse(slice)
      } catch {
        const repaired = slice.replace(/\\(?!["\\/bfnrtu])/g, '\\\\')
        return JSON.parse(repaired)
      }
    }
    throw new Error('Unparseable JSON from model')
  }
}

/**
 * Thread-safe round-robin Gemini key pool with per-key 5-second cooldown on 429/errors.
 */
export class GeminiKeyPool {
  constructor(keys, { model, cooldownMs = 5000, timeoutMs = 90000 } = {}) {
    if (!keys || keys.length === 0) {
      throw new Error('No Gemini API keys configured.')
    }
    this.keys = keys
    this.model = model
    this.cooldownMs = cooldownMs
    this.timeoutMs = timeoutMs
    this.cursor = 0
    this.cooldownUntil = new Array(keys.length).fill(0)
    this.retries = 0
    this.rateLimits = 0
    this.totalCalls = 0
    this.lastKeyNum = 1
  }

  async acquireKey() {
    while (true) {
      const now = Date.now()
      for (let i = 0; i < this.keys.length; i++) {
        const idx = (this.cursor + i) % this.keys.length
        if (this.cooldownUntil[idx] <= now) {
          this.cursor = (idx + 1) % this.keys.length
          return { idx, key: this.keys[idx] }
        }
      }
      // All keys cooling down: wait until the earliest one recovers
      const earliest = Math.min(...this.cooldownUntil)
      const waitMs = Math.max(250, earliest - now)
      await sleep(waitMs)
    }
  }

  markCooldown(idx, ms = this.cooldownMs) {
    this.cooldownUntil[idx] = Math.max(this.cooldownUntil[idx], Date.now() + ms)
  }

  async callJson({ systemPrompt, userPrompt, temperature = 0.15, maxAttempts }) {
    const attemptsLimit = maxAttempts ?? Math.max(this.keys.length * 2, 8)
    let lastError = 'Unknown error'

    for (let attempt = 0; attempt < attemptsLimit; attempt++) {
      const { idx, key } = await this.acquireKey()
      this.totalCalls++
      this.lastKeyNum = idx + 1
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${this.model}:generateContent?key=${key}`

      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), this.timeoutMs)

      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
            generationConfig: {
              temperature,
              responseMimeType: 'application/json',
            },
          }),
        })
        clearTimeout(timer)

        if (!res.ok) {
          const errBody = await res.text().catch(() => '')
          lastError = `HTTP ${res.status} (key#${idx + 1}): ${errBody.slice(0, 180)}`
          this.retries++
          if (res.status === 429) {
            this.rateLimits++
            this.markCooldown(idx, this.cooldownMs)
            continue
          }
          if (res.status >= 500 || res.status === 408) {
            this.markCooldown(idx, this.cooldownMs)
            continue
          }
          // Non-retryable 4xx (e.g., bad model ID or invalid key)
          if (res.status === 400 || res.status === 403) {
            this.markCooldown(idx, 30000)
            continue
          }
          throw new Error(lastError)
        }

        const data = await res.json()
        const text =
          data?.candidates?.[0]?.content?.parts?.find(p => p.text)?.text ||
          data?.candidates?.[0]?.content?.parts?.[0]?.text ||
          ''
        if (!text) {
          this.retries++
          this.markCooldown(idx, this.cooldownMs)
          lastError = `Empty response (key#${idx + 1})`
          continue
        }

        const parsed = extractJson(text)
        return { parsed, keyNum: idx + 1 }
      } catch (err) {
        clearTimeout(timer)
        this.retries++
        this.markCooldown(idx, this.cooldownMs)
        lastError = `${err?.name === 'AbortError' ? 'Timeout' : err?.message || err} (key#${idx + 1})`
      }
    }

    throw new Error(`All Gemini attempts failed after ${attemptsLimit} tries: ${lastError}`)
  }
}

export function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '--'
  const s = Math.round(seconds)
  const m = Math.floor(s / 60)
  const rem = s % 60
  return m > 0 ? `${m}m ${rem}s` : `${rem}s`
}

export function renderProgressBar({ done, total, startTime, extra = '' }) {
  const pct = total > 0 ? Math.min(1, done / total) : 1
  const width = 20
  const filled = Math.round(pct * width)
  const bar = '█'.repeat(filled) + '░'.repeat(width - filled)
  const elapsedSec = (Date.now() - startTime) / 1000
  const rate = elapsedSec > 0 ? done / elapsedSec : 0
  const etaSec = rate > 0 ? (total - done) / rate : NaN
  return `[${bar}] ${(pct * 100).toFixed(1)}% | ${done}/${total} | ETA: ${formatDuration(etaSec)}${extra ? ` | ${extra}` : ''}`
}

export function loadCheckpoint(filePath, fallback) {
  try {
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, 'utf8'))
    }
  } catch {
    // Corrupted checkpoint fallback
  }
  return fallback
}

export function saveCheckpoint(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const tmp = `${filePath}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8')
  fs.renameSync(tmp, filePath)
}

export async function runWithConcurrency(items, concurrency, workerFn) {
  let nextIdx = 0
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const idx = nextIdx++
      if (idx >= items.length) break
      await workerFn(items[idx], idx)
    }
  })
  await Promise.all(workers)
}
