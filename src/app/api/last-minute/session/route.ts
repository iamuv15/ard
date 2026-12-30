import { NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { getUserSession } from '@/lib/auth'

export const dynamic = 'force-dynamic'

/**
 * Creates or updates the user's active Last Minute Practice session
 * (for "Continue where you left off").
 */
export async function POST(request: Request) {
  try {
    const user = await getUserSession()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const body = await request.json()
    const {
      id,
      chapterId,
      tier,
      subtopic = 'ALL',
      mode,
      label,
      questionIds,
      currentIndex = 0,
      answersJson = {},
      timeLeftSec = null,
      isCompleted = false,
    } = body || {}

    if (id && typeof id === 'string') {
      const existing = await prisma.userPracticeSession.findFirst({
        where: { id, userId: user.id },
        select: { id: true },
      })
      if (!existing) {
        return NextResponse.json({ error: 'Session not found' }, { status: 404 })
      }
      const updated = await prisma.userPracticeSession.update({
        where: { id },
        data: {
          currentIndex: Number(currentIndex) || 0,
          answersJson: answersJson && typeof answersJson === 'object' ? answersJson : {},
          timeLeftSec: typeof timeLeftSec === 'number' ? timeLeftSec : null,
          isCompleted: Boolean(isCompleted),
        },
      })
      return NextResponse.json({ session: updated })
    }

    if (!chapterId || !Array.isArray(questionIds) || questionIds.length === 0) {
      return NextResponse.json({ error: 'Missing required session fields' }, { status: 400 })
    }

    // Mark any prior unfinished Last Minute sessions completed (never touch FULL_SYLLABUS)
    await prisma.userPracticeSession.updateMany({
      where: { userId: user.id, isCompleted: false, tier: { not: 'FULL_SYLLABUS' } },
      data: { isCompleted: true },
    })

    const created = await prisma.userPracticeSession.create({
      data: {
        userId: user.id,
        chapterId: Number(chapterId),
        tier: String(tier || 'MUST_DO'),
        subtopic: String(subtopic || 'ALL'),
        mode: String(mode || 'PRACTICE'),
        label: String(label || 'Last Minute Practice'),
        questionIds: questionIds.map(Number).filter(n => !isNaN(n)),
        currentIndex: Number(currentIndex) || 0,
        answersJson: answersJson && typeof answersJson === 'object' ? answersJson : {},
        timeLeftSec: typeof timeLeftSec === 'number' ? timeLeftSec : null,
        isCompleted: false,
      },
    })

    return NextResponse.json({ session: created })
  } catch (err) {
    console.error('Error in POST /api/last-minute/session:', err)
    return NextResponse.json({ error: 'Failed to save session' }, { status: 500 })
  }
}

/**
 * Discards the user's active unfinished session.
 */
export async function DELETE(request: Request) {
  try {
    const user = await getUserSession()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id')
    if (id) {
      await prisma.userPracticeSession.deleteMany({ where: { id, userId: user.id } })
    } else {
      await prisma.userPracticeSession.updateMany({
        where: { userId: user.id, isCompleted: false, tier: { not: 'FULL_SYLLABUS' } },
        data: { isCompleted: true },
      })
    }
    return NextResponse.json({ success: true })
  } catch (err) {
    console.error('Error in DELETE /api/last-minute/session:', err)
    return NextResponse.json({ error: 'Failed to discard session' }, { status: 500 })
  }
}

/**
 * Loads a specific unfinished session's full questions so the user can resume seamlessly.
 */
export async function GET(request: Request) {
  try {
    const user = await getUserSession()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id')
    const session = id
      ? await prisma.userPracticeSession.findFirst({
          where: { id, userId: user.id, tier: { not: 'FULL_SYLLABUS' } },
        })
      : await prisma.userPracticeSession.findFirst({
          where: { userId: user.id, isCompleted: false, tier: { not: 'FULL_SYLLABUS' } },
          orderBy: { updatedAt: 'desc' },
        })

    if (!session || session.questionIds.length === 0) {
      return NextResponse.json({ session: null, questions: [] })
    }

    const rows = await prisma.questionPriority.findMany({
      where: {
        questionId: { in: session.questionIds },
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
    })

    const byId = new Map(rows.map(r => [r.question.id, r]))
    const ordered = session.questionIds
      .map(qid => byId.get(qid))
      .filter((r): r is NonNullable<typeof r> => Boolean(r))
      .map(r => ({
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

    return NextResponse.json({ session, questions: ordered })
  } catch (err) {
    console.error('Error in GET /api/last-minute/session:', err)
    return NextResponse.json({ error: 'Failed to load session' }, { status: 500 })
  }
}
