import { NextRequest, NextResponse } from 'next/server'
import prisma from '@/lib/prisma'

function levenshteinDistance(a: string, b: string): number {
  const m = a.length
  const n = b.length
  if (m === 0) return n
  if (n === 0) return m
  const dp: number[] = Array.from({ length: n + 1 }, (_, i) => i)
  for (let i = 1; i <= m; i++) {
    let prev = dp[0]
    dp[0] = i
    for (let j = 1; j <= n; j++) {
      const temp = dp[j]
      if (a[i - 1] === b[j - 1]) {
        dp[j] = prev
      } else {
        dp[j] = 1 + Math.min(prev, dp[j], dp[j - 1])
      }
      prev = temp
    }
  }
  return dp[n]
}

export async function GET(request: NextRequest) {
  try {
    const qRaw = request.nextUrl.searchParams.get('q') || ''
    const q = qRaw.trim()

    if (q.length < 1) {
      return NextResponse.json({
        query: '',
        matches: [],
        relatedSuggestions: [],
        googleSearchUrl: null,
      })
    }

    const qLower = q.toLowerCase()
    const googleSearchUrl = `https://www.google.com/search?q=${encodeURIComponent(`${q} agriculture`)}`

    // Fast Postgres query using exact/alias/substring + pg_trgm similarity
    const trgmRows = await prisma.$queryRawUnsafe<
      Array<{
        id: number
        term: string
        slug: string
        category: string
        subCategory: string | null
        definition: string
        aliases: string[]
        relatedTerms: string[]
        audioTrackId: string | null
        chapterId: number
        chapterName: string
        simScore: number
      }>
    >(
      `
      SELECT
        c.id,
        c.term,
        c.slug,
        c.category,
        c."subCategory",
        c.definition,
        c.aliases,
        c."relatedTerms",
        c."audioTrackId",
        c."chapterId",
        ch.name AS "chapterName",
        GREATEST(
          similarity(lower(c.term), lower($1)),
          CASE WHEN EXISTS (
            SELECT 1 FROM unnest(c.aliases) a WHERE lower(a) = lower($1)
          ) THEN 1.0 ELSE 0.0 END,
          CASE WHEN lower(c.term) = lower($1) THEN 1.0
               WHEN lower(c.term) LIKE lower($1) || '%' THEN 0.92
               WHEN lower(c.term) LIKE '%' || lower($1) || '%' THEN 0.78
               ELSE 0.0 END
        )::float AS "simScore"
      FROM public."ChapterConcept" c
      JOIN public."Chapter" ch ON ch.id = c."chapterId"
      WHERE c."isPublished" = true
        AND (
          lower(c.term) LIKE '%' || lower($1) || '%'
          OR similarity(lower(c.term), lower($1)) > 0.18
          OR EXISTS (
            SELECT 1 FROM unnest(c.aliases) a
            WHERE lower(a) = lower($1) OR lower(a) LIKE lower($1) || '%'
          )
        )
      ORDER BY "simScore" DESC, length(c.term) ASC
      LIMIT 15
      `,
      q
    )

    let candidates = trgmRows

    // Fallback Levenshtein sweep across all published concept terms if pg_trgm found < 3 hits (catches short typos like "pH", "pedolgy")
    if (candidates.length < 3 && qLower.length >= 3) {
      const allTerms = await prisma.chapterConcept.findMany({
        where: { isPublished: true },
        select: {
          id: true,
          term: true,
          slug: true,
          category: true,
          subCategory: true,
          definition: true,
          aliases: true,
          relatedTerms: true,
          audioTrackId: true,
          chapterId: true,
          chapter: { select: { name: true } },
        },
      })

      const existingIds = new Set(candidates.map((c) => c.id))
      const fuzzyHits: typeof candidates = []

      for (const item of allTerms) {
        if (existingIds.has(item.id)) continue
        const tLower = item.term.toLowerCase()
        const words = tLower.split(/[\s\-()]+/).filter(Boolean)

        let bestScore = 0
        // Check alias exact/prefix
        for (const a of item.aliases || []) {
          if (a.toLowerCase() === qLower) bestScore = Math.max(bestScore, 1.0)
        }
        // Compare against full term and individual words for spelling errors
        const distFull = levenshteinDistance(qLower, tLower)
        const maxLenFull = Math.max(qLower.length, tLower.length)
        bestScore = Math.max(bestScore, 1 - distFull / maxLenFull)

        for (const w of words) {
          if (w.length < 3) continue
          const distW = levenshteinDistance(qLower, w)
          const ratio = 1 - distW / Math.max(qLower.length, w.length)
          if (distW <= 2 && ratio >= 0.55) {
            bestScore = Math.max(bestScore, ratio * 0.9)
          }
        }

        if (bestScore >= 0.48) {
          fuzzyHits.push({
            id: item.id,
            term: item.term,
            slug: item.slug,
            category: item.category,
            subCategory: item.subCategory,
            definition: item.definition,
            aliases: item.aliases || [],
            relatedTerms: item.relatedTerms || [],
            audioTrackId: item.audioTrackId,
            chapterId: item.chapterId,
            chapterName: item.chapter.name,
            simScore: bestScore,
          })
        }
      }

      fuzzyHits.sort((a, b) => b.simScore - a.simScore)
      candidates = [...candidates, ...fuzzyHits.slice(0, 8)]
    }

    const topMatches = candidates.slice(0, 8)
    const matchedTermsLower = new Set(topMatches.map((m) => m.term.toLowerCase()))

    // Gather related term suggestions from topMatches' relatedTerms + same subCategory neighbors
    const relatedTermNames = new Set<string>()
    for (const m of topMatches.slice(0, 3)) {
      for (const rt of m.relatedTerms || []) {
        if (rt && !matchedTermsLower.has(rt.toLowerCase())) {
          relatedTermNames.add(rt)
        }
      }
    }

    let relatedSuggestions: Array<{
      id: number
      term: string
      slug: string
      chapterId: number
      chapterName: string
    }> = []

    if (relatedTermNames.size > 0) {
      const foundRelated = await prisma.chapterConcept.findMany({
        where: {
          isPublished: true,
          term: { in: Array.from(relatedTermNames), mode: 'insensitive' },
        },
        select: {
          id: true,
          term: true,
          slug: true,
          chapterId: true,
          chapter: { select: { name: true } },
        },
        take: 8,
      })
      relatedSuggestions = foundRelated.map((r) => ({
        id: r.id,
        term: r.term,
        slug: r.slug,
        chapterId: r.chapterId,
        chapterName: r.chapter.name,
      }))
    }

    // If still sparse, pull neighbor concepts in the same subCategory as top match
    if (relatedSuggestions.length < 4 && topMatches.length > 0 && topMatches[0].subCategory) {
      const neighbors = await prisma.chapterConcept.findMany({
        where: {
          isPublished: true,
          chapterId: topMatches[0].chapterId,
          subCategory: topMatches[0].subCategory,
          id: { notIn: [...topMatches.map((m) => m.id), ...relatedSuggestions.map((r) => r.id)] },
        },
        select: {
          id: true,
          term: true,
          slug: true,
          chapterId: true,
          chapter: { select: { name: true } },
        },
        take: 6 - relatedSuggestions.length,
      })
      for (const n of neighbors) {
        relatedSuggestions.push({
          id: n.id,
          term: n.term,
          slug: n.slug,
          chapterId: n.chapterId,
          chapterName: n.chapter.name,
        })
      }
    }

    return NextResponse.json({
      query: q,
      matches: topMatches.map((m) => ({
        id: m.id,
        term: m.term,
        slug: m.slug,
        category: m.category,
        subCategory: m.subCategory,
        definition: m.definition,
        aliases: m.aliases || [],
        hasAudio: Boolean(m.audioTrackId),
        chapterId: m.chapterId,
        chapterName: m.chapterName,
      })),
      relatedSuggestions,
      googleSearchUrl,
    })
  } catch (error) {
    console.error('GET /api/concepts/search error:', error)
    return NextResponse.json({ error: 'Search failed' }, { status: 500 })
  }
}
