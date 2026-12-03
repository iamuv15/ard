import { NextRequest, NextResponse } from 'next/server'
import { checkAdminAuth } from '@/lib/adminAuth'
import {
  getChapterLedgerStatus,
  getOrMineChapterQuizLedger,
} from '@/lib/chapterQuizMiner'

export const maxDuration = 60
export const dynamic = 'force-dynamic'

export async function GET(
  _request: NextRequest,
  props: { params: Promise<{ id: string }> }
) {
  if (!(await checkAdminAuth())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { id } = await props.params
  const chapterId = parseInt(id, 10)
  if (isNaN(chapterId)) {
    return NextResponse.json({ error: 'Invalid chapter ID' }, { status: 400 })
  }

  const status = await getChapterLedgerStatus(chapterId)
  if (!status) {
    return NextResponse.json({ error: 'Chapter not found' }, { status: 404 })
  }

  return NextResponse.json({
    chapterId: status.chapterId,
    chapterName: status.chapterName,
    questionCount: status.questionCount,
    currentQuestionCount: status.currentQuestionCount,
    totalFacts: status.totalFacts,
    syncedAt: status.syncedAt,
    stale: status.stale,
    topicsSummary: status.topicsSummary,
  })
}

export async function POST(
  request: NextRequest,
  props: { params: Promise<{ id: string }> }
) {
  if (!(await checkAdminAuth())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { id } = await props.params
  const chapterId = parseInt(id, 10)
  if (isNaN(chapterId)) {
    return NextResponse.json({ error: 'Invalid chapter ID' }, { status: 400 })
  }

  let forceRefresh = true
  try {
    const body = await request.json()
    if (typeof body?.forceRefresh === 'boolean') {
      forceRefresh = body.forceRefresh
    }
  } catch {
    // empty body defaults to forceRefresh = true
  }

  const encoder = new TextEncoder()
  const stream = new ReadableStream({
    async start(controller) {
      const send = (payload: Record<string, unknown>) => {
        controller.enqueue(encoder.encode(JSON.stringify(payload) + '\n'))
      }

      try {
        const ledger = await getOrMineChapterQuizLedger(chapterId, {
          forceRefresh,
          onProgress: info => {
            send({ type: 'progress', ...info })
          },
        })

        send({
          type: 'done',
          ledger: {
            chapterId: ledger.chapterId,
            chapterName: ledger.chapterName,
            questionCount: ledger.questionCount,
            currentQuestionCount: ledger.currentQuestionCount,
            totalFacts: ledger.totalFacts,
            syncedAt: ledger.syncedAt,
            stale: ledger.stale,
            topicsSummary: ledger.topicsSummary,
          },
        })
      } catch (err: unknown) {
        send({
          type: 'error',
          error: err instanceof Error ? err.message : 'Deep scan failed',
        })
      } finally {
        controller.close()
      }
    },
  })

  return new Response(stream, {
    headers: {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
    },
  })
}
