import { NextRequest, NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { checkAdminAuth } from '@/lib/adminAuth'

export const dynamic = 'force-dynamic'

export async function GET(
  _request: NextRequest,
  props: { params: Promise<{ id: string }> }
) {
  if (!(await checkAdminAuth())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const { id } = await props.params
    const sheetId = parseInt(id, 10)
    if (isNaN(sheetId)) {
      return NextResponse.json({ error: 'Invalid fact sheet ID' }, { status: 400 })
    }

    const sheet = await prisma.factSheet.findUnique({
      where: { id: sheetId },
      include: { chapter: { select: { id: true, name: true } } },
    })

    if (!sheet) {
      return NextResponse.json({ error: 'Fact sheet not found' }, { status: 404 })
    }

    return NextResponse.json({ sheet })
  } catch (error) {
    console.error('[admin/fact-sheets/[id] GET] Error:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to load fact sheet' },
      { status: 500 }
    )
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
    const sheetId = parseInt(id, 10)
    if (isNaN(sheetId)) {
      return NextResponse.json({ error: 'Invalid fact sheet ID' }, { status: 400 })
    }

    const body = await request.json()
    const data: Record<string, unknown> = {}

    if (typeof body.title === 'string') {
      data.title = body.title.trim() || 'Untitled Fact Sheet'
    }
    if ('chapterId' in body) {
      const parsed = body.chapterId ? Number(body.chapterId) : null
      data.chapterId = parsed && Number.isFinite(parsed) ? parsed : null
    }
    if (Array.isArray(body.blocksJson)) {
      data.blocksJson = body.blocksJson
    }
    if (typeof body.ytSuffix === 'string') {
      data.ytSuffix = body.ytSuffix.trim()
    }
    if (typeof body.isPublished === 'boolean') {
      data.isPublished = body.isPublished
    }

    const sheet = await prisma.factSheet.update({
      where: { id: sheetId },
      data,
      include: { chapter: { select: { id: true, name: true } } },
    })

    return NextResponse.json({ sheet })
  } catch (error) {
    console.error('[admin/fact-sheets/[id] PATCH] Error:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to save fact sheet' },
      { status: 500 }
    )
  }
}

export async function DELETE(
  _request: NextRequest,
  props: { params: Promise<{ id: string }> }
) {
  if (!(await checkAdminAuth())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const { id } = await props.params
    const sheetId = parseInt(id, 10)
    if (isNaN(sheetId)) {
      return NextResponse.json({ error: 'Invalid fact sheet ID' }, { status: 400 })
    }

    await prisma.factSheet.delete({ where: { id: sheetId } })
    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('[admin/fact-sheets/[id] DELETE] Error:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to delete fact sheet' },
      { status: 500 }
    )
  }
}
