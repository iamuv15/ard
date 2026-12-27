import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import {
  GeminiKeyPool,
  getAllGeminiKeys,
  loadCheckpoint,
  loadEnvFile,
  renderProgressBar,
  runWithConcurrency,
  saveCheckpoint,
} from './pyq-lib.mjs'

loadEnvFile()
const require = createRequire(import.meta.url)
const pg = require('pg')

// CLI args
const args = process.argv.slice(2)
function getArg(flag, fallback) {
  const i = args.indexOf(flag)
  return i !== -1 && i + 1 < args.length ? args[i + 1] : fallback
}
const CHAPTER_ID = parseInt(getArg('--chapter-id', '10'), 10)
const MODEL = getArg('--model', 'gemini-3.5-flash-lite')
const BATCH_SIZE = Math.min(Math.max(parseInt(getArg('--batch-size', '25'), 10) || 25, 5), 30)
const CONCURRENCY = Math.min(Math.max(parseInt(getArg('--concurrency', '3'), 10) || 3, 1), 6)
const LIMIT = parseInt(getArg('--limit', '0'), 10) || 0
const RESET = args.includes('--reset')

const BLUEPRINT_PATH = path.join(process.cwd(), 'checkpoints', 'pyq_blueprint_final.json')
const CHECKPOINT_PATH = path.join(process.cwd(), 'checkpoints', `pyq_tag_ch${CHAPTER_ID}_checkpoint.json`)
const RESULTS_JSON_PATH = path.join(process.cwd(), 'checkpoints', `pyq_tag_ch${CHAPTER_ID}_results.json`)
const REPORT_MD_PATH = path.join(process.cwd(), 'checkpoints', `pyq_tag_ch${CHAPTER_ID}_report.md`)

const VALID_TIERS = new Set(['Must Do', 'High Yield', 'Optional', 'Skip'])
const VALID_MATCH_TYPES = new Set([
  'EXACT_REPEATED',
  'HOT_SUBTOPIC_AND_PATTERN',
  'PATTERN_PROXIMITY',
  'SUBTOPIC_MATCH',
  'RARE_ONCE',
  'RECENT_SCHEME',
  'OFF_PATTERN',
])
const VALID_CONFIDENCE = new Set(['HIGH', 'MEDIUM', 'LOW'])

function normalizeTier(raw) {
  const s = String(raw || '').trim().toLowerCase()
  if (s === 'must do' || s === 'most important' || s === 'p1') return 'Must Do'
  if (s === 'high yield' || s === 'important' || s === 'p2') return 'High Yield'
  if (s === 'optional' || s === 'do if time allows' || s === 'p3') return 'Optional'
  if (s === 'skip' || s === 'p4') return 'Skip'
  return 'Optional'
}

function buildBlueprintPromptBlock(chapterBp, globalPatterns) {
  const subLines = chapterBp.subtopics
    .map(
      s =>
        `  - ${s.subtopic}: ${s.count} PYQ hit(s) [${s.years.join(', ')}] | patterns: ${s.patterns.join(', ')} | sample concepts: ${s.concepts.slice(0, 4).join('; ')}`
    )
    .join('\n')

  const patLines = chapterBp.patterns
    .map(
      p =>
        `  - ${p.patternCategory}: ${p.count} PYQ hit(s) [${p.years.join(', ')}] | rules: ${p.samplePatterns.slice(0, 2).join(' ; ')}`
    )
    .join('\n')

  const pyqLines = chapterBp.pyqs
    .map(
      p =>
        `  - [${p.year} ${p.phase}] (${p.subtopic} | ${p.patternCategory}) ${p.coreConcept || p.question_text.slice(0, 110)}`
    )
    .join('\n')

  const globalLines = globalPatterns
    .slice(0, 15)
    .map(p => `  - ${p.patternCategory} (${p.count} hits, yrs: ${p.years.join(',')})`)
    .join('\n')

  return `CHAPTER PYQ BLUEPRINT — ${chapterBp.chapterName} (2021–2025, Phase 1 & Phase 2 equal priority, ${chapterBp.pyqCount} PYQs):

SUBTOPIC WEIGHTAGE:
${subLines || '  (None directly mapped)'}

PATTERN WEIGHTAGE IN THIS CHAPTER:
${patLines || '  (None directly mapped)'}

EXACT 5-YEAR PYQs IN THIS CHAPTER:
${pyqLines || '  (None directly mapped)'}

TOP GLOBAL ARD PATTERNS (for cross-chapter proximity matching):
${globalLines}`
}

