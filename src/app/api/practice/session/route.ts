import { NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { getUserSession } from '@/lib/auth'

export const dynamic = 'force-dynamic'

const TIER_KEY = 'FULL_SYLLABUS'

export async function GET(request: Request) {
  try {
    const user = await getUserSession()
    if (!user) {
      return NextResponse.json({ session: null, questions: [] })
    }

    const { searchParams } = new URL(request.url)
    const quizParam = searchParams.get('quizId')
    const includeQuestions = searchParams.get('includeQuestions') === 'true'

    const session = await prisma.userPracticeSession.findFirst({
      where: {
        userId: user.id,
        tier: TIER_KEY,
        isCompleted: false,
        ...(quizParam ? { subtopic: quizParam } : {}),
      },
      orderBy: { updatedAt: 'desc' },
    })

    if (!session) {
      return NextResponse.json({ session: null, questions: [] })
    }

    const answersObj =
      session.answersJson && typeof session.answersJson === 'object'
        ? (session.answersJson as Record<string, string>)
        : {}

    const summary = {
      id: session.id,
      quizKey: session.subtopic,
      chapterId: session.chapterId,
      label: session.label,
      totalQuestions: session.questionIds.length,
      currentIndex: session.currentIndex,
      answeredCount: Object.keys(answersObj).length,
      answers: answersObj,
      updatedAt: session.updatedAt,
    }

    if (!includeQuestions || session.questionIds.length === 0) {
      return NextResponse.json({ session: summary, questions: [] })
    }

    const rows = await prisma.question.findMany({
      where: { id: { in: session.questionIds }, isHidden: false },
      include: {
        concepts: {
          select: { id: true, term: true, slug: true, category: true },
        },
      },
    })
    const byId = new Map(rows.map(r => [r.id, r]))
    const ordered = session.questionIds
      .map(id => byId.get(id))
      .filter((r): r is NonNullable<typeof r> => Boolean(r))

    return NextResponse.json({ session: summary, questions: ordered })
  } catch (err) {
    console.error('Error in GET /api/practice/session:', err)
    return NextResponse.json({ error: 'Failed to load practice session' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    const user = await getUserSession()
    if (!user) {
      return NextResponse.json({ session: null })
    }

    const body = await request.json()
    const {
      id,
      quizKey,
      chapterId = 0,
      label = 'Practice Session',
      questionIds,
      currentIndex = 0,
      answersJson = {},
      isCompleted = false,
    } = body || {}

    if (id && typeof id === 'string') {
      const existing = await prisma.userPracticeSession.findFirst({
        where: { id, userId: user.id, tier: TIER_KEY },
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
          isCompleted: Boolean(isCompleted),
        },
      })
      return NextResponse.json({ session: { id: updated.id } })
    }

    if (!quizKey || !Array.isArray(questionIds) || questionIds.length === 0) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 })
    }

    // Keep only the latest unfinished Full Syllabus session per user
    await prisma.userPracticeSession.updateMany({
      where: { userId: user.id, tier: TIER_KEY, isCompleted: false },
      data: { isCompleted: true },
    })

    const created = await prisma.userPracticeSession.create({
      data: {
        userId: user.id,
        chapterId: Number(chapterId) || 0,
        tier: TIER_KEY,
        subtopic: String(quizKey),
        mode: 'PRACTICE',
        label: String(label),
        questionIds: questionIds.map(Number).filter(n => !isNaN(n)),
        currentIndex: Number(currentIndex) || 0,
        answersJson: answersJson && typeof answersJson === 'object' ? answersJson : {},
        isCompleted: false,
      },
    })

    return NextResponse.json({ session: { id: created.id } })
  } catch (err) {
    console.error('Error in POST /api/practice/session:', err)
    return NextResponse.json({ error: 'Failed to save practice session' }, { status: 500 })
  }
}

export async function DELETE(request: Request) {
  try {
    const user = await getUserSession()
    if (!user) {
      return NextResponse.json({ success: true })
    }
    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id')
    if (id) {
      await prisma.userPracticeSession.deleteMany({
        where: { id, userId: user.id, tier: TIER_KEY },
      })
    } else {
      await prisma.userPracticeSession.updateMany({
        where: { userId: user.id, tier: TIER_KEY, isCompleted: false },
        data: { isCompleted: true },
      })
    }
    return NextResponse.json({ success: true })
  } catch (err) {
    console.error('Error in DELETE /api/practice/session:', err)
    return NextResponse.json({ error: 'Failed to discard session' }, { status: 500 })
  }
}
