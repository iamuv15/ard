import { NextRequest, NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { checkAdminAuth } from '@/lib/adminAuth'
import { callGeminiJson } from '@/lib/geminiPool'
import {
  formatLedgerFactsForPrompt,
  getOrMineChapterQuizLedger,
} from '@/lib/chapterQuizMiner'

export const maxDuration = 60
export const dynamic = 'force-dynamic'

export async function POST(
  _request: NextRequest,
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

    const chapter = await prisma.chapter.findUnique({
      where: { id: chapterId },
      select: {
        id: true,
        name: true,
        revisionAssets: {
          select: { id: true, title: true, topic: true, assetType: true },
        },
      },
    })

    if (!chapter) {
      return NextResponse.json({ error: 'Chapter not found' }, { status: 404 })
    }

    // Read 100% exhaustive Quiz Knowledge Ledger (auto-scans concurrently if missing/stale)
    const ledger = await getOrMineChapterQuizLedger(chapterId)

    const topicSummaryText = ledger.topicsSummary
      .map(
        t =>
          `- ${t.topic}: ${t.questionCount} MCQs (Key entities: ${t.topEntities.join(', ')})`
      )
      .join('\n')

    const topFactsText = formatLedgerFactsForPrompt(ledger.facts.slice(0, 140))

    const existingAssetsText =
      chapter.revisionAssets.length > 0
        ? chapter.revisionAssets
            .map(a => `- [${a.assetType}] ${a.title} (Topic: ${a.topic})`)
            .join('\n')
        : 'None created yet.'

    const promptText = `You are a NABARD Grade A (ARD) & ICAR JRF/SRF Senior Exam Strategist designing the master blueprint of **6 to 10 high-yield Quick Revision sheets** for "${chapter.name}".

We have exhaustively mined **100% of ALL ${ledger.questionCount} quiz questions** in this chapter below.
Task:
1. Review the complete Topic MCQ distribution and top mined Knowledge Ledger facts below.
2. Search the web (current NABARD Grade A ARD, IBPS AFO, and ICAR syllabi / PYQs) for any high-yield classifications, threshold metrics, disease/nutrient charts, or decision trees in "${chapter.name}" that should be included.
3. Propose **6 to 8 high-impact Quick Revision sheets (Tables, Comparison Matrices, or Mermaid Flowcharts)** that collectively maximize MCQ & syllabus coverage—prioritizing high question-count clusters that do not yet have sheets.
4. Do NOT duplicate assets that already exist. Do NOT suggest any "Exam Trap" sections.

COMPLETE CHAPTER TOPIC BREAKDOWN (${ledger.questionCount} total MCQs):
${topicSummaryText || 'No MCQs uploaded yet.'}

HIGHEST-FREQUENCY MINED FACTS (${ledger.totalFacts} total distinct facts indexed):
${topFactsText}

EXISTING REVISION ASSETS:
${existingAssetsText}

Output ONLY strict JSON matching this exact structure:
{
  "chapterGapSummary": "2-sentence overview quantifying portal MCQ clusters and which high-weightage syllabus areas lack quick visual revision sheets.",
  "recommendations": [
    {
      "title": "Suggested sheet title",
      "topic": "Canonical chapter topic it belongs to",
      "assetType": "TABLE" | "COMPARISON" | "MATRIX" | "FLOWCHART",
      "priority": "HIGH" | "MEDIUM",
      "estimatedMcqs": 45,
      "whyHighYield": "1-sentence rationale referencing portal MCQ coverage & NABARD/ICAR PYQ trends",
      "draftPrompt": "Detailed ready-to-run prompt listing key columns/rows/synonyms for the admin to generate this sheet in 1 click"
    }
  ]
}`

    const { data, webGrounded } = await callGeminiJson<Record<string, unknown>>({
      parts: [{ text: promptText }],
      temperature: 0.2,
      useSearchGrounding: true,
    })

    if (!Array.isArray(data.recommendations)) {
      return NextResponse.json(
        { error: 'AI returned invalid recommendation format' },
        { status: 502 }
      )
    }

    return NextResponse.json({
      webGrounded,
      questionCount: ledger.questionCount,
      totalFacts: ledger.totalFacts,
      ...data,
    })
  } catch (error) {
    console.error('[admin/revision/recommend] Error:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to analyze chapter gaps' },
      { status: 500 }
    )
  }
}