async function tagBatchWithSplit(keyPool, batch, blueprintBlock, chapterName, depth = 0) {
  const qLines = batch
    .map(
      (q, i) => `
[Q_${i + 1}]
id: ${q.id}
topic: ${q.topic || ''}
concepts: ${q.concepts?.join(', ') || 'none'}
question: ${q.questionText.replace(/\s+/g, ' ').slice(0, 420)}
options: A) ${q.optionA.slice(0, 80)} | B) ${q.optionB.slice(0, 80)} | C) ${q.optionC.slice(0, 80)} | D) ${q.optionD.slice(0, 80)}${q.optionE ? ` | E) ${q.optionE.slice(0, 80)}` : ''}
correct: ${q.correctAnswer}`
    )
    .join('\n')

  const prompt = `You are a strict NABARD Grade A ARD exam strategist.
Tag EVERY question below from the chapter "${chapterName}" into ONE of 4 priority tiers using the 5-year NABARD PYQ Blueprint (2021–2025, Phase 1 & Phase 2 equal priority).

${blueprintBlock}

STRICT TIER RUBRIC:
1. "Must Do"
   - Exact concept repeated across 2+ distinct years, OR
   - Sits directly inside a high-frequency subtopic (2+ PYQ hits) AND tests a high-frequency pattern from the blueprint.
   - matchType: "EXACT_REPEATED" or "HOT_SUBTOPIC_AND_PATTERN".
2. "High Yield"
   - Close proximity match! E.g. same recurring PYQ pattern applied to a related species/breed/disease/crop (like Strawberry scientific name asked -> Pea scientific name is High Yield!), OR a frequently tested subtopic from an adjacent angle.
   - matchType: "PATTERN_PROXIMITY" or "SUBTOPIC_MATCH".
3. "Optional"
   - Appeared at most ONCE in the last 5 years (non-repeated), OR is a valid core ARD question / recent government scheme or census target with weak direct PYQ repetition.
   - matchType: "RARE_ONCE" or "RECENT_SCHEME".
4. "Skip"
   - Does NOT match NABARD ARD PYQ style, syllabus depth, or question archetype (e.g., overly obscure academic trivia, unrelated veterinary surgery detail, or wrong exam depth). Do NOT mark valid recent schemes as Skip.
   - matchType: "OFF_PATTERN".

IMPORTANT QUALITY RULES:
- Tag EVERY single question id provided in the batch. Do NOT skip any.
- Be disciplined and realistic — do NOT dump everything into "Must Do". Aim for a genuine priority funnel.
- "matchedSubtopic" must be a concise canonical subtopic (matching blueprint names when applicable).
- "matchedPyqYears" must only contain years supported by the blueprint above (or [] if none).
- "priorityReason" must be 1 crisp sentence explaining WHY (citing the pattern or PYQ year when relevant).

Return strictly valid JSON:
{
  "results": [
    {
      "id": 1234,
      "priorityTier": "Must Do",
      "matchType": "HOT_SUBTOPIC_AND_PATTERN",
      "matchedSubtopic": "Poultry Diseases",
      "matchedPattern": "Causal Organism / Disease / Vector",
      "matchedPyqYears": [2021, 2023],
      "priorityReason": "Tests causal organism of a major poultry disease, matching recurring PYQ pattern.",
      "confidence": "HIGH"
    }
  ]
}

QUESTIONS TO TAG:
${qLines}`

  try {
    const { parsed, keyNum } = await keyPool.callJson({
      systemPrompt: 'You are a disciplined exam priority tagger for NABARD Grade A ARD.',
      userPrompt: prompt,
      temperature: 0.1,
    })

    const rawResults = Array.isArray(parsed?.results) ? parsed.results : []
    const validIds = new Set(batch.map(q => q.id))
    const mapped = new Map()

    for (const r of rawResults) {
      const id = Number(r?.id)
      if (!validIds.has(id)) continue
      const tier = normalizeTier(r.priorityTier)
      const matchType = VALID_MATCH_TYPES.has(r.matchType) ? r.matchType : (tier === 'Skip' ? 'OFF_PATTERN' : 'RARE_ONCE')
      const confidence = VALID_CONFIDENCE.has(r.confidence) ? r.confidence : 'MEDIUM'
      const years = Array.isArray(r.matchedPyqYears)
        ? r.matchedPyqYears.map(Number).filter(y => y >= 2020 && y <= 2026)
        : []
      mapped.set(id, {
        id,
        priorityTier: VALID_TIERS.has(tier) ? tier : 'Optional',
        matchType,
        matchedSubtopic: String(r.matchedSubtopic || 'General').trim(),
        matchedPattern: String(r.matchedPattern || '').trim(),
        matchedPyqYears: Array.from(new Set(years)).sort(),
        priorityReason: String(r.priorityReason || '').trim(),
        confidence,
      })
    }

    // Auto-retry any omitted IDs if batch can be split
    const missing = batch.filter(q => !mapped.has(q.id))
    if (missing.length > 0 && depth < 2 && missing.length < batch.length) {
      const retry = await tagBatchWithSplit(keyPool, missing, blueprintBlock, chapterName, depth + 1)
      for (const [k, v] of retry.mapped) mapped.set(k, v)
    }

    return { mapped, keyNum }
  } catch (err) {
    if (batch.length > 5 && depth < 2) {
      const mid = Math.ceil(batch.length / 2)
      const left = await tagBatchWithSplit(keyPool, batch.slice(0, mid), blueprintBlock, chapterName, depth + 1)
      const right = await tagBatchWithSplit(keyPool, batch.slice(mid), blueprintBlock, chapterName, depth + 1)
      const merged = new Map([...left.mapped, ...right.mapped])
      return { mapped: merged, keyNum: right.keyNum }
    }
    throw err
  }
}

