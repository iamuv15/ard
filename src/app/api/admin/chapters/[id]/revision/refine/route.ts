import { NextRequest, NextResponse } from 'next/server'
import { checkAdminAuth } from '@/lib/adminAuth'
import { callGeminiJson } from '@/lib/geminiPool'
import {
  fetchRawQuestionsContext,
  formatLedgerFactsForPrompt,
  getOrMineChapterQuizLedger,
  selectRelevantLedgerFacts,
} from '@/lib/chapterQuizMiner'

export const maxDuration = 60
export const dynamic = 'force-dynamic'

type DraftPayload = {
  title: string
  subtitle?: string
  topic: string
  assetType: string
  keywords: string[]
  content: Record<string, unknown>
}

export async function POST(
  request: NextRequest,
  props: { params: Promise<{ id: string }> }
) {
  if (!(await checkAdminAuth())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const { id } = await props.params
    const chapterId = parseInt(id, 10)
    if (isNaN(chapterId)) {
      return NextResponse.json({ error: 'Invalid chapter ID' }, { status: 400 })
    }

    const body = await request.json()
    const mode = String(body.mode || 'INSTRUCTION').toUpperCase()
    const draft = body.draft as DraftPayload | undefined
    const instruction = String(body.instruction || '').trim()
    const lockStructure = body.lockStructure !== false

    if (!draft || !draft.content) {
      return NextResponse.json({ error: 'Current draft is required.' }, { status: 400 })
    }

    // Build query context from draft title, topic, headers, row keys, & instruction
    const tableContent = draft.content as {
      columns?: string[]
      rows?: string[][]
      mermaidCode?: string
    }
    const querySignals = [
      draft.title,
      draft.topic,
      ...(draft.keywords || []),
      ...(tableContent.columns || []),
      ...(tableContent.rows || []).map(r => r[0] || ''),
      instruction,
    ]
      .filter(Boolean)
      .join(' ')

    // Auto-sync chapter ledger if stale/missing so we have 100% chapter quiz coverage
    const ledger = await getOrMineChapterQuizLedger(chapterId)
    const { selectedFacts, matchedQuestionIds } = selectRelevantLedgerFacts(
      ledger.facts,
      querySignals,
      130
    )

    const fallbackKeywords = querySignals
      .toLowerCase()
      .split(/\W+/)
      .filter(w => w.length >= 3)
      .slice(0, 8)

    const rawMcqContext = await fetchRawQuestionsContext(
      chapterId,
      matchedQuestionIds,
      fallbackKeywords,
      65
    )

    const ledgerContext = formatLedgerFactsForPrompt(selectedFacts)

    // Mode 4: AUDIT_GAPS (returns uncovered quiz facts, missing rows, missing columns)
    if (mode === 'AUDIT_GAPS') {
      const auditPrompt = `You are a strict NABARD Grade A / ICAR Exam Completeness Auditor.
Compare the admin's CURRENT REVISION SHEET below against our Chapter Quiz Knowledge Ledger & Raw Quiz Questions.

CURRENT REVISION SHEET JSON:
${JSON.stringify(draft)}

CHAPTER QUIZ KNOWLEDGE LEDGER (mined from ${ledger.questionCount} chapter MCQs):
${ledgerContext}

RAW SUPPORTING MCQs FROM THIS CHAPTER:
${rawMcqContext}

TASK:
Identify specific gaps where tested quiz questions are NOT covered or only partially covered (e.g., missing alternate synonyms like "Boarling / Piglet", missing species/category rows, or missing high-yield columns).
Output STRICT JSON ONLY:
{
  "coverageSummary": "1-2 sentences quantifying what the current sheet covers well and what quiz gaps exist.",
  "missingColumns": [
    { "id": "mc_1", "columnName": "Suggested column header", "reason": "Why it's high-yield + quiz count", "questionCount": 3 }
  ],
  "missingRows": [
    { "id": "mr_1", "rowLabel": "Suggested row entity (Column 0 value)", "reason": "Tested facts/synonyms in quizzes", "questionCount": 2 }
  ],
  "missingFacts": [
    { "id": "mf_1", "title": "Short label (e.g. Boarling / Piglet synonym)", "detail": "Exact cell or addition to merge cleanly", "questionCount": 2 }
  ]
}`

      const { data } = await callGeminiJson({
        parts: [{ text: auditPrompt }],
        temperature: 0.15,
      })

      return NextResponse.json({
        mode: 'AUDIT_GAPS',
        audit: data,
        ledgerQuestionCount: ledger.questionCount,
      })
    }

    // Modes 1, 2, 3, and 5 modify/enrich the draft surgically
    let modeDirective = ''
    if (mode === 'ENRICH_SYNONYMS') {
      modeDirective = `MODE: ENRICH_SYNONYMS (100% LOCKED STRUCTURE)
- Do NOT add, remove, rename, or reorder ANY columns or rows. Exact same columns array and exact same row count/order!
- Check EVERY cell against the Chapter Quiz Knowledge Ledger and Raw MCQs below.
- Wherever an exam synonym, alternate ICAR/NABARD term, or dual unit is missing (for example, "Boarling" without "Piglet", or "Farrowing" without "Parturition" context, or missing acronyms), enrich that cell concisely (e.g., "**Boarling / Piglet**").
- Wrap critical/new key terms in **bold** so students notice them.`
    } else if (mode === 'FILL_BLANKS') {
      modeDirective = `MODE: FILL_EMPTY_CELLS_ONLY (100% PRESERVE EXISTING FILLED CELLS)
- Scan content.rows for any empty strings "" (blank cells in newly added rows or newly added columns).
- Populate ONLY those empty "" cells accurately using the Chapter Quiz Knowledge Ledger, Raw MCQs, and ICAR/NABARD reference facts.
- NEVER modify, rewrite, or delete any cell that already has non-empty text! Keep column headers and existing rows identical.`
    } else if (mode === 'FORMAT_POLISH') {
      modeDirective = `MODE: FORMAT_AND_POLISH_CELLS (100% LOCKED STRUCTURE)
- Do NOT add, remove, rename, or reorder ANY columns or rows. Exact same columns and rows!
- Strip ALL raw question ID citations (like "Q#1022", "+ Q#1132", "(Q#1129)", "[Q#1131]").
- Rewrite verbose run-on or parenthetical cell text into crisp, easy-to-skim points separated by "; " (e.g. "**6–8 months**; Optimal mating: **10–15 mos** (does); First kidding: **15–20 mos**").
- Preserve all facts, numbers, and **bold** highlights.`
    } else if (mode === 'APPLY_AUDIT_ITEMS') {
      const additions = body.auditAdditions as {
        columns?: Array<{ columnName: string; reason?: string }>
        rows?: Array<{ rowLabel: string; reason?: string }>
        facts?: Array<{ title: string; detail: string }>
      }
      modeDirective = `MODE: SURGICAL_MERGE_APPROVED_AUDIT_ITEMS (ZERO-DROP GUARANTEE)
- You MUST include EVERY SINGLE approved item below into the draft. Do NOT skip or omit ANY item:
  - Approved New Columns: ${JSON.stringify(additions?.columns || [])}
  - Approved New Rows: ${JSON.stringify(additions?.rows || [])}
  - Approved Facts / Keywords / Synonyms: ${JSON.stringify(additions?.facts || [])}
- CRITICAL COLUMN/ROW ALLOCATION RULE:
  - If an approved fact does NOT fit into the existing columns, you MUST create a new column (or new row) for it so the information is cleanly structured and visible.
  - Keep all existing untouched rows, columns, and cell wording intact.
  - Populate every newly added column/row cell concisely using the Ledger & Raw MCQs below, and wrap critical terms/numbers in **...** highlights.`
    } else {
      if (instruction.length < 2) {
        return NextResponse.json(
          { error: 'Please type a refinement instruction.' },
          { status: 400 }
        )
      }
      modeDirective = `MODE: ADMIN_INSTRUCTION (${lockStructure ? 'STRUCTURE LOCKED' : 'FLEXIBLE STRUCTURE'})
ADMIN INSTRUCTION:
"${instruction}"
${
  lockStructure
    ? '- STRICT STRUCTURE LOCK: Keep all existing column names and existing row entities in place unless the instruction explicitly asks to add a specific row or column. Do NOT drop or rewrite unrelated cells.'
    : '- Preserve valuable existing entries while executing the instruction cleanly.'
}`
    }

    const refinePrompt = `You are a surgical Quick Revision Sheet editor for NABARD Grade A / ICAR ARD exams.
You MUST modify the CURRENT DRAFT JSON precisely according to the directive below, grounded in the Chapter Quiz Knowledge Ledger & Raw MCQs.

${modeDirective}

RULES:
- NEVER include "Exam Trap", "Common Mistake", or long prose walls.
- NEVER include raw question IDs like "Q#1022", "+ Q#1132", or "(Q#1129)" inside table cells, keyTakeaway, or notes.
- Keep cells crisp (2-14 words). Preserve or apply **...** around high-priority bold terms/numbers in table cells, keyTakeaway, and notes (use <b>...</b> inside Mermaid labels).
- Keep the exact JSON schema:
{
  "changeSummary": "1 concise sentence listing exactly what changed (e.g. 'Enriched 5 cells with missing synonyms and added 2 rows')",
  "draft": {
    "title": "...",
    "subtitle": "...",
    "topic": "...",
    "assetType": "TABLE" | "COMPARISON" | "MATRIX" | "FLOWCHART",
    "keywords": ["..."],
    "content": { ... }
  }
}

CURRENT DRAFT JSON:
${JSON.stringify(draft)}

CHAPTER QUIZ KNOWLEDGE LEDGER (${selectedFacts.length} relevant facts from ${ledger.questionCount} chapter MCQs):
${ledgerContext}

RAW MATCHING MCQs (for exact wording & explanation verification):
${rawMcqContext}`

    const { data } = await callGeminiJson<{
      changeSummary?: string
      draft?: DraftPayload
    }>({
      parts: [{ text: refinePrompt }],
      temperature: 0.15,
    })

    if (!data?.draft) {
      return NextResponse.json(
        { error: 'AI returned an invalid draft structure.' },
        { status: 502 }
      )
    }

    return NextResponse.json({
      mode,
      changeSummary: data.changeSummary || 'Draft updated.',
      draft: data.draft,
    })
  } catch (error) {
    console.error('[admin/revision/refine] Error:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to refine draft' },
      { status: 500 }
    )
  }
}
