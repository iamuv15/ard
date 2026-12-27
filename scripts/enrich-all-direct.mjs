import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

// 1. Load .env manually
const envPath = path.join(process.cwd(), '.env')
if (fs.existsSync(envPath)) {
  for (const raw of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const eq = line.indexOf('=')
    if (eq === -1) continue
    const key = line.slice(0, eq).trim()
    let val = line.slice(eq + 1).trim()
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1)
    }
    if (!process.env[key]) process.env[key] = val
  }
}

// 2. CLI args
const args = process.argv.slice(2)
function getArg(flag, fallback) {
  const idx = args.indexOf(flag)
  if (idx === -1 || idx + 1 >= args.length) return fallback
  return args[idx + 1]
}
const BATCH_SIZE = Math.min(Math.max(parseInt(getArg('--batch-size', '25'), 10) || 25, 1), 30)
const DELAY_MS = Math.max(parseInt(getArg('--delay-ms', '1500'), 10) || 1500, 0)
const LIMIT_BATCHES = parseInt(getArg('--limit-batches', '0'), 10) || 0
const MODEL = getArg('--model', process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite')

// 3. Dynamically load ALL unique Gemini API keys (GEMINI_API_KEY, GEMINI_API_KEY_2..N)
function getAllGeminiKeys() {
  const candidates = []
  if (process.env.GEMINI_API_KEY) candidates.push(process.env.GEMINI_API_KEY)
  const numbered = Object.entries(process.env)
    .filter(([k, v]) => /^GEMINI_API_KEY_\d+$/.test(k) && v)
    .sort((a, b) => Number(a[0].split('_').pop()) - Number(b[0].split('_').pop()))
  for (const [, v] of numbered) candidates.push(v)
  if (process.env.GEMINI_API_KEYS) {
    for (const part of process.env.GEMINI_API_KEYS.split(',')) {
      candidates.push(part)
    }
  }
  const seen = new Set()
  const out = []
  for (const k of candidates) {
    const trimmed = k?.trim()
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed)
      out.push(trimmed)
    }
  }
  return out
}

const KEYS = getAllGeminiKeys()
if (KEYS.length === 0) {
  console.error('No Gemini API keys found in environment.')
  process.exit(1)
}
let rrCursor = 0

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms))
}

function extractJson(raw) {
  const cleaned = raw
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
        // Fix stray backslashes (e.g., LaTeX like \text, \rightarrow) that break JSON.parse
        const repaired = slice.replace(/\\(?!["\\/bfnrtu])/g, '\\\\')
        return JSON.parse(repaired)
      }
    }
    throw new Error('Unparseable JSON from model')
  }
}

async function callGeminiRoundRobin(prompt) {
  const maxAttempts = Math.max(KEYS.length * 4, 6)
  let lastError = 'Unknown error'

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const keyIdx = rrCursor % KEYS.length
    rrCursor = (rrCursor + 1) % KEYS.length
    const key = KEYS[keyIdx]
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${key}`

    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: 'You are an expert exam content editor and concept classifier.' }],
          },
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.15,
            responseMimeType: 'application/json',
          },
        }),
      })

      if (!res.ok) {
        const bodyText = await res.text().catch(() => '')
        lastError = `HTTP ${res.status} (key#${keyIdx + 1}): ${bodyText.slice(0, 200)}`
        if (res.status === 429) {
          const waitMs = Math.min(2000 * (attempt + 1), 15000)
          log(`  [429 key#${keyIdx + 1}] Rate-limited, rotating & waiting ${Math.round(waitMs / 1000)}s...`)
          await sleep(waitMs)
          continue
        }
        if (res.status >= 500) {
          await sleep(1500 * (attempt + 1))
          continue
        }
        throw new Error(lastError)
      }

      const json = await res.json()
      const text = json?.candidates?.[0]?.content?.parts?.[0]?.text || ''
      if (!text) {
        lastError = `Empty candidate text (key#${keyIdx + 1})`
        await sleep(1000)
        continue
      }

      return { parsed: extractJson(text), keyNum: keyIdx + 1 }
    } catch (err) {
      lastError = `${err.message || err} (key#${keyIdx + 1})`
      if (attempt < maxAttempts - 1) {
        await sleep(1500 * (attempt + 1))
      }
    }
  }

  throw new Error(`All Gemini attempts failed: ${lastError}`)
}