async function main() {
  if (!fs.existsSync(BLUEPRINT_PATH)) {
    throw new Error(`Blueprint not found at ${BLUEPRINT_PATH}. Run Stage 1 first.`)
  }
  const blueprint = JSON.parse(fs.readFileSync(BLUEPRINT_PATH, 'utf8'))
  const chapterBp = blueprint.chapters.find(c => c.chapterId === CHAPTER_ID)
  if (!chapterBp) {
    throw new Error(`Chapter ID ${CHAPTER_ID} not found in blueprint!`)
  }

  const keys = getAllGeminiKeys()
  console.log(`=== Stage 2: Priority Tagging — ${chapterBp.chapterName} (Chapter ${CHAPTER_ID}) ===`)
  console.log(`Model: ${MODEL} | Keys: ${keys.length} (round-robin) | Batch: ${BATCH_SIZE} | Concurrency: ${CONCURRENCY} | Cooldown: 5s`)

  // Fetch non-hidden questions + linked concepts for this chapter
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
  const qRes = await pool.query(
    `
    SELECT
      q.id,
      q."questionText",
      q."optionA",
      q."optionB",
      q."optionC",
      q."optionD",
      q."optionE",
      q."correctAnswer",
      q.topic,
      q."quizId",
      z.name AS "quizName",
      COALESCE(
        ARRAY_AGG(cc.term) FILTER (WHERE cc.term IS NOT NULL),
        ARRAY[]::text[]
      ) AS concepts
    FROM "Question" q
    JOIN "Quiz" z ON z.id = q."quizId"
    LEFT JOIN "_ChapterConceptToQuestion" cq ON cq."B" = q.id
    LEFT JOIN "ChapterConcept" cc ON cc.id = cq."A"
    WHERE z."chapterId" = $1 AND q."isHidden" = false
    GROUP BY q.id, z.name
    ORDER BY q.id ASC
    `,
    [CHAPTER_ID]
  )
  await pool.end()

  let questions = qRes.rows
  if (LIMIT > 0) questions = questions.slice(0, LIMIT)
  console.log(`Loaded ${questions.length} non-hidden questions for ${chapterBp.chapterName}.`)

  let checkpoint = RESET
    ? { chapterId: CHAPTER_ID, chapterName: chapterBp.chapterName, model: MODEL, taggedById: {}, failedIds: [], updatedAt: null }
    : loadCheckpoint(CHECKPOINT_PATH, { chapterId: CHAPTER_ID, chapterName: chapterBp.chapterName, model: MODEL, taggedById: {}, failedIds: [], updatedAt: null })

  const pending = questions.filter(q => !checkpoint.taggedById[q.id])
  console.log(`Already tagged: ${Object.keys(checkpoint.taggedById).length} | Pending: ${pending.length}`)

  const blueprintBlock = buildBlueprintPromptBlock(chapterBp, blueprint.globalPatterns || [])

  if (pending.length > 0) {
    const keyPool = new GeminiKeyPool(keys, { model: MODEL, cooldownMs: 5000 })
    const batches = []
    for (let i = 0; i < pending.length; i += BATCH_SIZE) {
      batches.push(pending.slice(i, i + BATCH_SIZE))
    }

    const startTime = Date.now()
    let completed = 0
    const counts = { 'Must Do': 0, 'High Yield': 0, Optional: 0, Skip: 0 }
    for (const v of Object.values(checkpoint.taggedById)) {
      if (counts[v.priorityTier] !== undefined) counts[v.priorityTier]++
    }

    await runWithConcurrency(batches, CONCURRENCY, async (batch, batchIdx) => {
      try {
        const { mapped, keyNum } = await tagBatchWithSplit(keyPool, batch, blueprintBlock, chapterBp.chapterName)
        for (const [id, tag] of mapped) {
          const orig = batch.find(b => b.id === id)
          checkpoint.taggedById[id] = {
            ...tag,
            quizId: orig?.quizId,
            quizName: orig?.quizName,
            questionSnippet: orig?.questionText?.replace(/\s+/g, ' ').slice(0, 120),
          }
          if (counts[tag.priorityTier] !== undefined) counts[tag.priorityTier]++
        }
        for (const q of batch) {
          if (!mapped.has(q.id) && !checkpoint.failedIds.includes(q.id)) {
            checkpoint.failedIds.push(q.id)
          }
        }
        completed += batch.length
        checkpoint.updatedAt = new Date().toISOString()
        saveCheckpoint(CHECKPOINT_PATH, checkpoint)

        console.log(
          renderProgressBar({
            done: completed,
            total: pending.length,
            startTime,
            extra: `MD:${counts['Must Do']} HY:${counts['High Yield']} OP:${counts['Optional']} SK:${counts['Skip']} | Key#${keyNum} | Retries:${keyPool.retries}(429:${keyPool.rateLimits})`,
          })
        )
      } catch (err) {
        for (const q of batch) {
          if (!checkpoint.failedIds.includes(q.id)) checkpoint.failedIds.push(q.id)
        }
        completed += batch.length
        saveCheckpoint(CHECKPOINT_PATH, checkpoint)
        console.log(`[ERROR] Batch ${batchIdx + 1}/${batches.length} failed: ${err.message}`)
      }
    })
  }

  // Build Tier Distribution + Content Gap Analysis
  const taggedAll = Object.values(checkpoint.taggedById)
  const tierCounts = { 'Must Do': 0, 'High Yield': 0, Optional: 0, Skip: 0 }
  const matchTypeCounts = {}
  const supplyBySubtopic = {}

  for (const t of taggedAll) {
    tierCounts[t.priorityTier] = (tierCounts[t.priorityTier] || 0) + 1
    matchTypeCounts[t.matchType] = (matchTypeCounts[t.matchType] || 0) + 1
    const subKey = (t.matchedSubtopic || 'General').toLowerCase().trim()
    if (!supplyBySubtopic[subKey]) {
      supplyBySubtopic[subKey] = { total: 0, exact: 0, proximity: 0, mustDo: 0, highYield: 0 }
    }
    supplyBySubtopic[subKey].total++
    if (t.matchType === 'EXACT_REPEATED' || t.matchType === 'HOT_SUBTOPIC_AND_PATTERN') {
      supplyBySubtopic[subKey].exact++
    }
    if (t.matchType === 'PATTERN_PROXIMITY' || t.matchType === 'SUBTOPIC_MATCH') {
      supplyBySubtopic[subKey].proximity++
    }
    if (t.priorityTier === 'Must Do') supplyBySubtopic[subKey].mustDo++
    if (t.priorityTier === 'High Yield') supplyBySubtopic[subKey].highYield++
  }

  // Compare PYQ Demand vs Ardshala Supply per subtopic
  const gapRows = chapterBp.subtopics.map(sub => {
    const key = sub.subtopic.toLowerCase().trim()
    // Fuzzy match supply subtopic keys containing words from blueprint subtopic
    let exactSupply = 0
    let proxSupply = 0
    let totalSupply = 0
    if (supplyBySubtopic[key]) {
      exactSupply = supplyBySubtopic[key].exact
      proxSupply = supplyBySubtopic[key].proximity
      totalSupply = supplyBySubtopic[key].total
    } else {
      const words = key.split(/\s+/).filter(w => w.length > 3)
      for (const [sk, sv] of Object.entries(supplyBySubtopic)) {
        if (sk.includes(key) || key.includes(sk) || (words.length > 0 && words.every(w => sk.includes(w)))) {
          exactSupply += sv.exact
          proxSupply += sv.proximity
          totalSupply += sv.total
        }
      }
    }

    let status = 'Well Covered'
    if (sub.count >= 2 && totalSupply <= 2) status = 'CRITICAL GAP'
    else if (sub.count >= 2 && (totalSupply <= 5 || exactSupply === 0)) status = 'UNDER-COVERED'
    else if (sub.count === 1 && totalSupply === 0) status = 'MISSING'

    return {
      subtopic: sub.subtopic,
      pyqHits: sub.count,
      pyqYears: sub.years,
      ardshalaTotal: totalSupply,
      exactMatches: exactSupply,
      proximityMatches: proxSupply,
      status,
      sampleConcepts: sub.concepts.slice(0, 4),
    }
  })

  const finalResults = {
    generatedAt: new Date().toISOString(),
    chapterId: CHAPTER_ID,
    chapterName: chapterBp.chapterName,
    model: MODEL,
    totalQuestions: questions.length,
    taggedCount: taggedAll.length,
    failedCount: checkpoint.failedIds.length,
    tierCounts,
    matchTypeCounts,
    gaps: gapRows,
    questions: taggedAll,
  }
  saveCheckpoint(RESULTS_JSON_PATH, finalResults)

  // Write readable report Markdown
  let md = `# Priority Tagging Report — ${chapterBp.chapterName} (Chapter ${CHAPTER_ID})\n\n`
  md += `- **Model:** \`${MODEL}\`\n`
  md += `- **Tagged:** ${taggedAll.length} / ${questions.length} (Failed/Omitted: ${checkpoint.failedIds.length})\n`
  md += `- **PYQ Hits (5 yrs):** ${chapterBp.pyqCount} (${chapterBp.years.join(', ')})\n\n`

  md += `## Tier Distribution\n\n`
  md += `| Priority Tier | Count | Share |\n`
  md += `| --- | --- | --- |\n`
  for (const tier of ['Must Do', 'High Yield', 'Optional', 'Skip']) {
    const c = tierCounts[tier] || 0
    const pct = taggedAll.length > 0 ? ((c / taggedAll.length) * 100).toFixed(1) : '0.0'
    md += `| **${tier}** | ${c} | ${pct}% |\n`
  }

  md += `\n## Content Gap Analysis (PYQ Demand vs. Ardshala Supply)\n\n`
  md += `| Subtopic | PYQ Hits | Years | Ardshala Qs | Exact | Proximity | Status | Sample PYQ Concepts |\n`
  md += `| --- | --- | --- | --- | --- | --- | --- | --- |\n`
  for (const g of gapRows) {
    md += `| ${g.subtopic} | ${g.pyqHits} | ${g.pyqYears.join(', ')} | ${g.ardshalaTotal} | ${g.exactMatches} | ${g.proximityMatches} | **${g.status}** | ${g.sampleConcepts.join('; ')} |\n`
  }

  // Sample 5 items from each tier for quick human calibration
  md += `\n## Calibration Samples (5 per Tier)\n\n`
  for (const tier of ['Must Do', 'High Yield', 'Optional', 'Skip']) {
    md += `### ${tier}\n\n`
    const samples = taggedAll.filter(t => t.priorityTier === tier).slice(0, 5)
    for (const s of samples) {
      md += `- **Q#${s.id}** (\`${s.matchType}\`, ${s.matchedSubtopic}): *${s.questionSnippet}...*\n  - **Why:** ${s.priorityReason}${s.matchedPyqYears.length ? ` (Years: ${s.matchedPyqYears.join(', ')})` : ''}\n`
    }
    md += `\n`
  }

  fs.writeFileSync(REPORT_MD_PATH, md, 'utf8')
  console.log(`\n=== STAGE 2 COMPLETE ===`)
  console.log(`Tiers: Must Do=${tierCounts['Must Do']} | High Yield=${tierCounts['High Yield']} | Optional=${tierCounts['Optional']} | Skip=${tierCounts['Skip']}`)
  console.log(`Results JSON: ${RESULTS_JSON_PATH}`)
  console.log(`Report MD:    ${REPORT_MD_PATH}`)
}

main().catch(err => {
  console.error('Fatal error in Stage 2:', err)
  process.exit(1)
})
