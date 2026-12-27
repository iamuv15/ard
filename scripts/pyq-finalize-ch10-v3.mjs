import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { loadEnvFile, saveCheckpoint } from './pyq-lib.mjs'

loadEnvFile()
const require = createRequire(import.meta.url)
const pg = require('pg')

const CHAPTER_ID = 10
const V2_RESULTS_PATH = path.join(process.cwd(), 'checkpoints', 'pyq_tag_ch10_v2_results.json')
const V3_RESULTS_PATH = path.join(process.cwd(), 'checkpoints', 'pyq_tag_ch10_v3_results.json')
const V3_REPORT_PATH = path.join(process.cwd(), 'checkpoints', 'pyq_tag_ch10_v3_report.md')

// Curated Evergreen Core Basics whitelist for Animal Husbandry (Chapter 10).
// Any question matching one of these foundational exam topics gets a guaranteed floor
// of MUST_DO (best 1 representative per fact) or HIGH_YIELD (secondary variations) —
// NEVER dropped into OPTIONAL, even if not asked in the last 5 years of PYQs.
const EVERGREEN_RULES = [
  {
    name: 'NABARD / Flagship Scheme / Census',
    re: /\b(nabard|bankable project|national livestock mission|\bnlm\b|rashtriya gokul|livestock census|per capita (?:milk|egg|meat)|top milk producing|share in global milk|gva|operation flood|white revolution)\b/i,
    preferMustDo: true,
  },
  {
    name: 'Gestation Period (Major Livestock)',
    re: /\bgestation\b.*\b(cow|cattle|buffalo|sheep|ewe|goat|doe|pig|swine|sow)\b|\b(cow|cattle|buffalo|sheep|ewe|goat|doe|pig|swine|sow)\b.*\bgestation\b|\bgestation period\b/i,
    preferMustDo: true,
  },
  {
    name: 'Estrous Cycle & Heat Period (Major Livestock)',
    re: /\b(o?estr(?:us|ous)\s*(?:\([^)]*\)\s*)?(?:cycle|period|duration)|heat\s*period|duration\s*of\s*o?estr(?:us|ous)|duration\s*of\s*heat|length\s*of\s*(?:the\s*)?o?estr(?:us|ous))\b/i,
    excludeRe: /\b(camel|mare|horse|bitch|dog|cat|rabbit)\b/i,
    preferMustDo: true,
  },
  {
    name: 'Lactation, Dry Period & Colostrum Basics',
    re: /\b(colostrum|dry\s*period|lactation\s*(?:length|period|curve)|milk\s*let[\s-]*down|oxytocin|galactopoiesis|pasteuriz|homogeniz|solid\s*not\s*fat|\bsnf\b)\b/i,
    preferMustDo: true,
  },
  {
    name: 'Major Livestock Nomenclature',
    re: /\b(parturition|farrowing|kidding|lambing|calving|castration|castrated|teaser\s*bull|heifer|weaning|wallowing|colostrum)\b/i,
    excludeRe: /\b(camel|horse|mare|dog|bitch|rabbit)\b/i,
    preferMustDo: true,
  },
  {
    name: 'Major Livestock & Poultry Diseases',
    re: /\b(ranikhet|newcastle|fmd|foot and mouth|haemorrhagic septicaemia|hemorrhagic septicemia|\bhs\b|black quarter|\bbq\b|anthrax|marek|coccidiosis|cowpox|mastitis|brucellosis|\bppr\b|rinderpest|gumboro|avian influenza|bird flu|fowl cholera|milk fever|bloat|tympany)\b/i,
    preferMustDo: true,
  },
  {
    name: 'Iconic Breeds (Cattle/Buffalo/Goat/Sheep/Poultry)',
    re: /\b(murrah|jaffarabadi|surti|mehsana|bhadawari|nili[\s-]*ravi|gir|sahiwal|red sindhi|tharparkar|kankrej|ongole|deoni|hallikar|amritmahal|dangi|bhagnari|holstein friesian|\bhf\b|jersey|jamunapari|barbari|beetal|sirohi|black bengal|nellore|merino|white leghorn|rhode island red|aseel|kadaknath)\b/i,
    preferMustDo: false, // keeps existing MUST_DO if already promoted, else floors at HIGH_YIELD
  },
  {
    name: 'Poultry Management Core Basics',
    re: /\b(broiler|layer|brooding|battery cage|deep litter|incubation period|turning of eggs|candling|debeaking|moulting)\b/i,
    preferMustDo: false,
  },
]

