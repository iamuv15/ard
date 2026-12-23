import { NextRequest, NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { checkAdminAuth } from '@/lib/adminAuth'

export const dynamic = 'force-dynamic'

export async function GET() {
  if (!(await checkAdminAuth())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const sheets = await prisma.factSheet.findMany({
      include: {
        chapter: { select: { id: true, name: true } },
      },
      orderBy: { updatedAt: 'desc' },
    })
    return NextResponse.json({ sheets })
  } catch (error) {
    console.error('[admin/fact-sheets GET] Error:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to load fact sheets' },
      { status: 500 }
    )
  }
}

export async function POST(request: NextRequest) {
  if (!(await checkAdminAuth())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const body = await request.json().catch(() => ({}))
    const title = String(body.title || 'Untitled Fact Sheet').trim() || 'Untitled Fact Sheet'
    const chapterId = body.chapterId ? Number(body.chapterId) : null
    const blocksJson = Array.isArray(body.blocksJson) ? body.blocksJson : []
    const ytSuffix =
      typeof body.ytSuffix === 'string' ? body.ytSuffix.trim() : 'agriculture explained'

    const sheet = await prisma.factSheet.create({
      data: {
        title,
        chapterId: chapterId && Number.isFinite(chapterId) ? chapterId : null,
        blocksJson,
        ytSuffix,
      },
      include: {
        chapter: { select: { id: true, name: true } },
      },
    })

    return NextResponse.json({ sheet }, { status: 201 })
  } catch (error) {
    console.error('[admin/fact-sheets POST] Error:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to create fact sheet' },
      { status: 500 }
    )
  }
}
