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
const MODEL = getArg('--model', 'gemini-3.8-flash')
const BATCH_SIZE = Math.min(Math.max(parseInt(getArg('--batch-size', '25'), 10) || 25, 5), 30)
const CONCURRENCY = Math.min(Math.max(parseInt(getArg('--concurrency', '3'), 10) || 3, 1), 6)
const RESET = args.includes('--reset')

const PYQ_PATH = path.join(process.cwd(), 'Notes', 'NABARD Grade A-ARD-All-Years.json')
const CHECKPOINT_PATH = path.join(process.cwd(), 'checkpoints', 'pyq_blueprint_checkpoint.json')
const FINAL_JSON_PATH = path.join(process.cwd(), 'checkpoints', 'pyq_blueprint_final.json')
const SUMMARY_MD_PATH = path.join(process.cwd(), 'checkpoints', 'pyq_blueprint_summary.md')

const PATTERN_TAXONOMY = [
  'Botanical / Scientific Name',
  'Causal Organism / Disease / Vector',
  'Vaccination / Treatment / Healthcare',
  'Breed Characteristics (Milk/Meat/Dual/Origin)',
  'Reproductive Physiology / Gestation / Lifecycle',
  'Feed / Fodder / Nutrition / Ration',
  'Dairy Science / Milk Composition / Processing',
  'Poultry Husbandry / Housing / Management',
  'Deficiency Symptoms / Physiological Disorder',
  'Optimum Temp / pH / Spacing / Seed Rate / Yield',
  'Chromosome Number / Ploidy / Genetics',
  'Propagation / Pruning / Training / Planting',
  'Soil Classification / Orders / Properties / Erosion',
  'Problematic Soils / Reclamation / Amendments',
  'Fertilizer Composition / Nutrient Content / Application',
  'Irrigation Method / Water Use / Scheduling / Drainage',
  'Seed Standards / Certification / Testing / Dormancy',
  'Crop Production / Top States / Exports / Macro Data',
  'Farm Machinery / Implements / Power / Engineering',
  'Agroforestry / Forestry / Silviculture / Ecology',
  'Fisheries / Aquaculture / Species / Culture Systems',
  'Agricultural Extension / Training / Adoption / ICT',
  'Government Scheme / Nodal Agency / Target / Year',
  'Census / Survey / Report / Current Affairs',
  'Definition / Terminology / Classification / Concept',
]

