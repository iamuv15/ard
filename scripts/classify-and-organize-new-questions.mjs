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
const BATCH_SIZE = 25
const CONCURRENCY = 4

// Clean topic modules for the 4 newer chapters that didn't have topic modules yet
const NEW_CHAPTER_TOPICS = {
  18: [
    'Fisheries Fundamentals & Species Classification',
    'Aquaculture Systems & Practices',
    'Aquaculture Water Quality & Pond Management',
    'Fish Health, Feed & Aquatic Weed Management',
    'Fisheries Schemes, Institutes & Economics',
  ],
  19: [
    'Nitrogenous, Phosphatic & Potassic Fertilizers',
    'Biofertilizers & Organic Manures',
    'Secondary, Micronutrient & Water-Soluble Fertilizers',
    'Fertilizer Application, Efficiency & Regulations',
  ],
  20: [
    'Tillage & Seedbed Implements',
    'Sowing, Planting & Intercultural Machinery',
    'Harvesting, Threshing & Plant Protection Equipment',
    'Farm Power, Tractors & Machinery Economics',
  ],
  21: [
    'Ecosystems, Biodiversity & Conservation',
    'Climate Change, GHGs & International Conventions',
  ],
}

const LEVEL_MAP = {
  EASY: { num: 1, label: 'Easy' },
  MEDIUM: { num: 2, label: 'Medium' },
  HARD: { num: 3, label: 'Hard' },
}

