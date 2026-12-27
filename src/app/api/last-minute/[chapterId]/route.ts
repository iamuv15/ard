import { NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { getUserSession } from '@/lib/auth'

export const dynamic = 'force-dynamic'

const TIER_ORDER: Record<string, number> = {
  MUST_DO: 0,
  HIGH_YIELD: 1,
  OPTIONAL: 2,
}

export async function GET(
  request: Request,
  props: { params: Promise<{ chapterId: string }> }
) {
  try {
    const params = await props.params
    const chapterId = parseInt(params.chapterId, 10)
    if (isNaN(chapterId)) {
      return NextResponse.json({ error: 'Invalid chapter ID' }, { status: 400 })
    }

    const { searchParams } = new URL(request.url)
    const tierParam = (searchParams.get('tier') || 'CORE').toUpperCase()
    const subtopicParam = searchParams.get('subtopic') || 'ALL'
    const statusParam = (searchParams.get('status') || 'ALL').toUpperCase()
    const user = await getUserSession()

    const tierFilter =
      tierParam === 'CORE'
        ? { in: ['MUST_DO', 'HIGH_YIELD'] }
        : tierParam === 'MUST_DO' || tierParam === 'HIGH_YIELD' || tierParam === 'OPTIONAL'
          ? tierParam
          : undefined

    const rows = await prisma.questionPriority.findMany({
      where: {
        chapterId,
        ...(tierFilter ? { tier: tierFilter } : {}),
        ...(subtopicParam && subtopicParam !== 'ALL' ? { subtopic: subtopicParam } : {}),
        question: { isHidden: false },
      },
      include: {
        question: {
          select: {
            id: true,
            questionText: true,
            questionLayout: true,
            optionA: true,
            optionB: true,
            optionC: true,
            optionD: true,
            optionE: true,
            explanationA: true,
            explanationB: true,
            explanationC: true,
            explanationD: true,
            explanationE: true,
            correctAnswer: true,
            explanation: true,
            simpleExplanation: true,
            topic: true,
            concepts: {
              select: {
                id: true,
                term: true,
                slug: true,
                category: true,
              },
            },
          },
        },
      },
      orderBy: [{ isEvergreen: 'desc' }, { questionId: 'asc' }],
    })

    // Keep MUST_DO before HIGH_YIELD before OPTIONAL inside combined views
    rows.sort((a, b) => {
      const tDiff = (TIER_ORDER[a.tier] ?? 9) - (TIER_ORDER[b.tier] ?? 9)
      if (tDiff !== 0) return tDiff
      if (a.isEvergreen !== b.isEvergreen) return a.isEvergreen ? -1 : 1
      return a.questionId - b.questionId
    })

    // Optional per-user status filter (UNATTEMPTED / INCORRECT / ALL)
    const latestOutcome = new Map<number, boolean>()
    if (user && (statusParam === 'UNATTEMPTED' || statusParam === 'INCORRECT')) {
      const logs = await prisma.questionAttemptLog.findMany({
        where: { userId: user.id, chapterId },
        orderBy: { createdAt: 'desc' },
        select: { questionId: true, isCorrect: true },
      })
      for (const l of logs) {
        if (!latestOutcome.has(l.questionId)) latestOutcome.set(l.questionId, l.isCorrect)
      }
    }

    const filteredRows =
      statusParam === 'UNATTEMPTED' && user
        ? rows.filter(r => !latestOutcome.has(r.question.id))
        : statusParam === 'INCORRECT' && user
          ? rows.filter(r => latestOutcome.get(r.question.id) === false)
          : rows

    const questions = filteredRows.map(r => ({
      id: r.question.id,
      questionText: r.question.questionText,
      questionLayout: r.question.questionLayout,
      optionA: r.question.optionA,
      optionB: r.question.optionB,
      optionC: r.question.optionC,
      optionD: r.question.optionD,
      optionE: r.question.optionE,
      explanationA: r.question.explanationA,
      explanationB: r.question.explanationB,
      explanationC: r.question.explanationC,
      explanationD: r.question.explanationD,
      explanationE: r.question.explanationE,
      correctAnswer: r.question.correctAnswer,
      explanation: r.question.explanation,
      simpleExplanation: r.question.simpleExplanation,
      topic: r.question.topic,
      concepts: r.question.concepts || [],
      priority: {
        tier: r.tier,
        subtopic: r.subtopic,
        coreFactKey: r.coreFactKey,
        matchType: r.matchType,
        matchedPyqYears: r.matchedPyqYears,
        reason: r.reason,
        isEvergreen: r.isEvergreen,
      },
    }))

    return NextResponse.json({
      chapterId,
      tier: tierParam,
      subtopic: subtopicParam,
      total: questions.length,
      questions,
    })
  } catch (err) {
    console.error('Error in GET /api/last-minute/[chapterId]:', err)
    return NextResponse.json(
      { error: 'Failed to load chapter priority questions' },
      { status: 500 }
    )
  }
}
