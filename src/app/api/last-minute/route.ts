import { NextResponse } from 'next/server'
import fs from 'node:fs'
import path from 'node:path'
import prisma from '@/lib/prisma'
import { checkAdminAuth } from '@/lib/adminAuth'

export const dynamic = 'force-dynamic'

// Fallback 5-year NABARD PYQ counts (2021–2025, Phase 1 & 2 equal priority)
// in case checkpoints/pyq_blueprint_final.json isn't bundled in the runtime image.
const FALLBACK_PYQ_COUNTS: Record<number, number> = {
  10: 37, // Animal Husbandry
  17: 32, // Agronomy
  11: 31, // Basics of Agriculture
  12: 31, // Horticulture
  8: 30,  // Agriculture Extension
  16: 24, // Soil
  22: 23, // Mixed Bank
  9: 13,  // Agroforestry
  13: 10, // Irrigation
  18: 10, // Fisheries
  21: 9,  // Ecology
  20: 7,  // Farm Mechanization
  15: 5,  // Seed
  19: 5,  // Fertilizers
  7: 4,   // Agriculture Engineering
  14: 3,  // Plant Nutrition
}

function loadPyqCountsByChapter(): Map<number, number> {
  const map = new Map<number, number>()
  for (const [id, count] of Object.entries(FALLBACK_PYQ_COUNTS)) {
    map.set(Number(id), count)
  }
  try {
    const bpPath = path.join(process.cwd(), 'checkpoints', 'pyq_blueprint_final.json')
    if (fs.existsSync(bpPath)) {
      const bp = JSON.parse(fs.readFileSync(bpPath, 'utf8'))
      if (Array.isArray(bp?.chapters)) {
        for (const c of bp.chapters) {
          if (typeof c?.chapterId === 'number' && typeof c?.pyqCount === 'number') {
            map.set(c.chapterId, c.pyqCount)
          }
        }
      }
    }
  } catch {
    // Use fallback map
  }
  return map
}

export async function GET() {
  try {
    const isAdmin = await checkAdminAuth()
    const pyqCountMap = loadPyqCountsByChapter()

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
        pyqCount: pyqCountMap.get(ch.id) || 0,
        total: counts.MUST_DO + counts.HIGH_YIELD + counts.OPTIONAL,
        counts,
        evergreenCount: evergreenMap.get(ch.id) || 0,
        subtopics: Object.values(subMap).sort((a, b) => b.total - a.total),
        gaps,
      }
    })

    // Sort chapters strictly by 5-year NABARD PYQ frequency (highest first)
    payload.sort(
      (a, b) =>
        b.pyqCount - a.pyqCount ||
        b.counts.MUST_DO - a.counts.MUST_DO ||
        a.name.localeCompare(b.name)
    )

    const sortedAllChapters = allChapters
      .map(ch => ({ ...ch, pyqCount: pyqCountMap.get(ch.id) || 0 }))
      .sort((a, b) => b.pyqCount - a.pyqCount || a.name.localeCompare(b.name))

    return NextResponse.json({ isAdmin, chapters: payload, allChapters: sortedAllChapters })
  } catch (err) {
    console.error('Error in GET /api/last-minute:', err)
    return NextResponse.json(
      { error: 'Failed to load Last Minute Practice summary' },
      { status: 500 }
    )
  }
}
