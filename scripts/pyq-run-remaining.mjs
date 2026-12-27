import fs from 'node:fs'
import path from 'node:path'
import { execSync } from 'node:child_process'

// Remaining 11 chapters ordered by 5-year PYQ weightage (highest first)
const REMAINING_CHAPTER_IDS = [8, 22, 9, 13, 18, 21, 20, 15, 19, 7, 14]
const ALL_CHAPTER_IDS = [10, 17, 11, 16, 12, ...REMAINING_CHAPTER_IDS]

for (let i = 0; i < REMAINING_CHAPTER_IDS.length; i++) {
  const cid = REMAINING_CHAPTER_IDS[i]
  console.log(`\n================================================================`)
  console.log(`  [${i + 1}/${REMAINING_CHAPTER_IDS.length}] Running Chapter ID ${cid}...`)
  console.log(`================================================================`)
  execSync(
    `node scripts/pyq-run-chapter-v3.mjs --chapter-id ${cid} --model gemini-3.5-flash-lite --batch-size 25 --concurrency 3`,
    { stdio: 'inherit' }
  )
}

// Build Master 16-Chapter Summary & Admin Content Gap Report
let totalQs = 0
let totalMD = 0
let totalHY = 0
let totalOP = 0
const chapterRows = []
const allGaps = []

for (const cid of ALL_CHAPTER_IDS) {
  const file = path.join(process.cwd(), 'checkpoints', `pyq_tag_ch${cid}_v3_results.json`)
  if (!fs.existsSync(file)) continue
  const d = JSON.parse(fs.readFileSync(file, 'utf8'))
  const md = d.counts?.MUST_DO || 0
  const hy = d.counts?.HIGH_YIELD || 0
  const op = d.counts?.OPTIONAL || 0
  totalQs += md + hy + op
  totalMD += md
  totalHY += hy
  totalOP += op
  chapterRows.push({
    id: cid,
    name: d.chapterName,
    total: md + hy + op,
    md,
    hy,
    op,
    evergreen: d.evergreenCount || 0,
    gapCount: (d.gaps || []).filter(g => g.status !== 'Well Covered').length,
  })
  for (const g of d.gaps || []) {
    if (g.status !== 'Well Covered') {
      allGaps.push({ chapter: d.chapterName, chapterId: cid, ...g })
    }
  }
}

allGaps.sort((a, b) => {
  const sev = { 'CRITICAL GAP': 0, 'UNDER-COVERED': 1, MISSING: 2 }
  return (sev[a.status] ?? 9) - (sev[b.status] ?? 9) || b.pyqHits - a.pyqHits
})

let mdOut = `# Ardshala Last Minute Practice — Master 16-Chapter Summary\n\n`
mdOut += `- **Generated:** ${new Date().toISOString()}\n`
mdOut += `- **Chapters Live:** ${chapterRows.length} / 16\n`
mdOut += `- **Total Prioritized Questions:** **${totalQs}**\n`
mdOut += `- **Must Do:** ${totalMD} (${((totalMD / totalQs) * 100).toFixed(1)}%)\n`
mdOut += `- **High Yield:** ${totalHY} (${((totalHY / totalQs) * 100).toFixed(1)}%)\n`
mdOut += `- **Must Do + High Yield (Holistic):** ${totalMD + totalHY} (${(((totalMD + totalHY) / totalQs) * 100).toFixed(1)}%)\n`
mdOut += `- **Optional:** ${totalOP} (${((totalOP / totalQs) * 100).toFixed(1)}%)\n\n`

mdOut += `## Chapter Breakdown\n\n`
mdOut += `| Chapter | Total Qs | Must Do | High Yield | Optional | Evergreen | Gaps |\n`
mdOut += `| --- | ---: | ---: | ---: | ---: | ---: | ---: |\n`
for (const r of chapterRows) {
  mdOut += `| **${r.name}** (ID ${r.id}) | ${r.total} | ${r.md} | ${r.hy} | ${r.op} | ${r.evergreen} | ${r.gapCount} |\n`
}

mdOut += `\n## Admin-Only Master Content Gap Report (${allGaps.length} gaps flagged)\n\n`
mdOut += `| Chapter | Subtopic | PYQ Hits | Years | Ardshala Qs | Status |\n`
mdOut += `| --- | --- | ---: | --- | ---: | --- |\n`
for (const g of allGaps) {
  mdOut += `| ${g.chapter} | ${g.subtopic} | ${g.pyqHits} | ${(g.pyqYears || []).join(', ')} | ${g.ardshalaTotal} | **${g.status}** |\n`
}

const outPath = path.join(process.cwd(), 'checkpoints', 'pyq_master_summary.md')
fs.writeFileSync(outPath, mdOut, 'utf8')
console.log(`\n=== ALL 16 CHAPTERS COMPLETE ===`)
console.log(`Total live: ${totalQs} (MD=${totalMD}, HY=${totalHY}, OP=${totalOP}) | Gaps=${allGaps.length}`)
console.log(`Master report: ${outPath}`)