// 4. Logging
const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
const logFile = path.join(process.cwd(), 'scripts', `enrich-direct-${ts}.log`)
function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}`
  console.log(line)
  fs.appendFileSync(logFile, line + '\n', 'utf8')
}

// 5. Main
const { PrismaClient } = require('@prisma/client')
const { PrismaPg } = require('@prisma/adapter-pg')
const pg = require('pg')

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
const adapter = new PrismaPg(pool)
const prisma = new PrismaClient({ adapter })

function normalizeForMatch(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[`*_~]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

function hasCleanMatchTable(rawText) {
  if (!rawText) return false
  const text = String(rawText).replace(/\r\n/g, '\n')
  if (/\|.*\|[\r\n]+\|?\s*:?-{2,}:?\s*\|/.test(text)) return true
  const headerRe = /(List[\s-]*(?:I{1,3}|IV|1|2)|Column[\s-]*(?:A|B|I{1,3}|1|2)|Group[\s-]*(?:I{1,3}|1|2)|Set[\s-]*(?:I{1,3}|1|2))\s*[:\-–]\s*/gi
  const matches = text.match(headerRe)
  return Boolean(matches && matches.length >= 2)
}

function looksLikeTabularQuestion(rawText) {
  if (!rawText) return false
  const text = String(rawText).toLowerCase()
  return /(match\s+the\s+following|match\s+list|match\s+column|list[\s-]*(?:i|1)\b|list[\s-]*(?:ii|2)\b|column[\s-]*(?:a|i|1)\b|choose\s+the\s+correct\s+code|select\s+the\s+correct\s+code|correctly\s+matched)/.test(text)
}

function verifyAiQuestionLayout(rawText, candidate) {
  if (!candidate || typeof candidate !== 'object' || candidate.type !== 'match_table') return null
  if (!Array.isArray(candidate.headers) || candidate.headers.length !== 2) return null
  if (!Array.isArray(candidate.left) || !Array.isArray(candidate.right)) return null
  if (candidate.left.length < 2 || candidate.right.length < 2) return null
  const normSource = normalizeForMatch(rawText)
  for (const item of [...candidate.left, ...candidate.right]) {
    if (!item || typeof item.key !== 'string' || typeof item.text !== 'string') return null
    const normItem = normalizeForMatch(item.text)
    if (!normItem || !normSource.includes(normItem)) return null
  }
  return {
    type: 'match_table',
    intro: typeof candidate.intro === 'string' ? candidate.intro.trim() : '',
    footer: typeof candidate.footer === 'string' && candidate.footer.trim() ? candidate.footer.trim() : undefined,
    headers: [String(candidate.headers[0] || 'List I').trim(), String(candidate.headers[1] || 'List II').trim()],
    left: candidate.left.map(i => ({ key: i.key.trim(), text: i.text.trim() })),
    right: candidate.right.map(i => ({ key: i.key.trim(), text: i.text.trim() })),
  }
}