async function main() {
  const keys = getAllGeminiKeys()
  const keyPool = new GeminiKeyPool(keys, { model: MODEL, cooldownMs: 5000, timeoutMs: 90000 })
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })

  // 1. Load all existing canonical (chapterId, topic, difficulty) Quiz rows
  const quizRes = await pool.query(`
    SELECT id, "chapterId", name, topic, difficulty, cohort, "order"
    FROM "Quiz"
    ORDER BY "chapterId", "order", id
  `)
  const quizzes = quizRes.rows

  // Build map: chapterId -> Set of canonical topics already having structured Quizzes
  const existingTopicsByChapter = new Map()
  const quizLookup = new Map() // key: `${chapterId}::${topic}::${difficulty}` -> quizRow
  const maxOrderByChapter = new Map()

  for (const z of quizzes) {
    maxOrderByChapter.set(z.chapterId, Math.max(maxOrderByChapter.get(z.chapterId) || 0, z.order || 0))
    if (z.topic && z.difficulty) {
      if (!existingTopicsByChapter.has(z.chapterId)) {
        existingTopicsByChapter.set(z.chapterId, new Set())
      }
      existingTopicsByChapter.get(z.chapterId).add(z.topic)
      quizLookup.set(`${z.chapterId}::${z.topic}::${z.difficulty}`, z)
    }
  }

  // 2. Load all non-hidden questions missing difficulty (the 1,252 new questions)
  const qRes = await pool.query(`
    SELECT
      q.id,
      q."quizId",
      q."questionText",
      q."optionA",
      q."optionB",
      q."optionC",
      q."optionD",
      q."correctAnswer",
      q.topic AS current_topic,
      z."chapterId",
      c.name AS chapter_name
    FROM "Question" q
    JOIN "Quiz" z ON z.id = q."quizId"
    JOIN "Chapter" c ON c.id = z."chapterId"
    WHERE q."isHidden" = false AND (q.difficulty IS NULL OR TRIM(q.difficulty) = '')
    ORDER BY z."chapterId", q.id
  `)
  const questions = qRes.rows
  console.log(`=== Classify & Organize New Questions ===`)
  console.log(`Model: ${MODEL} | Keys: ${keys.length} | Batch: ${BATCH_SIZE} | Concurrency: ${CONCURRENCY}`)
  console.log(`Total questions needing classification: ${questions.length}`)

  if (questions.length === 0) {
    console.log('Nothing to classify!')
    await pool.end()
    return
  }

  // Group questions by chapter so each AI batch only sees its chapter's exact topic list
  const byChapter = new Map()
  for (const q of questions) {
    if (!byChapter.has(q.chapterId)) byChapter.set(q.chapterId, [])
    byChapter.get(q.chapterId).push(q)
  }

  const allBatches = []
  for (const [chapterId, chQs] of byChapter) {
    const chName = chQs[0].chapter_name
    const isMixedBank = chapterId === 22
    const allowedTopics = NEW_CHAPTER_TOPICS[chapterId]
      ? NEW_CHAPTER_TOPICS[chapterId]
      : Array.from(existingTopicsByChapter.get(chapterId) || [])

    for (let i = 0; i < chQs.length; i += BATCH_SIZE) {
      allBatches.push({
        chapterId,
        chapterName: chName,
        isMixedBank,
        allowedTopics,
        items: chQs.slice(i, i + BATCH_SIZE),
      })
    }
  }

  const startTime = Date.now()
  let completed = 0
  let totalClassified = 0
  const classifications = [] // { id, chapterId, topic, difficulty, oldQuizId }

  await runWithConcurrency(allBatches, CONCURRENCY, async (batch, batchIdx) => {
    const qText = batch.items
      .map(
        (q, i) => `
[Q_${i + 1}]
id: ${q.id}${batch.isMixedBank ? `\ncurrent_subject: ${q.current_topic}` : ''}
question: ${q.questionText.replace(/\s+/g, ' ').slice(0, 320)}
options: A) ${q.optionA.slice(0, 60)} | B) ${q.optionB.slice(0, 60)} | C) ${q.optionC.slice(0, 60)} | D) ${q.optionD.slice(0, 60)}
correct: ${q.correctAnswer}`
      )
      .join('\n')

    const topicInstruction = batch.isMixedBank
      ? `For "topic", KEEP each question's exact "current_subject" value unchanged.`
      : `For "topic", pick EXACTLY ONE string from this allowed list (copy character-for-character):\n${batch.allowedTopics.map(t => `- "${t}"`).join('\n')}`

    const prompt = `You are a curriculum classifier for NABARD Grade A ARD (${batch.chapterName}).
Classify EVERY question below into:
1. "topic": ${topicInstruction}
2. "difficulty": ONE of "EASY", "MEDIUM", or "HARD":
   - "EASY": Direct definitional recall, basic terminology, well-known founders/facts/single-step identification.
   - "MEDIUM": Standard thresholds, numerical constants, nutrient %, classifications, breed origins, scheme details, moderate conceptual comparison.
   - "HARD": Multi-statement synthesis, tricky edge cases, complex formulas/calculations, obscure comparisons, or case-study reasoning.

Return strictly valid JSON:
{
  "results": [
    {
      "id": 1234,
      "topic": "Exact allowed topic name",
      "difficulty": "MEDIUM"
    }
  ]
}

QUESTIONS:
${qText}`

    try {
      const { parsed, keyNum } = await keyPool.callJson({
        systemPrompt: 'You are an accurate NABARD Grade A ARD exam classifier.',
        userPrompt: prompt,
        temperature: 0.1,
      })

      const raw = Array.isArray(parsed?.results) ? parsed.results : []
      const allowedLower = new Map(batch.allowedTopics.map(t => [t.toLowerCase().trim(), t]))
      const fallbackTopic = batch.allowedTopics[0] || batch.chapterName

      for (const item of batch.items) {
        const match = raw.find(r => Number(r?.id) === item.id)
        let topic = batch.isMixedBank ? (item.current_topic || batch.chapterName) : fallbackTopic
        if (!batch.isMixedBank && match?.topic) {
          const exact = allowedLower.get(String(match.topic).toLowerCase().trim())
          if (exact) {
            topic = exact
          } else {
            // Fuzzy fallback to closest allowed topic
            const ml = String(match.topic).toLowerCase()
            const fuzzy = batch.allowedTopics.find(
              t => t.toLowerCase().includes(ml) || ml.includes(t.toLowerCase().split(/[&,:(]/)[0].trim())
            )
            if (fuzzy) topic = fuzzy
          }
        }
        const diffRaw = String(match?.difficulty || 'MEDIUM').toUpperCase().trim()
        const difficulty = ['EASY', 'MEDIUM', 'HARD'].includes(diffRaw) ? diffRaw : 'MEDIUM'

        classifications.push({
          id: item.id,
          chapterId: item.chapterId,
          topic,
          difficulty,
          oldQuizId: item.quizId,
        })
        totalClassified++
      }

      completed += batch.items.length
      console.log(
        renderProgressBar({
          done: completed,
          total: questions.length,
          startTime,
          extra: `Ch${batch.chapterId} | Classified:${totalClassified} | Key#${keyNum} | Retries:${keyPool.retries}(429:${keyPool.rateLimits})`,
        })
      )
    } catch (err) {
      completed += batch.items.length
      console.log(`[ERROR] Batch ${batchIdx + 1}/${allBatches.length} (Ch${batch.chapterId}): ${err.message}`)
    }
  })

  // 3. Ensure target Quiz rows exist for every (chapterId, topic, difficulty) & move questions
  console.log(`\nCreating missing Quiz rows & moving ${classifications.length} questions...`)
  const createdQuizzes = []
  const affectedOldQuizIds = new Set(classifications.map(c => c.oldQuizId))

  const client = await pool.connect()
  try {
    await client.query('BEGIN')

    // Ensure every needed Quiz row exists
    const uniqueKeys = new Set(classifications.map(c => `${c.chapterId}::${c.topic}::${c.difficulty}`))
    for (const key of uniqueKeys) {
      if (quizLookup.has(key)) continue
      const [cidStr, topic, difficulty] = key.split('::')
      const cid = Number(cidStr)
      const lvl = LEVEL_MAP[difficulty] || { num: 2, label: 'Medium' }
      const nextOrder = (maxOrderByChapter.get(cid) || 0) + 1
      maxOrderByChapter.set(cid, nextOrder)
      const name = `${topic} - Level ${lvl.num} (${lvl.label})`

      const ins = await client.query(
        `
        INSERT INTO "Quiz" (name, "chapterId", cohort, "order", topic, difficulty)
        VALUES ($1, $2, 'BETA', $3, $4, $5)
        RETURNING id, "chapterId", name, topic, difficulty
        `,
        [name, cid, nextOrder, topic, difficulty]
      )
      quizLookup.set(key, ins.rows[0])
      createdQuizzes.push(ins.rows[0])
    }

    // Batch-update questions by target quizId
    const movesByTarget = new Map()
    for (const c of classifications) {
      const targetQuiz = quizLookup.get(`${c.chapterId}::${c.topic}::${c.difficulty}`)
      if (!targetQuiz) continue
      const k = `${targetQuiz.id}::${c.topic}::${c.difficulty}`
      if (!movesByTarget.has(k)) movesByTarget.set(k, { quizId: targetQuiz.id, topic: c.topic, difficulty: c.difficulty, ids: [] })
      movesByTarget.get(k).ids.push(c.id)
    }

    for (const group of movesByTarget.values()) {
      await client.query(
        `
        UPDATE "Question"
        SET "quizId" = $1, topic = $2, difficulty = $3
        WHERE id = ANY($4::int[])
        `,
        [group.quizId, group.topic, group.difficulty, group.ids]
      )
    }

    // Clean up ONLY completely empty unstructured holding quizzes (topic IS NULL)
    let removedEmpty = 0
    for (const oldId of affectedOldQuizIds) {
      const chk = await client.query(
        `SELECT COUNT(*)::int AS cnt, (SELECT topic FROM "Quiz" WHERE id = $1) AS topic FROM "Question" WHERE "quizId" = $1`,
        [oldId]
      )
      if (chk.rows[0].cnt === 0 && !chk.rows[0].topic) {
        await client.query(`DELETE FROM "Quiz" WHERE id = $1`, [oldId])
        removedEmpty++
      }
    }

    await client.query('COMMIT')
    console.log(`Created ${createdQuizzes.length} new Quiz rows | Moved ${classifications.length} questions | Cleaned up ${removedEmpty} empty holding quizzes.`)
  } catch (err) {
    await client.query('ROLLBACK')
    throw err
  } finally {
    client.release()
  }

  // Final verification counts
  const verify = await pool.query(`
    SELECT
      COUNT(*)::int AS total,
      COUNT(*) FILTER (WHERE difficulty = 'EASY')::int AS easy,
      COUNT(*) FILTER (WHERE difficulty = 'MEDIUM')::int AS medium,
      COUNT(*) FILTER (WHERE difficulty = 'HARD')::int AS hard,
      COUNT(*) FILTER (WHERE difficulty IS NULL OR TRIM(difficulty) = '')::int AS still_missing
    FROM "Question"
    WHERE "isHidden" = false
  `)
  console.log('\nFINAL_DB_STATUS:', verify.rows[0])
  await pool.end()
}

main().catch(err => {
  console.error('Fatal error:', err)
  process.exit(1)
})
