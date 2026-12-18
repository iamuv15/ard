import { NextRequest, NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import prisma from '@/lib/prisma'

export const dynamic = 'force-dynamic'

async function checkAdminAuth(): Promise<boolean> {
  const cookieStore = await cookies()
  const sessionCookie = cookieStore.get('admin_session')
  return Boolean(
    sessionCookie &&
      (sessionCookie.value === 'true' || sessionCookie.value === 'authenticated')
  )
}

function mapAssetForClient(a: {
  id: number
  chapterId: number
  topic: string
  assetType: string
  title: string
  subtitle: string | null
  payloadJson: unknown
  keywords: string[]
  order: number
  isPublished: boolean
}) {
  return {
    id: a.id,
    chapterId: a.chapterId,
    topic: a.topic,
    assetType: a.assetType,
    title: a.title,
    subtitle: a.subtitle,
    content: (a.payloadJson as Record<string, unknown>) || {},
    keywords: a.keywords || [],
    sortOrder: a.order,
    isPublished: a.isPublished,
  }
}

export async function GET(
  request: NextRequest,
  props: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await props.params
    const chapterId = parseInt(id, 10)
    if (isNaN(chapterId)) {
      return NextResponse.json({ error: 'Invalid chapter ID' }, { status: 400 })
    }

    const { searchParams } = new URL(request.url)
    const includeDrafts = searchParams.get('includeDrafts') === 'true'
    const isAdmin = includeDrafts ? await checkAdminAuth() : false

    const chapter = await prisma.chapter.findUnique({
      where: { id: chapterId },
      select: {
        id: true,
        name: true,
        quizzes: {
          where: { topic: { not: null } },
          select: { topic: true },
        },
      },
    })

    if (!chapter) {
      return NextResponse.json({ error: 'Chapter not found' }, { status: 404 })
    }

    const rawAssets = await prisma.chapterRevisionAsset.findMany({
      where: {
        chapterId,
        ...(isAdmin ? {} : { isPublished: true }),
      },
      orderBy: [{ order: 'asc' }, { id: 'asc' }],
    })

    const topics = Array.from(
      new Set([
        ...chapter.quizzes
          .map(q => q.topic?.trim())
          .filter((t): t is string => Boolean(t)),
        ...rawAssets.map(a => a.topic.trim()).filter(Boolean),
      ])
    )

    return NextResponse.json({
      chapter: {
        id: chapter.id,
        name: chapter.name,
      },
      topics,
      assets: rawAssets.map(mapAssetForClient),
    })
  } catch (error) {
    console.error('[revision/GET] Error:', error)
    return NextResponse.json({ error: 'Failed to load revision assets' }, { status: 500 })
  }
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
    const title = String(body.title || '').trim()
    const topic = String(body.topic || 'General Overview').trim()
    const assetType = String(body.assetType || 'TABLE').toUpperCase()
    const payload = body.content ?? body.payloadJson

    if (!title || !payload || typeof payload !== 'object') {
      return NextResponse.json(
        { error: 'title and valid structured content are required' },
        { status: 400 }
      )
    }

    const maxOrder = await prisma.chapterRevisionAsset.aggregate({
      where: { chapterId },
      _max: { order: true },
    })

    const keywords: string[] = Array.isArray(body.keywords)
      ? body.keywords.map((k: unknown) => String(k).trim()).filter(Boolean)
      : []

    const nextOrder =
      typeof body.sortOrder === 'number'
        ? body.sortOrder
        : typeof body.order === 'number'
        ? body.order
        : (maxOrder._max?.order ?? -1) + 1

    const created = await prisma.chapterRevisionAsset.create({
      data: {
        chapterId,
        topic,
        title,
        subtitle: body.subtitle ? String(body.subtitle).trim() : null,
        assetType,
        payloadJson: payload,
        keywords,
        isPublished: body.isPublished !== undefined ? Boolean(body.isPublished) : true,
        order: nextOrder,
      },
    })

    return NextResponse.json({ asset: mapAssetForClient(created) }, { status: 201 })
  } catch (error) {
    console.error('[revision/POST] Error:', error)
    return NextResponse.json({ error: 'Failed to create revision asset' }, { status: 500 })
  }
}

export async function PATCH(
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
    const assetId = parseInt(String(body.id), 10)
    if (isNaN(assetId)) {
      return NextResponse.json({ error: 'Valid asset id is required' }, { status: 400 })
    }

    const existing = await prisma.chapterRevisionAsset.findFirst({
      where: { id: assetId, chapterId },
    })
    if (!existing) {
      return NextResponse.json({ error: 'Revision asset not found' }, { status: 404 })
    }

    const nextOrder =
      typeof body.sortOrder === 'number'
        ? body.sortOrder
        : typeof body.order === 'number'
        ? body.order
        : undefined
    const nextPayload = body.content ?? body.payloadJson

    const updated = await prisma.chapterRevisionAsset.update({
      where: { id: assetId },
      data: {
        ...(body.topic !== undefined ? { topic: String(body.topic).trim() } : {}),
        ...(body.title !== undefined ? { title: String(body.title).trim() } : {}),
        ...(body.subtitle !== undefined
          ? { subtitle: body.subtitle ? String(body.subtitle).trim() : null }
          : {}),
        ...(body.assetType !== undefined
          ? { assetType: String(body.assetType).toUpperCase() }
          : {}),
        ...(nextPayload !== undefined ? { payloadJson: nextPayload } : {}),
        ...(Array.isArray(body.keywords)
          ? {
              keywords: body.keywords
                .map((k: unknown) => String(k).trim())
                .filter(Boolean),
            }
          : {}),
        ...(body.isPublished !== undefined
          ? { isPublished: Boolean(body.isPublished) }
          : {}),
        ...(nextOrder !== undefined ? { order: nextOrder } : {}),
      },
    })

    return NextResponse.json({ asset: mapAssetForClient(updated) })
  } catch (error) {
    console.error('[revision/PATCH] Error:', error)
    return NextResponse.json({ error: 'Failed to update revision asset' }, { status: 500 })
  }
}

export async function DELETE(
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

    const { searchParams } = new URL(request.url)
    const deleteAll = searchParams.get('all') === 'true'

    if (deleteAll) {
      const result = await prisma.chapterRevisionAsset.deleteMany({
        where: { chapterId },
      })
      return NextResponse.json({ ok: true, deletedCount: result.count })
    }

    const assetId = parseInt(searchParams.get('assetId') || '', 10)
    if (isNaN(assetId)) {
      return NextResponse.json({ error: 'assetId query param is required' }, { status: 400 })
    }

    await prisma.chapterRevisionAsset.deleteMany({
      where: { id: assetId, chapterId },
    })

    return NextResponse.json({ ok: true })
  } catch (error) {
    console.error('[revision/DELETE] Error:', error)
    return NextResponse.json({ error: 'Failed to delete revision asset' }, { status: 500 })
  }
}