async function main() {
  log(`=== Direct Quiz Enrichment Started ===`)
  log(`Model: ${MODEL} | Keys: ${KEYS.length} (round-robin) | BatchSize: ${BATCH_SIZE} | DelayMs: ${DELAY_MS} | LimitBatches: ${LIMIT_BATCHES || 'ALL'}`)
  log(`Log file: ${logFile}`)

  const quizzes = await prisma.quiz.findMany({
    where: {
      questions: {
        some: { isEnriched: false, isHidden: false },
      },
    },
    orderBy: [{ chapterId: 'asc' }, { order: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      name: true,
      chapterId: true,
      chapter: {
        select: {
          id: true,
          name: true,
          concepts: {
            select: { id: true, term: true, slug: true, category: true, subCategory: true },
            orderBy: { term: 'asc' },
          },
        },
      },
    },
  })

  const totalPendingStart = await prisma.question.count({
    where: { isEnriched: false, isHidden: false },
  })
  log(`Found ${quizzes.length} quizzes with ${totalPendingStart} unenriched (non-hidden) questions.`)

  let totalBatches = 0
  let totalEnriched = 0
  let totalSkippedIds = 0
  const failedQuestionIds = new Set()

  for (const quiz of quizzes) {
    const chapterConcepts = quiz.chapter?.concepts || []
    let taxonomyPromptSection = ''
    if (chapterConcepts.length > 0) {
      const grouped = {}
      for (const c of chapterConcepts) {
        const branch = c.subCategory ? `${c.category} - ${c.subCategory}` : (c.category || 'General')
        if (!grouped[branch]) grouped[branch] = []
        grouped[branch].push(`${c.term} [slug: "${c.slug}"]`)
      }
      taxonomyPromptSection =
        `\nCHAPTER CONCEPT TAXONOMY (Available to tag):\n` +
        Object.entries(grouped)
          .map(([branch, list]) => `• ${branch}:\n  ${list.join(', ')}`)
          .join('\n') +
        `\n
CONCEPT ATTRIBUTION RULES:
- Identify 1 to 3 concept slugs from the CHAPTER CONCEPT TAXONOMY above that are DIRECTLY TESTED by each question (the core educational concept tested by the question stem and the correct answer).
- CRITICAL NEGATIVE CONSTRAINT: Do NOT tag a concept merely because a generic English word (e.g., "full", "hand", "milk", "free", "system", "stage") appears in the stem or explanation text.
- If no concept in the taxonomy directly tests a question, return an empty array: "testedConceptSlugs": [].
`
    }

    const slugMap = new Map()
    for (const c of chapterConcepts) {
      slugMap.set(c.slug.toLowerCase().trim(), c.id)
      slugMap.set(c.term.toLowerCase().trim(), c.id)
    }

    log(`---> Quiz #${quiz.id}: ${quiz.chapter?.name} | ${quiz.name}`)

    while (true) {
      if (LIMIT_BATCHES > 0 && totalBatches >= LIMIT_BATCHES) {
        log(`Reached --limit-batches=${LIMIT_BATCHES}. Stopping cleanly.`)
        return
      }

      const targetQuestions = await prisma.question.findMany({
        where: {
          quizId: quiz.id,
          isEnriched: false,
          isHidden: false,
          ...(failedQuestionIds.size > 0 ? { id: { notIn: Array.from(failedQuestionIds) } } : {}),
        },
        orderBy: { id: 'asc' },
        take: BATCH_SIZE,
        select: {
          id: true,
          questionText: true,
          optionA: true,
          optionB: true,
          optionC: true,
          optionD: true,
          optionE: true,
          correctAnswer: true,
          explanation: true,
        },
      })

      if (targetQuestions.length === 0) {
        log(`<--- Quiz #${quiz.id} complete.`)
        break
      }

      const tableExtractionIds = new Set(
        targetQuestions
          .filter(q => !hasCleanMatchTable(q.questionText) && looksLikeTabularQuestion(q.questionText))
          .map(q => q.id)
      )
      const hasTableCandidates = tableExtractionIds.size > 0

      const batchItems = targetQuestions
        .map(
          (q, idx) => `
[QUESTION_${idx + 1}]
ID: ${q.id}${tableExtractionIds.has(q.id) ? '\nNEEDS_TABLE_EXTRACTION: true' : ''}
Question: ${q.questionText}
Options:
A: ${q.optionA}
B: ${q.optionB}
C: ${q.optionC}
D: ${q.optionD}
${q.optionE ? `E: ${q.optionE}` : ''}
Correct Answer: ${q.correctAnswer}
Current Raw Explanation: ${q.explanation || 'None provided'}
`
        )
        .join('\n')

      const tablePromptSection = hasTableCandidates
        ? `\nTABULAR QUESTION EXTRACTION (ONLY for questions marked NEEDS_TABLE_EXTRACTION: true):\n- If the question is a "Match the following" / two-list table, extract it VERBATIM into "questionLayout":\n  { "type": "match_table", "intro": "...", "footer": "...optional...", "headers": ["List I", "List II"], "left": [{ "key": "A", "text": "..." }], "right": [{ "key": "1", "text": "..." }] }\n- Do NOT paraphrase, rewrite, or alter any item text — copy verbatim from the Question.\n- Otherwise return "questionLayout": null.\n`
        : ''

      const prompt = `You are an expert exam content editor and educational formatter.
Your task is to REFORMAT and VISUALLY ENHANCE the existing explanations for these multiple-choice questions without losing any information, AND attribute directly tested concepts from the chapter taxonomy.

STRICT EXPLANATION GUIDELINES:
1. ZERO LOSS OF INFORMATION: Do NOT summarize, trim, cut, or shorten the explanation. Retain 100% of the facts, definitions, scientific data, numerical values, chemical formulas, and reasoning present in the current raw explanation.
2. CLEAN SCRAPING ARTIFACTS: Remove all [cite: xx] tags, citation brackets, broken characters, and redundant prefixes like "Ans: C" or "Correct option is...".
3. MARKDOWN TABLES:
   - Whenever comparative details, classifications, crop stages, nutrient deficiencies, pH levels, or multi-attribute facts are present, structure them into a clean GitHub Flavored Markdown (GFM) table (| Feature | Details |).
4. VISUAL STRUCTURE & HIERARCHY:
   - Organize logically into clean paragraphs separated by double line breaks (\\n\\n).
   - Use sub-headers where appropriate (e.g. ### Core Concept, ### Key Takeaway).
   - Use bullet points (- ) or numbered lists (1. ) for steps, conditions, or characteristics.
   - Use **bold** for key concepts, essential numbers, and the correct option.
   - Use *italics* for botanical / scientific names (e.g. *Oryza sativa*) and Latin terminology.
   - Use a blockquote (> 💡 **Exam Pointer:** ...) for high-yield tips or takeaways if applicable.
${taxonomyPromptSection}${tablePromptSection}
Output strictly valid JSON matching this schema:
{
  "results": [
    {
      "id": number,
      "formattedExplanation": "Structured markdown explanation with tables, bold, bullets, and line breaks",
      "testedConceptSlugs": ["slug-1", "slug-2"]${hasTableCandidates ? ',\n      "questionLayout": null' : ''}
    }
  ]
}

QUESTIONS TO FORMAT:
${batchItems}`

      totalBatches++
      try {
        const { parsed, keyNum } = await callGeminiRoundRobin(prompt)
        const results = Array.isArray(parsed?.results) ? parsed.results : []
        const returnedIds = new Set()
        let updatedInBatch = 0

        for (const item of results) {
          const id = Number(item?.id)
          if (!id || !item?.formattedExplanation || typeof item.formattedExplanation !== 'string') continue
          if (!targetQuestions.some(tq => tq.id === id)) continue

          const matchedConceptIds = []
          if (chapterConcepts.length > 0 && Array.isArray(item.testedConceptSlugs)) {
            for (const s of item.testedConceptSlugs) {
              const cid = slugMap.get(String(s).toLowerCase().trim())
              if (cid && !matchedConceptIds.includes(cid)) matchedConceptIds.push(cid)
            }
          }

          const sourceQ = targetQuestions.find(tq => tq.id === id)
          const verifiedLayout =
            sourceQ && tableExtractionIds.has(sourceQ.id)
              ? verifyAiQuestionLayout(sourceQ.questionText, item.questionLayout)
              : null

          await prisma.question.update({
            where: { id },
            data: {
              explanation: item.formattedExplanation.trim(),
              isEnriched: true,
              ...(verifiedLayout ? { questionLayout: verifiedLayout } : {}),
              ...(chapterConcepts.length > 0
                ? { concepts: { set: matchedConceptIds.map(cid => ({ id: cid })) } }
                : {}),
            },
          })

          returnedIds.add(id)
          updatedInBatch++
          totalEnriched++
        }

        for (const tq of targetQuestions) {
          if (!returnedIds.has(tq.id)) {
            failedQuestionIds.add(tq.id)
            totalSkippedIds++
            log(`  [SKIP] Quiz #${quiz.id} Q#${tq.id} omitted by model`)
          }
        }

        const pct = totalPendingStart > 0 ? ((totalEnriched / totalPendingStart) * 100).toFixed(1) : '100.0'
        log(`  [OK key#${keyNum}] Batch #${totalBatches}: +${updatedInBatch}/${targetQuestions.length} | Total: ${totalEnriched}/${totalPendingStart} (${pct}%)`)
      } catch (err) {
        log(`  [ERROR] Quiz #${quiz.id} batch #${totalBatches} failed: ${err.message}`)
        for (const tq of targetQuestions) {
          failedQuestionIds.add(tq.id)
          totalSkippedIds++
        }
      }

      if (DELAY_MS > 0) await sleep(DELAY_MS)
    }
  }

  const remainingEnd = await prisma.question.count({
    where: { isEnriched: false, isHidden: false },
  })
  log(`=== DONE === Enriched this run: ${totalEnriched} | Skipped/failed IDs: ${totalSkippedIds} | Remaining unenriched: ${remainingEnd}`)
}

main()
  .catch(err => {
    console.error('Fatal error:', err)
    process.exitCode = 1
  })
  .finally(async () => {
    await prisma.$disconnect()
    await pool.end()
  })
