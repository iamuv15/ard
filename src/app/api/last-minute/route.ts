import { NextResponse } from 'next/server'
import fs from 'node:fs'
import path from 'node:path'
import prisma from '@/lib/prisma'
import { checkAdminAuth } from '@/lib/adminAuth'

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const isAdmin = await checkAdminAuth()

    const [grouped, allChapters] = await Promise.all([
      prisma.questionPriority.groupBy({
        by: ['chapterId', 'tier'],
        _count: { _all: true },
      }),
      prisma.chapter.findMany({
        select: { id: true, name: true, order: true },
        orderBy: [{ order: 'asc' }, { name: 'asc' }],
      }),
    ])

    if (grouped.length === 0) {
      return NextResponse.json({ isAdmin, chapters: [], allChapters })
    }

    const chapterIds = Array.from(new Set(grouped.map(g => g.chapterId)))
    const chapters = await prisma.chapter.findMany({
      where: { id: { in: chapterIds } },
      select: { id: true, name: true, order: true },
      orderBy: [{ order: 'asc' }, { id: 'asc' }],
    })

    const subtopicRows = await prisma.questionPriority.groupBy({
      by: ['chapterId', 'subtopic', 'tier'],
      _count: { _all: true },
    })

    const evergreenCounts = await prisma.questionPriority.groupBy({
      by: ['chapterId'],
      where: { isEvergreen: true },
      _count: { _all: true },
    })
    const evergreenMap = new Map(evergreenCounts.map(e => [e.chapterId, e._count._all]))

    const payload = chapters.map(ch => {
      const counts = { MUST_DO: 0, HIGH_YIELD: 0, OPTIONAL: 0 }
      for (const g of grouped) {
        if (g.chapterId === ch.id && g.tier in counts) {
          counts[g.tier as keyof typeof counts] = g._count._all
        }
      }

      const subMap: Record<
        string,
        { subtopic: string; total: number; MUST_DO: number; HIGH_YIELD: number; OPTIONAL: number }
      > = {}
      for (const s of subtopicRows) {
        if (s.chapterId !== ch.id) continue
        if (!subMap[s.subtopic]) {
          subMap[s.subtopic] = {
            subtopic: s.subtopic,
            total: 0,
            MUST_DO: 0,
            HIGH_YIELD: 0,
            OPTIONAL: 0,
          }
        }
        const c = s._count._all
        subMap[s.subtopic].total += c
        if (s.tier in subMap[s.subtopic]) {
          subMap[s.subtopic][s.tier as 'MUST_DO' | 'HIGH_YIELD' | 'OPTIONAL'] = c
        }
      }

      // Admin-only gap summary from local checkpoint JSON
      let gaps: unknown[] = []
      if (isAdmin) {
        try {
          const gapFile = path.join(
            process.cwd(),
            'checkpoints',
            `pyq_tag_ch${ch.id}_v3_results.json`
          )
          if (fs.existsSync(gapFile)) {
            const parsed = JSON.parse(fs.readFileSync(gapFile, 'utf8'))
            if (Array.isArray(parsed?.gaps)) {
              gaps = parsed.gaps.filter(
                (g: any) =>
                  g?.status === 'CRITICAL GAP' ||
                  g?.status === 'UNDER-COVERED' ||
                  g?.status === 'MISSING'
              )
            }
          }
        } catch {
          // Non-fatal
        }
      }

      return {
        id: ch.id,
        name: ch.name,
        total: counts.MUST_DO + counts.HIGH_YIELD + counts.OPTIONAL,
        counts,
        evergreenCount: evergreenMap.get(ch.id) || 0,
        subtopics: Object.values(subMap).sort((a, b) => b.total - a.total),
        gaps,
      }
    })

    return NextResponse.json({ isAdmin, chapters: payload, allChapters })
  } catch (err) {
    console.error('Error in GET /api/last-minute:', err)
    return NextResponse.json(
      { error: 'Failed to load Last Minute Practice summary' },
      { status: 500 }
    )
  }
}