async function main() {
  const keys = getAllGeminiKeys()
  console.log(`=== Stage 1: NABARD 5-Year PYQ Blueprint Builder ===`)
  console.log(`Model: ${MODEL} | Keys: ${keys.length} (round-robin) | Batch: ${BATCH_SIZE} | Concurrency: ${CONCURRENCY} | Cooldown: 5s`)

  // Load Ardshala chapters dynamically so mapping matches DB 100%
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
  const chRes = await pool.query(`
    SELECT c.id, c.name, COUNT(q.id)::int AS qcount
    FROM "Chapter" c
    LEFT JOIN "Quiz" z ON z."chapterId" = c.id
    LEFT JOIN "Question" q ON q."quizId" = z.id AND q."isHidden" = false
    GROUP BY c.id, c.name
    ORDER BY c.id
  `)
  await pool.end()

  const chapters = chRes.rows
  const chapterNamesList = chapters.map(c => `- ID ${c.id}: ${c.name}`).join('\n')
  const chapterById = new Map(chapters.map(c => [c.id, c]))
  const chapterByNameLower = new Map(chapters.map(c => [c.name.toLowerCase(), c]))

  // Load PYQs
  const pyqData = JSON.parse(fs.readFileSync(PYQ_PATH, 'utf8'))
  const allPyqs = pyqData.questions || []
  console.log(`Loaded ${allPyqs.length} PYQs from ${path.basename(PYQ_PATH)} (Phase 1 & Phase 2 equal priority).`)

  // Load or initialize checkpoint
  let checkpoint = RESET
    ? { model: MODEL, analyzedById: {}, updatedAt: null }
    : loadCheckpoint(CHECKPOINT_PATH, { model: MODEL, analyzedById: {}, updatedAt: null })

  const pending = allPyqs.filter(q => !checkpoint.analyzedById[q.id])
  console.log(`Already analyzed: ${Object.keys(checkpoint.analyzedById).length} | Pending: ${pending.length}`)

  if (pending.length > 0) {
    const keyPool = new GeminiKeyPool(keys, { model: MODEL, cooldownMs: 5000 })
    const batches = []
    for (let i = 0; i < pending.length; i += BATCH_SIZE) {
      batches.push(pending.slice(i, i + BATCH_SIZE))
    }

    const startTime = Date.now()
    let completed = 0

    await runWithConcurrency(batches, CONCURRENCY, async (batch, batchIdx) => {
      const itemsText = batch
        .map(
          (q, i) => `
[PYQ_${i + 1}]
id: ${q.id}
year: ${q.year} | phase: ${q.phase}
question_text: ${q.question_text}
tested_dimension: ${q.tested_dimension || ''}
reusable_pattern: ${q.reusable_pattern || ''}
source_archetype: ${q.source_archetype || ''}
repeat_likelihood: ${q.repeat_likelihood || ''}`
        )
        .join('\n')

      const prompt = `Analyze these NABARD Grade A ARD Previous Year Questions (Phase 1 and Phase 2 carry EQUAL priority).
Map EVERY single PYQ to the closest Ardshala chapter from the list below, extract a clean canonical subtopic, and assign a reusable pattern category so we can later tag 4,000+ Ardshala MCQs (including proximity matches — e.g., if Strawberry scientific name was asked, the pattern is "Botanical / Scientific Name" so Pea scientific name gets matched too!).

ARDSHALA CHAPTERS (use exact chapterId and chapterName):
${chapterNamesList}

CANONICAL PATTERN CATEGORIES (pick the closest 1, or create a clear short one only if none fit):
${PATTERN_TAXONOMY.map(p => `- ${p}`).join('\n')}

RULES:
- Map EVERY PYQ id provided in the batch. Do not skip any.
- Canonical subtopic should be short, clean, and reusable for clustering (e.g., "Poultry Diseases", "Cattle & Buffalo Breeds", "Dairy Processing", "Sodic Soil Reclamation", "Micro Irrigation", "Livestock Census & Reports").
- If a PYQ is a government scheme, index, census, or current-affairs target, set "isSchemeOrCurrent": true.
- Provide a concise "coreConcept" (3-8 words) describing the specific concept tested.

Return strictly valid JSON:
{
  "results": [
    {
      "id": "exact uuid",
      "chapterId": 10,
      "chapterName": "Animal Husbandry",
      "subtopic": "Poultry Diseases",
      "patternCategory": "Causal Organism / Disease / Vector",
      "coreConcept": "Ranikhet disease causal agent",
      "reusablePattern": "short generalized rule for proximity matching",
      "isSchemeOrCurrent": false
    }
  ]
}

PYQs TO ANALYZE:
${itemsText}`

      const { parsed, keyNum } = await keyPool.callJson({
        systemPrompt: 'You are an expert NABARD Grade A ARD exam analyst building a syllabus and question-pattern blueprint.',
        userPrompt: prompt,
        temperature: 0.1,
      })

      const results = Array.isArray(parsed?.results) ? parsed.results : []
      let added = 0
      for (const r of results) {
        if (!r?.id) continue
        const orig = batch.find(b => b.id === r.id)
        if (!orig) continue

        let ch = chapterById.get(Number(r.chapterId))
        if (!ch && typeof r.chapterName === 'string') {
          ch = chapterByNameLower.get(r.chapterName.toLowerCase().trim())
        }
        if (!ch) ch = chapterById.get(22) || chapters[0] // Mixed Bank fallback

        checkpoint.analyzedById[orig.id] = {
          id: orig.id,
          year: orig.year,
          phase: orig.phase,
          question_text: orig.question_text,
          chapterId: ch.id,
          chapterName: ch.name,
          subtopic: String(r.subtopic || 'General').trim(),
          patternCategory: String(r.patternCategory || orig.tested_dimension || 'Definition / Terminology / Classification / Concept').trim(),
          coreConcept: String(r.coreConcept || '').trim(),
          reusablePattern: String(r.reusablePattern || orig.reusable_pattern || '').trim(),
          sourceArchetype: orig.source_archetype || '',
          repeatLikelihood: orig.repeat_likelihood || '',
          isSchemeOrCurrent: Boolean(r.isSchemeOrCurrent),
        }
        added++
      }

      completed += batch.length
      checkpoint.updatedAt = new Date().toISOString()
      saveCheckpoint(CHECKPOINT_PATH, checkpoint)

      console.log(
        renderProgressBar({
          done: completed,
          total: pending.length,
          startTime,
          extra: `Batch ${batchIdx + 1}/${batches.length} (+${added}/${batch.length}) | Key#${keyNum} | Retries: ${keyPool.retries} (429s: ${keyPool.rateLimits})`,
        })
      )
    })
  }

  // Check if any PYQs were omitted and report
  const analyzedItems = Object.values(checkpoint.analyzedById)
  const missingCount = allPyqs.length - analyzedItems.length
  if (missingCount > 0) {
    console.log(`WARNING: ${missingCount} PYQ(s) missing from checkpoint. Re-run without --reset to retry only missing items.`)
  }

  // Aggregate Two-Axis Blueprint
  const byChapter = {}
  const globalPatterns = {}

  for (const item of analyzedItems) {
    if (!byChapter[item.chapterId]) {
      const chMeta = chapterById.get(item.chapterId)
      byChapter[item.chapterId] = {
        chapterId: item.chapterId,
        chapterName: item.chapterName,
        ardshalaQuestions: chMeta?.qcount ?? 0,
        pyqCount: 0,
        years: new Set(),
        subtopics: {},
        patterns: {},
        pyqs: [],
      }
    }
    const ch = byChapter[item.chapterId]
    ch.pyqCount++
    ch.years.add(item.year)
    ch.pyqs.push({
      id: item.id,
      year: item.year,
      phase: item.phase,
      subtopic: item.subtopic,
      patternCategory: item.patternCategory,
      coreConcept: item.coreConcept,
      reusablePattern: item.reusablePattern,
      isSchemeOrCurrent: item.isSchemeOrCurrent,
      question_text: item.question_text,
    })

    // Subtopic rollup
    const subKey = item.subtopic
    if (!ch.subtopics[subKey]) {
      ch.subtopics[subKey] = {
        subtopic: subKey,
        count: 0,
        years: new Set(),
        patterns: new Set(),
        concepts: [],
      }
    }
    ch.subtopics[subKey].count++
    ch.subtopics[subKey].years.add(item.year)
    ch.subtopics[subKey].patterns.add(item.patternCategory)
    if (item.coreConcept && ch.subtopics[subKey].concepts.length < 8) {
      ch.subtopics[subKey].concepts.push(item.coreConcept)
    }

    // Chapter pattern rollup
    if (!ch.patterns[item.patternCategory]) {
      ch.patterns[item.patternCategory] = {
        patternCategory: item.patternCategory,
        count: 0,
        years: new Set(),
        samplePatterns: [],
      }
    }
    ch.patterns[item.patternCategory].count++
    ch.patterns[item.patternCategory].years.add(item.year)
    if (
      item.reusablePattern &&
      ch.patterns[item.patternCategory].samplePatterns.length < 5
    ) {
      ch.patterns[item.patternCategory].samplePatterns.push(item.reusablePattern)
    }

    // Global pattern rollup
    if (!globalPatterns[item.patternCategory]) {
      globalPatterns[item.patternCategory] = {
        patternCategory: item.patternCategory,
        count: 0,
        years: new Set(),
      }
    }
    globalPatterns[item.patternCategory].count++
    globalPatterns[item.patternCategory].years.add(item.year)
  }

  // Convert Sets to sorted arrays
  const chaptersOutput = Object.values(byChapter)
    .map(ch => ({
      chapterId: ch.chapterId,
      chapterName: ch.chapterName,
      ardshalaQuestions: ch.ardshalaQuestions,
      pyqCount: ch.pyqCount,
      years: Array.from(ch.years).sort(),
      subtopics: Object.values(ch.subtopics)
        .map(s => ({
          subtopic: s.subtopic,
          count: s.count,
          years: Array.from(s.years).sort(),
          patterns: Array.from(s.patterns),
          concepts: s.concepts,
        }))
        .sort((a, b) => b.count - a.count),
      patterns: Object.values(ch.patterns)
        .map(p => ({
          patternCategory: p.patternCategory,
          count: p.count,
          years: Array.from(p.years).sort(),
          samplePatterns: p.samplePatterns,
        }))
        .sort((a, b) => b.count - a.count),
      pyqs: ch.pyqs.sort((a, b) => b.year - a.year),
    }))
    .sort((a, b) => b.pyqCount - a.pyqCount)

  const globalPatternsOutput = Object.values(globalPatterns)
    .map(p => ({
      patternCategory: p.patternCategory,
      count: p.count,
      years: Array.from(p.years).sort(),
    }))
    .sort((a, b) => b.count - a.count)

  const blueprint = {
    generatedAt: new Date().toISOString(),
    model: MODEL,
    sourceFile: path.basename(PYQ_PATH),
    phaseWeighting: 'equal',
    totalPyqs: allPyqs.length,
    analyzedPyqs: analyzedItems.length,
    chapters: chaptersOutput,
    globalPatterns: globalPatternsOutput,
  }

  saveCheckpoint(FINAL_JSON_PATH, blueprint)

  // Write readable Admin Summary Markdown
  let md = `# NABARD Grade A ARD — 5-Year PYQ Blueprint (2021–2025)\n\n`
  md += `- **Model:** \`${MODEL}\`\n`
  md += `- **PYQs Analyzed:** ${analyzedItems.length} / ${allPyqs.length} (Phase 1 & Phase 2 equal priority)\n`
  md += `- **Generated:** ${blueprint.generatedAt}\n\n`

  md += `## Chapter Weightage Map\n\n`
  md += `| Rank | Chapter | PYQ Hits (5 yrs) | Years | Ardshala Qs |\n`
  md += `| --- | --- | --- | --- | --- |\n`
  chaptersOutput.forEach((ch, idx) => {
    md += `| ${idx + 1} | **${ch.chapterName}** (ID ${ch.chapterId}) | ${ch.pyqCount} | ${ch.years.join(', ')} | ${ch.ardshalaQuestions} |\n`
  })

  md += `\n## Top Global Question Patterns\n\n`
  md += `| Pattern Category | PYQ Hits | Years |\n`
  md += `| --- | --- | --- |\n`
  for (const p of globalPatternsOutput.slice(0, 20)) {
    md += `| ${p.patternCategory} | ${p.count} | ${p.years.join(', ')} |\n`
  }

  const ah = chaptersOutput.find(c => c.chapterId === 10)
  if (ah) {
    md += `\n## Spotlight: Animal Husbandry (ID 10)\n\n`
    md += `- **PYQ Hits:** ${ah.pyqCount} across ${ah.years.join(', ')} | **Ardshala Qs:** ${ah.ardshalaQuestions}\n\n`
    md += `### Top Subtopics\n\n`
    md += `| Subtopic | Hits | Years | Sample Concepts |\n`
    md += `| --- | --- | --- | --- |\n`
    for (const s of ah.subtopics) {
      md += `| ${s.subtopic} | ${s.count} | ${s.years.join(', ')} | ${s.concepts.slice(0, 4).join('; ')} |\n`
    }
    md += `\n### Top Patterns\n\n`
    md += `| Pattern | Hits | Years |\n`
    md += `| --- | --- | --- |\n`
    for (const p of ah.patterns) {
      md += `| ${p.patternCategory} | ${p.count} | ${p.years.join(', ')} |\n`
    }
  }

  fs.writeFileSync(SUMMARY_MD_PATH, md, 'utf8')
  console.log(`\n=== STAGE 1 COMPLETE ===`)
  console.log(`Blueprint JSON: ${FINAL_JSON_PATH}`)
  console.log(`Summary Report: ${SUMMARY_MD_PATH}`)
}

main().catch(err => {
  console.error('Fatal error in Stage 1:', err)
  process.exit(1)
})
