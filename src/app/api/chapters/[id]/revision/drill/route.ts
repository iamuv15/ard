import { NextRequest, NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { getUserSession } from '@/lib/auth'

export const dynamic = 'force-dynamic'

export async function POST(
  request: NextRequest,
  props: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getUserSession()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized. Please log in.' }, { status: 401 })
    }

    const { id } = await props.params
    const chapterId = parseInt(id, 10)
    if (isNaN(chapterId)) {
      return NextResponse.json({ error: 'Invalid chapter ID' }, { status: 400 })
    }

    const body = await request.json()
    const assetId = body?.assetId ? parseInt(String(body.assetId), 10) : null
    const requestedCountRaw = parseInt(String(body?.count ?? 10), 10)
    // Snap to multiples of 10 (10..100)
    const count = Math.min(100, Math.max(10, Math.round((isNaN(requestedCountRaw) ? 10 : requestedCountRaw) / 10) * 10))

    let title = String(body?.title || 'Revision Drill').trim()
    let topic = String(body?.topic || '').trim()
    let keywords: string[] = Array.isArray(body?.keywords)
      ? body.keywords.map((k: unknown) => String(k).trim()).filter(Boolean)
      : []

    if (assetId && !isNaN(assetId)) {
      const asset = await prisma.chapterRevisionAsset.findFirst({
        where: { id: assetId, chapterId },
        select: { title: true, topic: true, keywords: true },
      })
      if (asset) {
        title = asset.title
        topic = asset.topic
        keywords = asset.keywords || []
      }
    }

    const allQuestions = await prisma.question.findMany({
      where: { quiz: { chapterId } },
      select: {
        id: true,
        topic: true,
        difficulty: true,
        questionText: true,
        explanation: true,
        quiz: { select: { name: true, topic: true } },
      },
    })

    if (allQuestions.length === 0) {
      return NextResponse.json({
        matchedIds: [],
        totalPool: 0,
        unseenRemaining: 0,
        dueMistakesCount: 0,
        title,
      })
    }

    // Score relevance to this revision sheet using keywords + topic + title
    const searchTokens = Array.from(
      new Set(
        [title, topic, ...keywords]
          .join(' ')
          .toLowerCase()
          .split(/[^a-z0-9]+/)
          .filter(t => t.length >= 3)
      )
    )

    const scoredPool = allQuestions.map(q => {
      const hay = [
        q.topic || '',
        q.quiz.topic || '',
        q.quiz.name || '',
        q.questionText,
        q.explanation || '',
      ]
        .join(' ')
        .toLowerCase()

      let score = 0
      if (topic && (q.topic || '').toLowerCase() === topic.toLowerCase()) score += 6
      if (topic && (q.quiz.topic || '').toLowerCase() === topic.toLowerCase()) score += 5
      for (const kw of keywords) {
        if (kw.length >= 2 && hay.includes(kw.toLowerCase())) score += 4
      }
      for (const tok of searchTokens) {
        if (hay.includes(tok)) score += 1
      }
      return { q, score }
    })

    const relevant = scoredPool.filter(x => x.score > 0).sort((a, b) => b.score - a.score)
    // If fewer than requested count matched strictly, top up from the broader chapter pool so the user gets a full mixed drill
    const candidateQuestions =
      relevant.length >= count
        ? relevant.map(x => x.q)
        : [
            ...relevant.map(x => x.q),
            ...scoredPool.filter(x => x.score === 0).map(x => x.q),
          ]

    const candidateIds = candidateQuestions.map(q => q.id)
    const now = new Date()

    // Fetch user's due spaced-repetition mistakes & attempt history for non-repeating mix
    const [dueMistakes, attemptLogs] = await Promise.all([
      prisma.userMistake.findMany({
        where: {
          userId: session.id,
          questionId: { in: candidateIds },
          nextReviewAt: { lte: now },
        },
        select: { questionId: true, reviewLevel: true },
        orderBy: [{ nextReviewAt: 'asc' }],
      }),
      prisma.questionAttemptLog.findMany({
        where: {
          userId: session.id,
          chapterId,
          questionId: { in: candidateIds },
        },
        select: { questionId: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
      }),
    ])

    const dueMistakeSet = new Set(dueMistakes.map(m => m.questionId))
    const lastSeenMap = new Map<number, number>()
    for (const log of attemptLogs) {
      if (!lastSeenMap.has(log.questionId)) {
        lastSeenMap.set(log.questionId, log.createdAt.getTime())
      }
    }

    const bucketDueMistakes: typeof candidateQuestions = []
    const bucketUnseen: typeof candidateQuestions = []
    const bucketPreviouslySeen: typeof candidateQuestions = []

    for (const q of candidateQuestions) {
      if (dueMistakeSet.has(q.id)) {
        bucketDueMistakes.push(q)
      } else if (!lastSeenMap.has(q.id)) {
        bucketUnseen.push(q)
      } else {
        bucketPreviouslySeen.push(q)
      }
    }

    // Shuffle unseen questions while mixing across sub-topics/difficulties, and sort seen by oldest-first
    const shuffle = <T,>(arr: T[]) => {
      const copy = [...arr]
      for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1))
        ;[copy[i], copy[j]] = [copy[j], copy[i]]
      }
      return copy
    }

    const dueCap = Math.min(bucketDueMistakes.length, Math.max(1, Math.floor(count * 0.3)))
    const selectedMistakes = shuffle(bucketDueMistakes).slice(0, dueCap)

    // Interleave Easy / Medium / Hard from unseen pool for a balanced mix
    const unseenShuffled = shuffle(bucketUnseen)
    const remainingNeeded = Math.max(0, count - selectedMistakes.length)
    const selectedUnseen = unseenShuffled.slice(0, remainingNeeded)

    const stillNeeded = Math.max(0, count - selectedMistakes.length - selectedUnseen.length)
    const oldestSeenFirst = [...bucketPreviouslySeen].sort(
      (a, b) => (lastSeenMap.get(a.id) ?? 0) - (lastSeenMap.get(b.id) ?? 0)
    )
    const selectedBackfill = oldestSeenFirst.slice(0, stillNeeded)

    const finalSelection = shuffle([
      ...selectedMistakes,
      ...selectedUnseen,
      ...selectedBackfill,
    ])

    return NextResponse.json({
      matchedIds: finalSelection.map(q => q.id),
      totalPool: candidateQuestions.length,
      unseenRemaining: Math.max(0, bucketUnseen.length - selectedUnseen.length),
      dueMistakesIncluded: selectedMistakes.length,
      title: `Drill (${finalSelection.length}Q): ${title}`,
    })
  } catch (error) {
    console.error('[revision/drill] Error:', error)
    return NextResponse.json({ error: 'Failed to build smart drill' }, { status: 500 })
  }
}
