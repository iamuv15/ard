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

const args = process.argv.slice(2)
function getArg(flag, fallback) {
  const i = args.indexOf(flag)
  return i !== -1 && i + 1 < args.length ? args[i + 1] : fallback
}
const CHAPTER_ID = parseInt(getArg('--chapter-id', '10'), 10)
const MODEL = getArg('--model', 'gemini-3.5-flash-lite')
const BATCH_SIZE = Math.min(Math.max(parseInt(getArg('--batch-size', '25'), 10) || 25, 5), 30)
const CONCURRENCY = Math.min(Math.max(parseInt(getArg('--concurrency', '3'), 10) || 3, 1), 6)
const MAX_PER_FACT_MUST_DO = Math.min(Math.max(parseInt(getArg('--max-per-fact', '1'), 10) || 1, 1), 3)
const RESET = args.includes('--reset')

const BLUEPRINT_PATH = path.join(process.cwd(), 'checkpoints', 'pyq_blueprint_final.json')
const CHECKPOINT_PATH = path.join(process.cwd(), 'checkpoints', `pyq_tag_ch${CHAPTER_ID}_v2_checkpoint.json`)
const RESULTS_JSON_PATH = path.join(process.cwd(), 'checkpoints', `pyq_tag_ch${CHAPTER_ID}_v2_results.json`)
const REPORT_MD_PATH = path.join(process.cwd(), 'checkpoints', `pyq_tag_ch${CHAPTER_ID}_v2_report.md`)

const VALID_TIERS = new Set(['Must Do', 'High Yield', 'Optional', 'Skip'])
const VALID_MATCH_TYPES = new Set([
  'EXACT_REPEATED',
  'HOT_SUBTOPIC_AND_PATTERN',
  'PATTERN_PROXIMITY',
  'SUBTOPIC_MATCH',
  'SECONDARY_VARIATION',
  'RARE_ONCE',
  'RECENT_SCHEME',
  'OFF_PATTERN',
])
const VALID_CONFIDENCE = new Set(['HIGH', 'MEDIUM', 'LOW'])

// Canonicalize near-duplicate Animal Husbandry subtopics for clean Gap Analysis
function canonicalizeSubtopic(sub, chapterId) {
  const s = String(sub || 'General').trim()
  const l = s.toLowerCase()
  if (chapterId !== 10) return s
  if (/census|statistic|economy|sectoral\s*share|gva|production\s*stat/.test(l)) return 'Livestock Census, Stats & Economy'
  if (/terminology|nomenclature/.test(l) && /poultry/.test(l)) return 'Poultry Management & Terminology'
  if (/terminology|nomenclature/.test(l) && /swine|pig/.test(l)) return 'Pig Husbandry & Physiology'
  if (/terminology|nomenclature/.test(l)) return 'Livestock Management & Terminology'
  if (/poultry.*(housing|management|husbandry|breed|incubation|hatchery)/.test(l)) return 'Poultry Management & Breeds'
  if (/cattle.*buffalo.*(breed|management)/.test(l)) return 'Cattle & Buffalo Breeds'
  if (/reproduction|gestation/.test(l) && /goat/.test(l)) return 'Sheep & Goat Husbandry'
  if (/reproduction|gestation/.test(l)) return 'Animal Reproduction & Gestation'
  if (/dairy|lactation|milk/.test(l)) return 'Dairy Science & Lactation'
  if (/disease|health|vaccin/.test(l)) return 'Animal Diseases & Healthcare'
  if (/scheme|polic/.test(l)) return 'Livestock Schemes & Policies'
  return s
}

function normalizeTier(raw) {
  const s = String(raw || '').trim().toLowerCase()
  if (s === 'must do' || s === 'most important' || s === 'p1') return 'Must Do'
  if (s === 'high yield' || s === 'important' || s === 'p2') return 'High Yield'
  if (s === 'optional' || s === 'do if time allows' || s === 'p3') return 'Optional'
  if (s === 'skip' || s === 'p4') return 'Skip'
  return 'Optional'
}

function buildCanonicalBlueprint(chapterBp, chapterId) {
  const merged = {}
  for (const s of chapterBp.subtopics) {
    const cname = canonicalizeSubtopic(s.subtopic, chapterId)
    if (!merged[cname]) {
      merged[cname] = { subtopic: cname, count: 0, years: new Set(), patterns: new Set(), concepts: [] }
    }
    merged[cname].count += s.count
    s.years.forEach(y => merged[cname].years.add(y))
    s.patterns.forEach(p => merged[cname].patterns.add(p))
    for (const c of s.concepts) {
      if (merged[cname].concepts.length < 6) merged[cname].concepts.push(c)
    }
  }
  return Object.values(merged)
    .map(m => ({
      subtopic: m.subtopic,
      count: m.count,
      years: Array.from(m.years).sort(),
      patterns: Array.from(m.patterns),
      concepts: m.concepts,
    }))
    .sort((a, b) => b.count - a.count)
}

