import { NextRequest, NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { checkAdminAuth } from '@/lib/adminAuth'
import { callGeminiJson } from '@/lib/geminiPool'

export const maxDuration = 60
export const dynamic = 'force-dynamic'

const BATCH_SIZE = 20

function summarizeExistingSheets(
  sheets: Array<{
    id: number
    title: string
    topic: string
    assetType: string
    payloadJson: unknown
  }>
): string {
  if (sheets.length === 0) return 'No existing master tables/flowcharts yet.'
  return sheets
    .map(s => {
      const p = (s.payloadJson as Record<string, unknown>) || {}
      if (Array.isArray(p.columns) && Array.isArray(p.rows)) {
        const cols = (p.columns as string[]).join(' | ')
        const rowKeys = (p.rows as string[][])
          .slice(0, 35)
          .map(r => r[0] || '')
          .filter(Boolean)
          .join(', ')
        return `[Sheet #${s.id} • ${s.assetType}] "${s.title}" (Topic: ${s.topic})\n  Columns: ${cols}\n  Row Entities: ${rowKeys}`
      }
      return `[Sheet #${s.id} • ${s.assetType}] "${s.title}" (Topic: ${s.topic}) — Flowchart/Diagram`
    })
    .join('\n\n')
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
    const action = String(body.action || 'PREPARE').toUpperCase()

    // ACTION 1: Split ALL chapter MCQs into 20-question batches
    if (action === 'PREPARE') {
      const [allQuestions, existingCount] = await Promise.all([
        prisma.question.findMany({
          where: { quiz: { chapterId } },
          orderBy: [{ quiz: { order: 'asc' } }, { id: 'asc' }],
          select: { id: true },
        }),
        prisma.chapterRevisionAsset.count({ where: { chapterId } }),
      ])

      const ids = allQuestions.map(q => q.id)
      const batches: number[][] = []
      for (let i = 0; i < ids.length; i += BATCH_SIZE) {
        batches.push(ids.slice(i, i + BATCH_SIZE))
      }

      return NextResponse.json({
        totalQuestions: ids.length,
        totalExistingSheets: existingCount,
        batchSize: BATCH_SIZE,
        batches,
      })
    }

    // ACTION 2: Scan ONE 20-question batch against ALL existing master sheets
    if (action === 'SCAN_BATCH') {
      const questionIds: number[] = Array.isArray(body.questionIds)
        ? body.questionIds
            .map((x: unknown) => Number(x))
            .filter((n: number) => Number.isInteger(n))
        : []

      if (questionIds.length === 0) {
        return NextResponse.json({ uncoveredFacts: [] })
      }

      const [questions, sheets] = await Promise.all([
        prisma.question.findMany({
          where: { quiz: { chapterId }, id: { in: questionIds } },
          select: {
            id: true,
            topic: true,
            questionText: true,
            optionA: true,
            optionB: true,
            optionC: true,
            optionD: true,
            optionE: true,
            correctAnswer: true,
            explanation: true,
            quiz: { select: { name: true } },
          },
        }),
        prisma.chapterRevisionAsset.findMany({
          where: { chapterId },
          orderBy: [{ order: 'asc' }, { id: 'asc' }],
          select: {
            id: true,
            title: true,
            topic: true,
            assetType: true,
            payloadJson: true,
          },
        }),
      ])

      const fullMcqsBlock = questions
        .map(q => {
          const opts = [
            `A) ${q.optionA}`,
            `B) ${q.optionB}`,
            `C) ${q.optionC}`,
            `D) ${q.optionD}`,
            q.optionE ? `E) ${q.optionE}` : null,
          ]
            .filter(Boolean)
            .join(' | ')
          return `Q#${q.id} [${q.topic || q.quiz.name}]
Question: ${q.questionText}
Options: ${opts}
Correct: ${q.correctAnswer}
Explanation: ${q.explanation || 'None'}`
        })
        .join('\n---\n')

      const scanPrompt = `You are a NABARD Grade A / ICAR ARD Chapter-Wide Knowledge Auditor.
Inspect EVERY SINGLE MCQ in this 20-question batch (stem, all options A-E, correct answer, and full explanation) and compare it against ALL EXISTING MASTER SHEETS in this chapter.

EXISTING MASTER SHEETS IN THIS CHAPTER:
${summarizeExistingSheets(sheets)}

MCQs IN THIS BATCH (${questions.length} full questions):
${fullMcqsBlock}

TASK:
Extract ONLY important exam facts, synonyms (e.g. "Boarling / Piglet"), numeric thresholds, breeds, or concepts tested in these 20 MCQs that are MISSING from ALL existing master sheets above.
For each uncovered fact, suggest the best placement tier:
- "EXISTING_TABLE": Fits into one of the existing sheets above (by adding a row, adding a column, or enriching a cell).
- "NEW_TABLE": Needs a new dedicated table (not covered by any existing sheet).
- "IMPORTANT_FACTS": Small, atomic standalone fact (e.g., a pioneer, institute year, single trivia metric) that belongs in "Important Facts to Remember" at the end of the chapter.

Output STRICT JSON ONLY:
{
  "uncoveredFacts": [
    {
      "title": "Short 3-7 word fact/keyword title",
      "detail": "Exact crisp fact, value, or synonym + Q# citation (e.g. Q#142)",
      "suggestedTier": "EXISTING_TABLE" | "NEW_TABLE" | "IMPORTANT_FACTS",
      "targetSheetTitle": "Exact title of matching existing sheet if EXISTING_TABLE, else empty string",
      "questionIds": [142]
    }
  ]
}`

      const { data } = await callGeminiJson<{
        uncoveredFacts?: Array<{
          title?: string
          detail?: string
          suggestedTier?: string
          targetSheetTitle?: string
          questionIds?: number[]
        }>
      }>({
        parts: [{ text: scanPrompt }],
        temperature: 0.1,
      })

      return NextResponse.json({
        uncoveredFacts: Array.isArray(data.uncoveredFacts) ? data.uncoveredFacts : [],
      })
    }

    // ACTION 3: Route & Persist a small chunk (5-8 items) of admin-approved facts into Tier 1 / Tier 2 / Tier 3
    if (action === 'ROUTE_BATCH') {
      const approvedFacts = Array.isArray(body.approvedFacts) ? body.approvedFacts : []
      if (approvedFacts.length === 0) {
        return NextResponse.json({ actionsTaken: [] })
      }

      const [chapter, sheets] = await Promise.all([
        prisma.chapter.findUnique({
          where: { id: chapterId },
          select: { id: true, name: true },
        }),
        prisma.chapterRevisionAsset.findMany({
          where: { chapterId },
          orderBy: [{ order: 'asc' }, { id: 'asc' }],
        }),
      ])

      if (!chapter) {
        return NextResponse.json({ error: 'Chapter not found' }, { status: 404 })
      }

      const fullSheetsContext = sheets.map(s => ({
        id: s.id,
        title: s.title,
        topic: s.topic,
        assetType: s.assetType,
        payloadJson: s.payloadJson,
      }))

      const routePrompt = `You are a surgical Quick Revision Architect for "${chapter.name}".
The admin has approved ${approvedFacts.length} important facts to be placed into the chapter's revision sheets.
You MUST place EVERY SINGLE ONE of these ${approvedFacts.length} approved facts—do NOT drop or skip any!

APPROVED FACTS TO PLACE:
${JSON.stringify(approvedFacts, null, 2)}

ALL EXISTING MASTER SHEETS IN "${chapter.name}":
${JSON.stringify(fullSheetsContext)}

ROUTING RULES (3 Tiers):
1. **updatesToExisting (Tier 1)**: If a fact fits an existing TABLE/COMPARISON/MATRIX sheet, update that sheet's \`payloadJson\` cleanly:
   - You MUST add a **new column** (and populate it for existing rows) OR a **new row** if the fact introduces a new attribute/entity that doesn't fit existing columns!
   - Keep all existing untouched rows/columns intact. Wrap critical terms/numbers in \`**bold**\`.
- NEVER include raw question IDs (like "Q#1022", "+ Q#1132", or "(Q#1129)") inside \`payloadJson\` cells or \`importantFacts\`.
2. **newTables (Tier 2)**: If approved facts do NOT fit any existing master sheet AND form a structured topic, create a crisp new TABLE/COMPARISON/MATRIX sheet (include related exam facts so the table is rich, without duplicating anything already in existing master sheets).
3. **importantFacts (Tier 3)**: If an approved fact is small and atomic (cannot have its own table and doesn't fit an existing table), route it to \`importantFacts\` for the end-of-chapter **"Important Facts to Remember"** list!

Output STRICT JSON ONLY:
{
  "updatesToExisting": [
    {
      "sheetId": 123,
      "changeSummary": "1-sentence summary of rows/columns/cells added",
      "payloadJson": {
        "columns": ["..."],
        "rows": [["..."]],
        "keyTakeaway": "...",
        "notes": "..."
      }
    }
  ],
  "newTables": [
    {
      "title": "New Sheet Title",
      "subtitle": "1 concise line",
      "topic": "Canonical topic name",
      "assetType": "TABLE" | "COMPARISON" | "MATRIX",
      "keywords": ["..."],
      "payloadJson": {
        "columns": ["..."],
        "rows": [["..."]],
        "keyTakeaway": "...",
        "notes": "..."
      }
    }
  ],
  "importantFacts": [
    {
      "topicOrEntity": "Short subject/topic label (Column 0)",
      "keyFact": "Concise crisp fact with **bold** highlights (Column 1)"
    }
  ]
}`

      const { data } = await callGeminiJson<{
        updatesToExisting?: Array<{
          sheetId: number
          changeSummary?: string
          payloadJson: Record<string, unknown>
        }>
        newTables?: Array<{
          title: string
          subtitle?: string
          topic?: string
          assetType?: string
          keywords?: string[]
          payloadJson: Record<string, unknown>
        }>
        importantFacts?: Array<{
          topicOrEntity: string
          keyFact: string
        }>
      }>({
        parts: [{ text: routePrompt }],
        temperature: 0.15,
      })

      const actionsTaken: Array<{ tier: string; sheetTitle: string; summary: string }> = []

      // Persist Tier 1 updates
      for (const upd of data.updatesToExisting || []) {
        const target = sheets.find(s => s.id === Number(upd.sheetId))
        if (!target || !upd.payloadJson) continue
        await prisma.chapterRevisionAsset.update({
          where: { id: target.id },
          data: { payloadJson: upd.payloadJson as object },
        })
        actionsTaken.push({
          tier: 'EXISTING_TABLE',
          sheetTitle: target.title,
          summary: upd.changeSummary || 'Updated existing table',
        })
      }

      // Persist Tier 2 new tables
      let nextOrder = sheets.reduce((max, s) => Math.max(max, s.order), 0) + 1
      for (const nt of data.newTables || []) {
        if (!nt.title || !nt.payloadJson) continue
        const created = await prisma.chapterRevisionAsset.create({
          data: {
            chapterId,
            topic: String(nt.topic || chapter.name).trim(),
            title: String(nt.title).trim(),
            subtitle: nt.subtitle ? String(nt.subtitle).trim() : null,
            assetType: String(nt.assetType || 'TABLE').toUpperCase(),
            payloadJson: nt.payloadJson as object,
            keywords: Array.isArray(nt.keywords) ? nt.keywords : [],
            isPublished: true,
            order: nextOrder++,
          },
        })
        actionsTaken.push({
          tier: 'NEW_TABLE',
          sheetTitle: created.title,
          summary: 'Created new summary table',
        })
      }

      // Persist Tier 3 Important Facts to Remember (pinned at end of chapter with order 9999)
      const atomicFacts = (data.importantFacts || []).filter(
        f => f.topicOrEntity && f.keyFact
      )
      if (atomicFacts.length > 0) {
        const existingFactsSheet = await prisma.chapterRevisionAsset.findFirst({
          where: {
            chapterId,
            title: 'Important Facts to Remember',
          },
        })

        const newRows = atomicFacts.map(f => [
          String(f.topicOrEntity).trim(),
          String(f.keyFact).trim(),
        ])

        if (existingFactsSheet) {
          const prevPayload = (existingFactsSheet.payloadJson as {
            columns?: string[]
            rows?: string[][]
            keyTakeaway?: string
          }) || {}
          const mergedRows = [...(prevPayload.rows || []), ...newRows]
          await prisma.chapterRevisionAsset.update({
            where: { id: existingFactsSheet.id },
            data: {
              order: 9999,
              payloadJson: {
                columns: prevPayload.columns || ['Concept / Topic', 'Important Fact to Remember'],
                rows: mergedRows,
                keyTakeaway:
                  prevPayload.keyTakeaway ||
                  'High-yield standalone facts & figures frequently tested in exams.',
              },
            },
          })
        } else {
          await prisma.chapterRevisionAsset.create({
            data: {
              chapterId,
              topic: 'Important Facts to Remember',
              title: 'Important Facts to Remember',
              subtitle: 'Crisp standalone exam facts & key figures for rapid last-minute recall',
              assetType: 'TABLE',
              payloadJson: {
                columns: ['Concept / Topic', 'Important Fact to Remember'],
                rows: newRows,
                keyTakeaway:
                  'High-yield standalone facts & figures frequently tested in exams.',
              },
              keywords: ['important facts', 'key points', chapter.name],
              isPublished: true,
              order: 9999,
            },
          })
        }

        actionsTaken.push({
          tier: 'IMPORTANT_FACTS',
          sheetTitle: 'Important Facts to Remember',
          summary: `Added ${atomicFacts.length} atomic fact${atomicFacts.length > 1 ? 's' : ''} to end-of-chapter list`,
        })
      }

      return NextResponse.json({ actionsTaken })
    }

    return NextResponse.json({ error: 'Invalid action' }, { status: 400 })
  } catch (error) {
    console.error('[admin/revision/smart-route] Error:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Smart route failed' },
      { status: 500 }
    )
  }
}
