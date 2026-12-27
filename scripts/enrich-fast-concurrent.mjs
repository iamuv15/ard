import path from 'node:path'
import { createRequire } from 'node:module'
import {
  GeminiKeyPool,
  getAllGeminiKeys,
  loadEnvFile,
  renderProgressBar,
  runWithConcurrency,
} from './pyq-lib.mjs'

loadEnvFile()
const require = createRequire(import.meta.url)
const pg = require('pg')

const MODEL = 'gemini-3.5-flash-lite'
const BATCH_SIZE = 20
const CONCURRENCY = 4

async function main() {
  const keys = getAllGeminiKeys()
  const keyPool = new GeminiKeyPool(keys, { model: MODEL, cooldownMs: 5000, timeoutMs: 90000 })
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })

  // Load all remaining unenriched non-hidden questions
  const qRes = await pool.query(`
    SELECT
      q.id,
      q."questionText",
      q."optionA",
      q."optionB",
      q."optionC",
      q."optionD",
      q."optionE",
      q."correctAnswer",
      q.explanation
    FROM "Question" q
    WHERE q."isEnriched" = false AND q."isHidden" = false
    ORDER BY q."quizId" ASC, q.id ASC
  `)

  const questions = qRes.rows
  console.log(`=== Fast Concurrent Explanation Enrichment ===`)
  console.log(`Model: ${MODEL} | Keys: ${keys.length} | Batch: ${BATCH_SIZE} | Concurrency: ${CONCURRENCY}`)
  console.log(`Pending unenriched questions: ${questions.length}`)

  if (questions.length === 0) {
    console.log('All questions already enriched!')
    await pool.end()
    return
  }

  const batches = []
  for (let i = 0; i < questions.length; i += BATCH_SIZE) {
    batches.push(questions.slice(i, i + BATCH_SIZE))
  }

  const startTime = Date.now()
  let completed = 0
  let updatedTotal = 0
  let skippedTotal = 0

  await runWithConcurrency(batches, CONCURRENCY, async (batch, batchIdx) => {
    const batchItems = batch
      .map(
        (q, idx) => `
[QUESTION_${idx + 1}]
ID: ${q.id}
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

    const prompt = `You are an expert exam content editor and educational formatter.
Your task is to REFORMAT and VISUALLY ENHANCE the existing explanations for these multiple-choice questions without losing any information.

STRICT GUIDELINES:
1. ZERO LOSS OF INFORMATION: Do NOT summarize, trim, cut, or shorten the explanation. Retain 100% of the facts, definitions, scientific data, numerical values, chemical formulas, and reasoning present in the current raw explanation.
2. CLEAN SCRAPING ARTIFACTS: Remove [cite: xx] tags, citation brackets, broken characters, and redundant prefixes like "Ans: C" or "Correct option is...".
3. MARKDOWN TABLES: Whenever comparative details, classifications, crop stages, nutrient deficiencies, or multi-attribute facts are present, structure them into a clean GitHub Flavored Markdown table (| Feature | Details |).
4. VISUAL STRUCTURE & HIERARCHY:
   - Clean paragraphs separated by double line breaks (\\n\\n).
   - Use sub-headers where appropriate (e.g. ### Core Concept, ### Key Takeaway).
   - Use bullet points (- ) or numbered lists (1. ) for steps, conditions, or characteristics.
   - Use **bold** for key concepts, essential numbers, and the correct option.
   - Use *italics* for botanical / scientific names (e.g. *Oryza sativa*) and Latin terminology.
   - Use a blockquote (> 💡 **Exam Pointer:** ...) for high-yield tips if applicable.

Output strictly valid JSON matching this schema:
{
  "results": [
    {
      "id": number,
      "formattedExplanation": "Structured markdown explanation"
    }
  ]
}

QUESTIONS TO FORMAT:
${batchItems}`

    try {
      const { parsed, keyNum } = await keyPool.callJson({
        systemPrompt: 'You are an expert exam content editor formatting rich markdown explanations.',
        userPrompt: prompt,
        temperature: 0.15,
      })

      const results = Array.isArray(parsed?.results) ? parsed.results : []
      const validIds = new Set(batch.map(q => q.id))
      const savedIds = new Set()

      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        for (const item of results) {
          const id = Number(item?.id)
          if (!validIds.has(id)) continue
          if (!item?.formattedExplanation || typeof item.formattedExplanation !== 'string') continue
          await client.query(
            `UPDATE "Question" SET explanation = $1, "isEnriched" = true WHERE id = $2`,
            [item.formattedExplanation.trim(), id]
          )
          savedIds.add(id)
          updatedTotal++
        }
        await client.query('COMMIT')
      } catch (dbErr) {
        await client.query('ROLLBACK')
        throw dbErr
      } finally {
        client.release()
      }

      skippedTotal += batch.length - savedIds.size
      completed += batch.length
      console.log(
        renderProgressBar({
          done: completed,
          total: questions.length,
          startTime,
          extra: `Saved:${updatedTotal} Skip:${skippedTotal} | Key#${keyNum} | Retries:${keyPool.retries}(429:${keyPool.rateLimits})`,
        })
      )
    } catch (err) {
      skippedTotal += batch.length
      completed += batch.length
      console.log(`[ERROR] Batch ${batchIdx + 1}/${batches.length}: ${err.message}`)
    }
  })

  const remRes = await pool.query(`SELECT COUNT(*)::int AS remaining FROM "Question" WHERE "isEnriched" = false AND "isHidden" = false`)
  await pool.end()

  console.log(`\n=== ENRICHMENT DONE ===`)
  console.log(`Updated: ${updatedTotal} | Skipped: ${skippedTotal} | Remaining unenriched: ${remRes.rows[0].remaining}`)
}

main().catch(err => {
  console.error('Fatal error:', err)
  process.exit(1)
})
