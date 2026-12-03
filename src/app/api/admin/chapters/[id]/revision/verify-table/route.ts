import { NextRequest, NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { checkAdminAuth } from '@/lib/adminAuth'
import { callGeminiJson } from '@/lib/geminiPool'

export const maxDuration = 60
export const dynamic = 'force-dynamic'

const BATCH_SIZE = 20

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
    const action = String(body.action || 'PREPARE').toUpperCase()
    const draft = body.draft as DraftPayload | undefined

    if (!draft || !draft.content) {
      return NextResponse.json({ error: 'Draft payload is required.' }, { status: 400 })
    }

    // ACTION 1: Find ALL matching MCQs in the chapter (no cap, no truncation) and split into 20Q batches
    if (action === 'PREPARE') {
      const includeAll = Boolean(body.includeAllChapterMcqs)
      const tableContent = draft.content as {
        columns?: string[]
        rows?: string[][]
      }

      const rawSignals = [
        draft.title,
        draft.topic,
        ...(draft.keywords || []),
        ...(tableContent.columns || []),
        ...(tableContent.rows || []).map(r => r[0] || ''),
      ]
        .join(' ')
        .toLowerCase()

      const stopWords = new Set([
        'table', 'matrix', 'comparison', 'flowchart', 'quick', 'revision',
        'sheet', 'important', 'overview', 'general', 'and', 'the', 'for', 'with',
      ])

      const tokens = Array.from(
        new Set(
          rawSignals
            .split(/[^a-z0-9]+/)
            .filter(w => w.length >= 3 && !stopWords.has(w))
        )
      )

      const allQuestions = await prisma.question.findMany({
        where: { quiz: { chapterId } },
        orderBy: [{ quiz: { order: 'asc' } }, { id: 'asc' }],
        select: {
          id: true,
          topic: true,
          questionText: true,
          optionA: true,
          optionB: true,
          optionC: true,
          optionD: true,
          optionE: true,
          explanation: true,
          quiz: { select: { name: true, topic: true } },
        },
      })

      let matchedIds: number[]
      if (includeAll || tokens.length === 0) {
        matchedIds = allQuestions.map(q => q.id)
      } else {
        const topicLower = (draft.topic || '').trim().toLowerCase()
        const matched = allQuestions.filter(q => {
          const qTopic = (q.topic || '').toLowerCase()
          const quizTopic = (q.quiz.topic || '').toLowerCase()
          const quizName = (q.quiz.name || '').toLowerCase()
          if (
            topicLower &&
            (qTopic.includes(topicLower) ||
              quizTopic.includes(topicLower) ||
              quizName.includes(topicLower))
          ) {
            return true
          }
          const haystack = [
            qTopic,
            quizTopic,
            quizName,
            q.questionText,
            q.optionA,
            q.optionB,
            q.optionC,
            q.optionD,
            q.optionE || '',
            q.explanation || '',
          ]
            .join(' ')
            .toLowerCase()

          return tokens.some(tok => haystack.includes(tok))
        })

        // Fallback to all chapter MCQs if very few matched lexically
        matchedIds = (matched.length >= 10 ? matched : allQuestions).map(q => q.id)
      }

      const batches: number[][] = []
      for (let i = 0; i < matchedIds.length; i += BATCH_SIZE) {
        batches.push(matchedIds.slice(i, i + BATCH_SIZE))
      }

      return NextResponse.json({
        totalChapterMcqs: allQuestions.length,
        totalMatchedMcqs: matchedIds.length,
        batchSize: BATCH_SIZE,
        batches,
      })
    }

    // ACTION 2: Exhaustively verify ONE 20-question batch (full stem + all options + full explanation)
    if (action === 'VERIFY_BATCH') {
      const questionIds: number[] = Array.isArray(body.questionIds)
        ? body.questionIds.map((x: unknown) => Number(x)).filter((n: number) => Number.isInteger(n))
        : []

      if (questionIds.length === 0) {
        return NextResponse.json({
          missingColumns: [],
          missingRows: [],
          missingFacts: [],
        })
      }

      const questions = await prisma.question.findMany({
        where: {
          quiz: { chapterId },
          id: { in: questionIds },
        },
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
      })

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

      const verifyPrompt = `You are a zero-miss NABARD Grade A / ICAR ARD Syllabus & Keyword Auditor.
Inspect EVERY SINGLE MCQ in this 20-question batch (Question, ALL Options A-E, Correct Answer, and Full Explanation) and compare it against the CURRENT SUMMARY SHEET below.

CURRENT SUMMARY SHEET JSON:
${JSON.stringify(draft)}

MCQs IN THIS BATCH (${questions.length} full questions):
${fullMcqsBlock}

TASK:
Find ONLY concrete facts, synonyms/alternate terms (e.g., "Boarling" vs "Piglet"), numeric thresholds, missing rows (species/categories), or missing columns tested in these MCQs that are MISSING or INCOMPLETE in the current sheet and belong to this sheet's scope.
- Skip MCQs in this batch that are completely unrelated to this sheet's topic.
- Cite exact Q# ID(s) for every finding so the admin can verify and approve/remove each item!
- NEVER suggest "Exam Trap" sections.

Output STRICT JSON ONLY:
{
  "missingColumns": [
    { "columnName": "Suggested column header", "reason": "Brief reason + Q# IDs (e.g. Q#142, Q#155)", "questionIds": [142] }
  ],
  "missingRows": [
    { "rowLabel": "Suggested row entity", "reason": "Key facts/synonyms from Q# IDs", "questionIds": [148] }
  ],
  "missingFacts": [
    { "title": "Short keyword/synonym/fact title", "detail": "Exact cell/synonym/number to add + Q# citation", "questionIds": [151] }
  ]
}`

      const { data } = await callGeminiJson<{
        missingColumns?: Array<{ columnName?: string; reason?: string; questionIds?: number[] }>
        missingRows?: Array<{ rowLabel?: string; reason?: string; questionIds?: number[] }>
        missingFacts?: Array<{ title?: string; detail?: string; questionIds?: number[] }>
      }>({
        parts: [{ text: verifyPrompt }],
        temperature: 0.1,
      })

      return NextResponse.json({
        batchCount: questions.length,
        missingColumns: Array.isArray(data.missingColumns) ? data.missingColumns : [],
        missingRows: Array.isArray(data.missingRows) ? data.missingRows : [],
        missingFacts: Array.isArray(data.missingFacts) ? data.missingFacts : [],
      })
    }

    return NextResponse.json({ error: 'Invalid action' }, { status: 400 })
  } catch (error) {
    console.error('[admin/revision/verify-table] Error:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Batch verification failed' },
      { status: 500 }
    )
  }
}
