import { NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { getUserSession } from '@/lib/auth'

export const dynamic = 'force-dynamic'

/**
 * Logs a single Last Minute Practice attempt into QuestionAttemptLog
 * (reusing the existing retention/progress log table).
 */
export async function POST(request: Request) {
  try {
    const user = await getUserSession()
    if (!user) {
      return NextResponse.json({ ok: true, skipped: 'unauthenticated' })
    }
    const body = await request.json()
    const questionId = Number(body?.questionId)
    const chapterId = Number(body?.chapterId)
    const isCorrect = Boolean(body?.isCorrect)
    if (!questionId || !chapterId) {
      return NextResponse.json({ error: 'Missing questionId or chapterId' }, { status: 400 })
    }

    await prisma.questionAttemptLog.create({
      data: {
        userId: user.id,
        questionId,
        chapterId,
        isCorrect,
        sourceType: 'LAST_MINUTE',
      },
    })

    return NextResponse.json({ ok: true })
  } catch (err) {
    console.error('Error in POST /api/last-minute/attempt:', err)
    return NextResponse.json({ error: 'Failed to log attempt' }, { status: 500 })
  }
}