function buildPromptBlock(chapterBp, mergedSubtopics, globalPatterns) {
  const subLines = mergedSubtopics
    .map(
      s =>
        `  - ${s.subtopic}: ${s.count} PYQ hit(s) [${s.years.join(', ')}] | concepts: ${s.concepts.slice(0, 4).join('; ')}`
    )
    .join('\n')

  const patLines = chapterBp.patterns
    .map(p => `  - ${p.patternCategory}: ${p.count} PYQ hit(s) [${p.years.join(', ')}]`)
    .join('\n')

  const pyqLines = chapterBp.pyqs
    .map(p => `  - [${p.year} ${p.phase}] (${canonicalizeSubtopic(p.subtopic, chapterBp.chapterId)}) ${p.coreConcept || p.question_text.slice(0, 100)}`)
    .join('\n')

  return `CHAPTER PYQ BLUEPRINT — ${chapterBp.chapterName} (2021–2025, Phase 1 & 2 equal priority, ${chapterBp.pyqCount} PYQs):

MERGED SUBTOPIC WEIGHTAGE:
${subLines}

PATTERN WEIGHTAGE:
${patLines}

EXACT 5-YEAR PYQs:
${pyqLines}

GLOBAL TOP PATTERNS:
${globalPatterns.slice(0, 10).map(p => `  - ${p.patternCategory} (${p.count} hits)`).join('\n')}`
}