function matchEvergreen(text) {
  for (const rule of EVERGREEN_RULES) {
    if (rule.re.test(text) && !(rule.excludeRe && rule.excludeRe.test(text))) {
      return rule
    }
  }
  return null
}

function tierToDb(tier) {
  if (tier === 'Must Do') return 'MUST_DO'
  if (tier === 'High Yield') return 'HIGH_YIELD'
  return 'OPTIONAL'
}

function dbToLabel(t) {
  if (t === 'MUST_DO') return 'Must Do'
  if (t === 'HIGH_YIELD') return 'High Yield'
  return 'Optional'
}

function scoreRepresentative(item) {
  let s = 0
  if (item.matchType === 'EXACT_REPEATED') s += 50
  else if (item.matchType === 'EVERGREEN_CORE') s += 40
  else if (item.matchType === 'HOT_SUBTOPIC_AND_PATTERN') s += 30
  if (item.confidence === 'HIGH') s += 20
  else if (item.confidence === 'MEDIUM') s += 10
  s += (item.matchedPyqYears?.length || 0) * 8
  if (/list\s*i|match\s+the\s+following/i.test(item.fullText || '')) s += 12
  return s
}

async function main() {
  if (!fs.existsSync(V2_RESULTS_PATH)) {
    throw new Error(`Missing ${V2_RESULTS_PATH}. Run pyq-tag-chapter-v2.mjs first.`)
  }
  const v2 = JSON.parse(fs.readFileSync(V2_RESULTS_PATH, 'utf8'))

  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })

  // 1. Safe additive DDL (never drops or alters existing data)
  console.log('Ensuring QuestionPriority table and Question.questionLayout column exist...')
  await pool.query(`ALTER TABLE "Question" ADD COLUMN IF NOT EXISTS "questionLayout" JSONB;`)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS "QuestionPriority" (
      "id" SERIAL PRIMARY KEY,
      "questionId" INTEGER NOT NULL UNIQUE REFERENCES "Question"("id") ON DELETE CASCADE,
      "chapterId" INTEGER NOT NULL,
      "tier" TEXT NOT NULL,
      "subtopic" TEXT NOT NULL,
      "coreFactKey" TEXT NOT NULL,
      "matchType" TEXT NOT NULL,
      "matchedPyqYears" INTEGER[] NOT NULL DEFAULT ARRAY[]::INTEGER[],
      "reason" TEXT NOT NULL,
      "isEvergreen" BOOLEAN NOT NULL DEFAULT false,
      "isAdminOverride" BOOLEAN NOT NULL DEFAULT false,
      "confidence" TEXT NOT NULL DEFAULT 'HIGH',
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `)
  await pool.query(`CREATE INDEX IF NOT EXISTS "QuestionPriority_chapterId_tier_idx" ON "QuestionPriority"("chapterId", "tier");`)
  await pool.query(`CREATE INDEX IF NOT EXISTS "QuestionPriority_chapterId_subtopic_idx" ON "QuestionPriority"("chapterId", "subtopic");`)
  console.log('DDL ready.')

  // Load full questionText for accurate Evergreen matching
  const qRes = await pool.query(`
    SELECT q.id, q."questionText"
    FROM "Question" q
    JOIN "Quiz" z ON z.id = q."quizId"
    WHERE z."chapterId" = $1 AND q."isHidden" = false
  `, [CHAPTER_ID])
  const fullTextById = new Map(qRes.rows.map(r => [r.id, r.questionText || '']))

  // 2. Build 3-tier v3 set (NO Skip — Skip shifts to Optional, Evergreen protected)
  let shiftedFromSkip = 0
  let evergreenPromoted = 0

  const items = v2.questions.map(q => {
    const fullText = fullTextById.get(q.id) || q.questionSnippet || ''
    const evergreenRule = matchEvergreen(`${fullText} ${q.coreFactKey || ''}`)

    let tier = q.priorityTier === 'Skip' ? 'Optional' : q.priorityTier
    if (q.priorityTier === 'Skip') shiftedFromSkip++

    let matchType = q.matchType === 'OFF_PATTERN' ? 'RARE_ONCE' : q.matchType
    let reason = q.priorityReason || ''
    let isEvergreen = false

    if (evergreenRule) {
      isEvergreen = true
      if (tier === 'Optional') {
        tier = evergreenRule.preferMustDo ? 'Must Do' : 'High Yield'
        matchType = 'EVERGREEN_CORE'
        reason = `Evergreen core basic (${evergreenRule.name}). ${reason}`.trim()
        evergreenPromoted++
      } else if (evergreenRule.preferMustDo && tier === 'High Yield' && !q.demotedFrom) {
        // Check if it was specifically one of the missed reproductive/NABARD staples
        if (/\b(nabard|bankable project|o?estr(?:us|ous)\s*(?:\([^)]*\)\s*)?(?:cycle|period|duration)|heat\s*period|duration\s*of\s*heat|dry\s*period|lactation\s*(?:length|period))\b/i.test(fullText)) {
          tier = 'Must Do'
          matchType = 'EVERGREEN_CORE'
          reason = `Evergreen core basic (${evergreenRule.name}). ${reason}`.trim()
          evergreenPromoted++
        }
      }
    }

    return {
      ...q,
      fullText,
      tier: tierToDb(tier),
      matchType,
      reason,
      isEvergreen,
    }
  })

  // 3. Deduplicate MUST_DO by coreFactKey (keep best 1 representative per atomic fact in MUST_DO)
  const mustDoByFact = {}
  for (const item of items) {
    if (item.tier === 'MUST_DO') {
      const k = item.coreFactKey || `q-${item.id}`
      if (!mustDoByFact[k]) mustDoByFact[k] = []
      mustDoByFact[k].push(item)
    }
  }

  let dedupedToHighYield = 0
  let dedupedToOptional = 0
  for (const [factKey, group] of Object.entries(mustDoByFact)) {
    if (group.length <= 1) continue
    group.sort((a, b) => scoreRepresentative(b) - scoreRepresentative(a))
    for (let i = 1; i < group.length; i++) {
      const it = group[i]
      if (i <= 2 || it.isEvergreen) {
        it.tier = 'HIGH_YIELD'
        if (it.matchType !== 'EVERGREEN_CORE') it.matchType = 'SECONDARY_VARIATION'
        it.reason = `${it.reason} [Additional angle of '${factKey}']`.trim()
        dedupedToHighYield++
      } else {
        it.tier = 'OPTIONAL'
        it.matchType = 'SECONDARY_VARIATION'
        it.reason = `${it.reason} [Extra variation of '${factKey}']`.trim()
        dedupedToOptional++
      }
    }
  }

  // 4. Fast batched multi-row upsert into QuestionPriority (takes ~1 second!)
  console.log(`Upserting ${items.length} rows into QuestionPriority in batches of 100...`)
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const BATCH = 100
    for (let i = 0; i < items.length; i += BATCH) {
      const slice = items.slice(i, i + BATCH)
      const values = []
      const placeholders = slice.map((it, idx) => {
        const base = idx * 10
        values.push(
          it.id,
          CHAPTER_ID,
          it.tier,
          it.matchedSubtopic || 'General',
          it.coreFactKey || `q-${it.id}`,
          it.matchType || 'RARE_ONCE',
          Array.isArray(it.matchedPyqYears) ? it.matchedPyqYears : [],
          it.reason || '',
          Boolean(it.isEvergreen),
          it.confidence || 'HIGH'
        )
        return `($${base + 1},$${base + 2},$${base + 3},$${base + 4},$${base + 5},$${base + 6},$${base + 7}::integer[],$${base + 8},$${base + 9},false,$${base + 10},CURRENT_TIMESTAMP)`
      })
      await client.query(
        `
        INSERT INTO "QuestionPriority" (
          "questionId", "chapterId", "tier", "subtopic", "coreFactKey",
          "matchType", "matchedPyqYears", "reason", "isEvergreen",
          "isAdminOverride", "confidence", "updatedAt"
        ) VALUES ${placeholders.join(',')}
        ON CONFLICT ("questionId") DO UPDATE SET
          "chapterId" = EXCLUDED."chapterId",
          "tier" = EXCLUDED."tier",
          "subtopic" = EXCLUDED."subtopic",
          "coreFactKey" = EXCLUDED."coreFactKey",
          "matchType" = EXCLUDED."matchType",
          "matchedPyqYears" = EXCLUDED."matchedPyqYears",
          "reason" = EXCLUDED."reason",
          "isEvergreen" = EXCLUDED."isEvergreen",
          "confidence" = EXCLUDED."confidence",
          "updatedAt" = CURRENT_TIMESTAMP
        WHERE "QuestionPriority"."isAdminOverride" = false
        `,
        values
      )
    }
    await client.query('COMMIT')
  } catch (err) {
    await client.query('ROLLBACK')
    throw err
  } finally {
    client.release()
  }
  await pool.end()

  // Compute summary stats
  const counts = { MUST_DO: 0, HIGH_YIELD: 0, OPTIONAL: 0 }
  let evergreenCount = 0
  const bySubtopic = {}
  for (const it of items) {
    counts[it.tier] = (counts[it.tier] || 0) + 1
    if (it.isEvergreen) evergreenCount++
    if (!bySubtopic[it.matchedSubtopic]) {
      bySubtopic[it.matchedSubtopic] = { total: 0, MUST_DO: 0, HIGH_YIELD: 0, OPTIONAL: 0 }
    }
    bySubtopic[it.matchedSubtopic].total++
    bySubtopic[it.matchedSubtopic][it.tier]++
  }

  // Verify Q#4343 (NABARD Bankable Project) and key reproductive basics
  const checkIds = [1052, 1053, 1069, 1107, 1138, 4343]
  const spotChecks = checkIds
    .map(id => items.find(i => i.id === id))
    .filter(Boolean)
    .map(i => ({ id: i.id, tier: dbToLabel(i.tier), evergreen: i.isEvergreen, snippet: i.questionSnippet }))

  saveCheckpoint(V3_RESULTS_PATH, {
    generatedAt: new Date().toISOString(),
    chapterId: CHAPTER_ID,
    chapterName: 'Animal Husbandry',
    totalQuestions: items.length,
    counts,
    evergreenCount,
    shiftedFromSkip,
    evergreenPromoted,
    dedupedToHighYield,
    dedupedToOptional,
    bySubtopic,
    spotChecks,
    gaps: v2.gaps || [],
  })

  let md = `# Last Minute Practice — Animal Husbandry (v3 Final, 3 Tiers + Evergreen)\n\n`
  md += `- **Total Questions Published to DB:** ${items.length}\n`
  md += `- **Evergreen Core Basics Protected:** ${evergreenCount}\n`
  md += `- **Promoted by Evergreen Whitelist:** ${evergreenPromoted}\n`
  md += `- **Previous \`Skip\` shifted to \`Optional\` (or promoted):** ${shiftedFromSkip}\n`
  md += `- **Deduplicated from Must Do:** ${dedupedToHighYield} → High Yield, ${dedupedToOptional} → Optional\n\n`

  md += `## Final 3-Tier Distribution\n\n`
  md += `| Tier | Count | Share |\n| --- | ---: | ---: |\n`
  for (const t of ['MUST_DO', 'HIGH_YIELD', 'OPTIONAL']) {
    md += `| **${dbToLabel(t)}** | ${counts[t]} | ${((counts[t] / items.length) * 100).toFixed(1)}% |\n`
  }
  const coreTotal = counts.MUST_DO + counts.HIGH_YIELD
  md += `| *Must Do + High Yield (Holistic)* | *${coreTotal}* | *${((coreTotal / items.length) * 100).toFixed(1)}%* |\n\n`

  md += `## Spot-Checks (Previously Missed Basics)\n\n`
  for (const s of spotChecks) {
    md += `- **Q#${s.id}** → **${s.tier}** (Evergreen: ${s.evergreen ? 'Yes' : 'No'}): *${s.snippet}...*\n`
  }

  fs.writeFileSync(V3_REPORT_PATH, md, 'utf8')
  console.log(`\n=== v3 FINALIZED & SAVED TO SUPABASE ===`)
  console.log(`MUST_DO=${counts.MUST_DO} | HIGH_YIELD=${counts.HIGH_YIELD} | OPTIONAL=${counts.OPTIONAL} | Holistic(MD+HY)=${coreTotal}/${items.length}`)
  console.log(`Spot-checks:`)
  for (const s of spotChecks) console.log(`  Q#${s.id} -> ${s.tier} (evergreen=${s.evergreen})`)
  console.log(`Report: ${V3_REPORT_PATH}`)
}

main().catch(err => {
  console.error('Fatal error in v3 finalizer:', err)
  process.exit(1)
})