async function tagBatchWithSplit(keyPool, batch, blueprintBlock, chapterName, chapterId, depth = 0) {
  const qLines = batch
    .map(
      (q, i) => `
[Q_${i + 1}]
id: ${q.id}
topic: ${q.topic || ''}
concepts: ${q.concepts?.join(', ') || 'none'}
question: ${q.questionText.replace(/\s+/g, ' ').slice(0, 400)}
options: A) ${q.optionA.slice(0, 75)} | B) ${q.optionB.slice(0, 75)} | C) ${q.optionC.slice(0, 75)} | D) ${q.optionD.slice(0, 75)}${q.optionE ? ` | E) ${q.optionE.slice(0, 75)}` : ''}
correct: ${q.correctAnswer}`
    )
    .join('\n')

  const animalSpecificRules = chapterId === 10
    ? `
SPECIFIC CALIBRATION FOR ANIMAL HUSBANDRY (VERY IMPORTANT):
- ICONIC / FAMOUS BREEDS & DISEASES eligible for "Must Do":
  * Cattle/Buffalo: Murrah, Jaffarabadi, Surti, Mehsana, Bhadawari, Nili-Ravi, Gir, Sahiwal, Red Sindhi, Tharparkar, Kankrej, Ongole, Deoni, Hallikar, Amritmahal, Dangi, Bhagnari, Holstein Friesian, Jersey.
  * Goat/Sheep: Jamunapari, Barbari, Beetal, Sirohi, Black Bengal, Nellore, Merino.
  * Poultry: White Leghorn, Rhode Island Red, Aseel, Kadaknath, Broiler vs Layer economics/cycles.
  * Diseases: Ranikhet (Newcastle), FMD, HS, BQ, Anthrax, Marek's, Coccidiosis, Cowpox, Mastitis, Brucellosis, PPR, Rinderpest.
  * Core facts: Gestation periods of cow/buffalo/sheep/goat/pig, parturition/castration/young/adult terms of major species, milk let-down (oxytocin), colostrum, India's milk/egg/meat census headlines, NLM.
- LESS POPULAR / MINOR / REGIONAL BREEDS, SECONDARY TRAITS, OR MINOR PARAMETERS -> push to "High Yield" or "Optional" (NEVER "Must Do" unless literally in the PYQs above).
- OBSCURE FOREIGN BREEDS, hyper-specific housing dimensions (e.g., boar floor space sq ft), deep meat-pigment/biochemistry/veterinary surgery minutiae -> "Skip".`
    : ''

  const prompt = `You are a STRICT, DISCIPLINED NABARD Grade A ARD exam curator.
Our previous run was TOO GENEROUS (79% ended up in Must Do + High Yield, which overwhelms students!).
Your job is to create a SHARP, realistic revision funnel for "${chapterName}":
- Target roughly: **Must Do ~12–18%**, **High Yield ~22–28%**, **Optional ~40–50%**, **Skip ~10–18%**.

${blueprintBlock}
${animalSpecificRules}

STRICT 4-TIER RUBRIC:
1. "Must Do" (STRICT — highest exam probability ONLY):
   - Core concept directly tested in the 5-year PYQs OR an iconic/famous exam staple (e.g. Murrah, Sahiwal, Ranikhet, FMD, gestation of major livestock, headline census/schemes).
   - matchType: "EXACT_REPEATED" or "HOT_SUBTOPIC_AND_PATTERN".
2. "High Yield" (Close proximity + important secondary facts):
   - Same recurring PYQ pattern applied to a related major species/breed/disease, OR a strong variation/secondary trait of a core PYQ subtopic.
   - matchType: "PATTERN_PROXIMITY" or "SUBTOPIC_MATCH".
3. "Optional" (Good depth, do if time allows):
   - Less popular/minor breeds, rarer diseases, single-appearance niche facts, detailed physiological intervals, feed/ration ratios, or secondary angles of already-tested facts.
   - matchType: "RARE_ONCE", "SECONDARY_VARIATION", or "RECENT_SCHEME".
4. "Skip" (Low ROI / outside NABARD ARD depth):
   - Obscure foreign breeds/superlatives, hyper-specific engineering/housing dimensions, deep biochemistry/histology/veterinary surgery trivia, or off-pattern textbook minutiae. (Do NOT mark valid recent Indian schemes as Skip.)
   - matchType: "OFF_PATTERN".

CORE FACT KEY (CRITICAL FOR DEDUPLICATION):
- Provide a short, normalized kebab-case "coreFactKey" (2–5 words) naming the EXACT atomic fact tested.
- Example: Multiple questions about Murrah buffalo milk yield/fat/traits -> "murrah-buffalo-traits".
- Multiple questions about Ranikhet causal organism -> "ranikhet-causal-agent".
- Multiple questions about swine parturition term -> "swine-parturition-term".
- We will use this key to keep ONLY the best 1 representative question per fact in "Must Do" and shift duplicate angles to "High Yield" / "Optional"!

Return strictly valid JSON:
{
  "results": [
    {
      "id": 1234,
      "priorityTier": "High Yield",
      "matchType": "PATTERN_PROXIMITY",
      "coreFactKey": "swine-parturition-term",
      "matchedSubtopic": "Pig Husbandry & Physiology",
      "matchedPattern": "Definition / Terminology / Classification / Concept",
      "matchedPyqYears": [2022],
      "priorityReason": "Tests parturition term for pigs, matching 2022 swine reproduction PYQ pattern.",
      "confidence": "HIGH"
    }
  ]
}

QUESTIONS TO TAG:
${qLines}`

  try {
    const { parsed, keyNum } = await keyPool.callJson({
      systemPrompt: 'You are a strict NABARD Grade A ARD exam curator preventing priority bloat.',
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
      const coreFactKey = String(r.coreFactKey || '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 50) || `q-${id}`

      mapped.set(id, {
        id,
        priorityTier: VALID_TIERS.has(tier) ? tier : 'Optional',
        rawTier: VALID_TIERS.has(tier) ? tier : 'Optional',
        matchType,
        coreFactKey,
        matchedSubtopic: canonicalizeSubtopic(r.matchedSubtopic || 'General', chapterId),
        matchedPattern: String(r.matchedPattern || '').trim(),
        matchedPyqYears: Array.from(new Set(years)).sort(),
        priorityReason: String(r.priorityReason || '').trim(),
        confidence,
      })
    }

    const missing = batch.filter(q => !mapped.has(q.id))
    if (missing.length > 0 && depth < 2 && missing.length < batch.length) {
      const retry = await tagBatchWithSplit(keyPool, missing, blueprintBlock, chapterName, chapterId, depth + 1)
      for (const [k, v] of retry.mapped) mapped.set(k, v)
    }
    return { mapped, keyNum }
  } catch (err) {
    if (batch.length > 5 && depth < 2) {
      const mid = Math.ceil(batch.length / 2)
      const left = await tagBatchWithSplit(keyPool, batch.slice(0, mid), blueprintBlock, chapterName, chapterId, depth + 1)
      const right = await tagBatchWithSplit(keyPool, batch.slice(mid), blueprintBlock, chapterName, chapterId, depth + 1)
      return { mapped: new Map([...left.mapped, ...right.mapped]), keyNum: right.keyNum }
    }
    throw err
  }
}

function scoreRepresentative(item) {
  let s = 0
  if (item.matchType === 'EXACT_REPEATED') s += 40
  else if (item.matchType === 'HOT_SUBTOPIC_AND_PATTERN') s += 25
  if (item.confidence === 'HIGH') s += 20
  else if (item.confidence === 'MEDIUM') s += 10
  s += (item.matchedPyqYears?.length || 0) * 8
  // Slightly prefer crisp match-the-following or well-formed stems
  if (/list\s*i|match\s+the\s+following/i.test(item.questionSnippet || '')) s += 12
  return s
}

async function main() {
  const blueprint = JSON.parse(fs.readFileSync(BLUEPRINT_PATH, 'utf8'))
  const chapterBp = blueprint.chapters.find(c => c.chapterId === CHAPTER_ID)
  if (!chapterBp) throw new Error(`Chapter ${CHAPTER_ID} not found in blueprint`)

  const mergedSubtopics = buildCanonicalBlueprint(chapterBp, CHAPTER_ID)
  const keys = getAllGeminiKeys()

  console.log(`=== Stage 2 v2 (Tightened + Deduplicated) — ${chapterBp.chapterName} ===`)
  console.log(`Model: ${MODEL} | Keys: ${keys.length} | Batch: ${BATCH_SIZE} | Concurrency: ${CONCURRENCY} | Max Must-Do per FactKey: ${MAX_PER_FACT_MUST_DO}`)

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
      COALESCE(ARRAY_AGG(cc.term) FILTER (WHERE cc.term IS NOT NULL), ARRAY[]::text[]) AS concepts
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

  const questions = qRes.rows
  let checkpoint = RESET
    ? { chapterId: CHAPTER_ID, model: MODEL, taggedById: {}, failedIds: [], updatedAt: null }
    : loadCheckpoint(CHECKPOINT_PATH, { chapterId: CHAPTER_ID, model: MODEL, taggedById: {}, failedIds: [], updatedAt: null })

  const pending = questions.filter(q => !checkpoint.taggedById[q.id])
  console.log(`Loaded: ${questions.length} | Already tagged: ${Object.keys(checkpoint.taggedById).length} | Pending: ${pending.length}`)

  const promptBlock = buildPromptBlock(chapterBp, mergedSubtopics, blueprint.globalPatterns || [])

  if (pending.length > 0) {
    const keyPool = new GeminiKeyPool(keys, { model: MODEL, cooldownMs: 5000 })
    const batches = []
    for (let i = 0; i < pending.length; i += BATCH_SIZE) {
      batches.push(pending.slice(i, i + BATCH_SIZE))
    }

    const startTime = Date.now()
    let completed = 0
    const rawCounts = { 'Must Do': 0, 'High Yield': 0, Optional: 0, Skip: 0 }
    for (const v of Object.values(checkpoint.taggedById)) {
      if (rawCounts[v.rawTier] !== undefined) rawCounts[v.rawTier]++
    }

    await runWithConcurrency(batches, CONCURRENCY, async (batch, batchIdx) => {
      try {
        const { mapped, keyNum } = await tagBatchWithSplit(keyPool, batch, promptBlock, chapterBp.chapterName, CHAPTER_ID)
        for (const [id, tag] of mapped) {
          const orig = batch.find(b => b.id === id)
          checkpoint.taggedById[id] = {
            ...tag,
            quizId: orig?.quizId,
            quizName: orig?.quizName,
            questionSnippet: orig?.questionText?.replace(/\s+/g, ' ').slice(0, 120),
          }
          if (rawCounts[tag.rawTier] !== undefined) rawCounts[tag.rawTier]++
        }
        for (const q of batch) {
          if (!mapped.has(q.id) && !checkpoint.failedIds.includes(q.id)) checkpoint.failedIds.push(q.id)
        }
        completed += batch.length
        checkpoint.updatedAt = new Date().toISOString()
        saveCheckpoint(CHECKPOINT_PATH, checkpoint)

        console.log(
          renderProgressBar({
            done: completed,
            total: pending.length,
            startTime,
            extra: `Raw MD:${rawCounts['Must Do']} HY:${rawCounts['High Yield']} OP:${rawCounts['Optional']} SK:${rawCounts['Skip']} | Key#${keyNum} | Retries:${keyPool.retries}(429:${keyPool.rateLimits})`,
          })
        )
      } catch (err) {
        console.log(`[ERROR] Batch ${batchIdx + 1}/${batches.length} failed: ${err.message}`)
        for (const q of batch) {
          if (!checkpoint.failedIds.includes(q.id)) checkpoint.failedIds.push(q.id)
        }
        completed += batch.length
        saveCheckpoint(CHECKPOINT_PATH, checkpoint)
      }
    })
  }

  // ===== PASS 2: DETERMINISTIC CONCEPT DEDUPLICATION =====
  const allTagged = Object.values(checkpoint.taggedById).map(item => ({ ...item, priorityTier: item.rawTier, demotedFrom: null }))
  const mustDoByFact = {}
  for (const item of allTagged) {
    if (item.priorityTier === 'Must Do') {
      const k = item.coreFactKey || `q-${item.id}`
      if (!mustDoByFact[k]) mustDoByFact[k] = []
      mustDoByFact[k].push(item)
    }
  }

  let demotedToHighYield = 0
  let demotedToOptional = 0
  for (const [factKey, group] of Object.entries(mustDoByFact)) {
    if (group.length <= MAX_PER_FACT_MUST_DO) continue
    group.sort((a, b) => scoreRepresentative(b) - scoreRepresentative(a))
    for (let i = MAX_PER_FACT_MUST_DO; i < group.length; i++) {
      const item = group[i]
      item.demotedFrom = 'Must Do'
      if (i < MAX_PER_FACT_MUST_DO + 2) {
        item.priorityTier = 'High Yield'
        item.matchType = 'SECONDARY_VARIATION'
        item.priorityReason = `${item.priorityReason} [Variation #${i + 1} of '${factKey}' — best representative kept in Must Do]`
        demotedToHighYield++
      } else {
        item.priorityTier = 'Optional'
        item.matchType = 'SECONDARY_VARIATION'
        item.priorityReason = `${item.priorityReason} [Extra angle #${i + 1} of '${factKey}' — already covered in Must Do & High Yield]`
        demotedToOptional++
      }
    }
  }

  // Also cap excessive identical coreFactKey inside High Yield (max 2 in HY, extras -> Optional)
  const highYieldByFact = {}
  for (const item of allTagged) {
    if (item.priorityTier === 'High Yield') {
      const k = item.coreFactKey || `q-${item.id}`
      if (!highYieldByFact[k]) highYieldByFact[k] = []
      highYieldByFact[k].push(item)
    }
  }
  for (const [factKey, group] of Object.entries(highYieldByFact)) {
    if (group.length <= 2) continue
    group.sort((a, b) => scoreRepresentative(b) - scoreRepresentative(a))
    for (let i = 2; i < group.length; i++) {
      const item = group[i]
      item.demotedFrom = item.demotedFrom || 'High Yield'
      item.priorityTier = 'Optional'
      item.matchType = 'SECONDARY_VARIATION'
      item.priorityReason = `${item.priorityReason} [Additional variation of '${factKey}']`
      demotedToOptional++
    }
  }

  // Final counts
  const rawCounts = { 'Must Do': 0, 'High Yield': 0, Optional: 0, Skip: 0 }
  const finalCounts = { 'Must Do': 0, 'High Yield': 0, Optional: 0, Skip: 0 }
  const supplyBySubtopic = {}

  for (const t of allTagged) {
    rawCounts[t.rawTier] = (rawCounts[t.rawTier] || 0) + 1
    finalCounts[t.priorityTier] = (finalCounts[t.priorityTier] || 0) + 1
    const subKey = (t.matchedSubtopic || 'General').toLowerCase().trim()
    if (!supplyBySubtopic[subKey]) {
      supplyBySubtopic[subKey] = { total: 0, mustDo: 0, highYield: 0, exact: 0, proximity: 0 }
    }
    supplyBySubtopic[subKey].total++
    if (t.priorityTier === 'Must Do') supplyBySubtopic[subKey].mustDo++
    if (t.priorityTier === 'High Yield') supplyBySubtopic[subKey].highYield++
    if (t.matchType === 'EXACT_REPEATED' || t.matchType === 'HOT_SUBTOPIC_AND_PATTERN') supplyBySubtopic[subKey].exact++
    if (t.matchType === 'PATTERN_PROXIMITY' || t.matchType === 'SUBTOPIC_MATCH') supplyBySubtopic[subKey].proximity++
  }

  const gapRows = mergedSubtopics.map(sub => {
    const key = sub.subtopic.toLowerCase().trim()
    const sv = supplyBySubtopic[key] || { total: 0, mustDo: 0, highYield: 0, exact: 0, proximity: 0 }
    let status = 'Well Covered'
    if (sub.count >= 2 && sv.total <= 3) status = 'CRITICAL GAP'
    else if (sub.count >= 2 && sv.total <= 8) status = 'UNDER-COVERED'
    else if (sub.count === 1 && sv.total === 0) status = 'MISSING'
    return {
      subtopic: sub.subtopic,
      pyqHits: sub.count,
      pyqYears: sub.years,
      ardshalaTotal: sv.total,
      mustDo: sv.mustDo,
      highYield: sv.highYield,
      status,
      sampleConcepts: sub.concepts.slice(0, 4),
    }
  })

  saveCheckpoint(RESULTS_JSON_PATH, {
    generatedAt: new Date().toISOString(),
    chapterId: CHAPTER_ID,
    chapterName: chapterBp.chapterName,
    model: MODEL,
    totalQuestions: questions.length,
    taggedCount: allTagged.length,
    rawCounts,
    finalCounts,
    demotedToHighYield,
    demotedToOptional,
    uniqueMustDoFacts: Object.keys(mustDoByFact).length,
    gaps: gapRows,
    questions: allTagged,
  })

  // Write readable report comparing Raw vs Deduplicated (and v1)
  let md = `# Priority Tagging Report v2 (Tightened + Deduplicated) — ${chapterBp.chapterName}\n\n`
  md += `- **Model:** \`${MODEL}\`\n`
  md += `- **Tagged:** ${allTagged.length} / ${questions.length} (Failed: ${checkpoint.failedIds.length})\n`
  md += `- **Unique Core Facts in Must Do:** ${Object.keys(mustDoByFact).length}\n`
  md += `- **Auto-deduplicated:** ${demotedToHighYield} shifted → High Yield, ${demotedToOptional} shifted → Optional\n\n`

  md += `## Tier Distribution (v1 vs v2 Raw vs v2 Final Deduplicated)\n\n`
  md += `| Priority Tier | v2 Raw (AI) | v2 Final (After Dedup) | Final Share |\n`
  md += `| --- | ---: | ---: | ---: |\n`
  for (const tier of ['Must Do', 'High Yield', 'Optional', 'Skip']) {
    const f = finalCounts[tier] || 0
    const pct = allTagged.length > 0 ? ((f / allTagged.length) * 100).toFixed(1) : '0.0'
    md += `| **${tier}** | ${rawCounts[tier] || 0} | **${f}** | **${pct}%** |\n`
  }

  md += `\n## Clean Content Gap Analysis (Merged Subtopics)\n\n`
  md += `| Subtopic | PYQ Hits | Years | Ardshala Qs | Must Do | High Yield | Status |\n`
  md += `| --- | ---: | --- | ---: | ---: | ---: | --- |\n`
  for (const g of gapRows) {
    md += `| ${g.subtopic} | ${g.pyqHits} | ${g.pyqYears.join(', ')} | ${g.ardshalaTotal} | ${g.mustDo} | ${g.highYield} | **${g.status}** |\n`
  }

  md += `\n## Calibration Samples (6 per Tier)\n\n`
  for (const tier of ['Must Do', 'High Yield', 'Optional', 'Skip']) {
    md += `### ${tier}\n\n`
    const samples = allTagged.filter(t => t.priorityTier === tier).slice(0, 6)
    for (const s of samples) {
      md += `- **Q#${s.id}** (\`${s.coreFactKey}\`, \`${s.matchType}\`): *${s.questionSnippet}...*\n  - **Why:** ${s.priorityReason}\n`
    }
    md += `\n`
  }

  fs.writeFileSync(REPORT_MD_PATH, md, 'utf8')
  console.log(`\n=== STAGE 2 v2 COMPLETE ===`)
  console.log(`Raw:   MD=${rawCounts['Must Do']} HY=${rawCounts['High Yield']} OP=${rawCounts['Optional']} SK=${rawCounts['Skip']}`)
  console.log(`Final: MD=${finalCounts['Must Do']} HY=${finalCounts['High Yield']} OP=${finalCounts['Optional']} SK=${finalCounts['Skip']}`)
  console.log(`Demoted: ${demotedToHighYield} -> High Yield | ${demotedToOptional} -> Optional`)
  console.log(`Report: ${REPORT_MD_PATH}`)
}

main().catch(err => {
  console.error('Fatal error in Stage 2 v2:', err)
  process.exit(1)
})
