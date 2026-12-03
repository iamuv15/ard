import { NextRequest, NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import prisma from '@/lib/prisma'

export const maxDuration = 60
export const dynamic = 'force-dynamic'

let roundRobinIndex = 0

function getGeminiKeys(): string[] {
  return [
    process.env.GEMINI_API_KEY,
    process.env.GEMINI_API_KEY_2,
  ].filter((k): k is string => Boolean(k && k.trim().length > 0))
}

function getNextApiKey(keys: string[]): string {
  const key = keys[roundRobinIndex % keys.length]
  roundRobinIndex = (roundRobinIndex + 1) % keys.length
  return key
}

async function checkAdminAuth(): Promise<boolean> {
  const cookieStore = await cookies()
  const sessionCookie = cookieStore.get('admin_session')
  return Boolean(
    sessionCookie &&
      (sessionCookie.value === 'true' || sessionCookie.value === 'authenticated')
  )
}

function parseJsonFromResponse(raw: string): Record<string, unknown> | null {
  try {
    const cleaned = raw
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim()
    const firstBrace = cleaned.indexOf('{')
    const lastBrace = cleaned.lastIndexOf('}')
    if (firstBrace === -1 || lastBrace === -1) return null
    return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1))
  } catch {
    return null
  }
}

export async function POST(
  _request: NextRequest,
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

    const chapter = await prisma.chapter.findUnique({
      where: { id: chapterId },
      select: {
        id: true,
        name: true,
        quizzes: {
          where: { topic: { not: null } },
          select: { topic: true },
        },
        revisionAssets: {
          select: { id: true, title: true, topic: true, assetType: true },
        },
      },
    })

    if (!chapter) {
      return NextResponse.json({ error: 'Chapter not found' }, { status: 404 })
    }

    // Aggregate MCQ topic distribution + sample question stems across topics
    const questions = await prisma.question.findMany({
      where: { quiz: { chapterId } },
      select: { topic: true, difficulty: true, questionText: true },
      take: 450,
    })

    const topicMap = new Map<string, { total: number; hard: number; samples: string[] }>()
    for (const q of questions) {
      const t = (q.topic || 'General').trim()
      const entry = topicMap.get(t) || { total: 0, hard: 0, samples: [] }
      entry.total += 1
      if (q.difficulty === 'Hard') entry.hard += 1
      if (entry.samples.length < 4) {
        entry.samples.push(q.questionText.slice(0, 110))
      }
      topicMap.set(t, entry)
    }

    const topicSummary = Array.from(topicMap.entries())
      .sort((a, b) => b[1].total - a[1].total)
      .map(
        ([topic, stats]) =>
          `- ${topic}: ${stats.total} MCQs (${stats.hard} Hard). Sample stems: ${stats.samples.join(' | ')}`
      )
      .join('\n')

    const existingAssetsText =
      chapter.revisionAssets.length > 0
        ? chapter.revisionAssets
            .map(a => `- [${a.assetType}] ${a.title} (Topic: ${a.topic})`)
            .join('\n')
        : 'None created yet.'

    const keys = getGeminiKeys()
    if (keys.length === 0) {
      return NextResponse.json({ error: 'Missing Gemini API keys' }, { status: 500 })
    }

    const model = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite'
    const promptText = `You are a NABARD Grade A (ARD) & ICAR JRF/SRF Senior Exam Strategist.
Task:
1. Analyze our chapter "${chapter.name}" MCQ bank distribution below.
2. Search the web (current NABARD Grade A ARD, IBPS AFO, and ICAR syllabi / PYQs) for any high-yield classifications, threshold metrics, disease/nutrient charts, or decision trees in "${chapter.name}" that are frequently tested in Indian competitive agri exams.
3. Recommend 5 to 6 high-impact Quick Revision visual assets (Tables, Comparison Matrices, or Mermaid Flowcharts) that the admin should create next — prioritizing uncovered gaps and data-dense topics.
4. Do NOT duplicate assets that already exist. Do NOT suggest any "Exam Trap" sections.

OUR MCQ TOPIC COVERAGE (${questions.length} sampled questions):
${topicSummary || 'No MCQs uploaded yet.'}

EXISTING REVISION ASSETS:
${existingAssetsText}

Output ONLY strict JSON matching this exact structure (no extra commentary outside JSON):
{
  "chapterGapSummary": "2-sentence overview of where our MCQ density is highest and which syllabus areas lack quick visual revision sheets.",
  "recommendations": [
    {
      "title": "Suggested sheet title",
      "topic": "Canonical chapter topic it belongs to",
      "assetType": "TABLE" | "COMPARISON" | "MATRIX" | "FLOWCHART",
      "priority": "HIGH" | "MEDIUM",
      "whyHighYield": "1-sentence rationale referencing portal MCQ weightage or NABARD/ICAR PYQ trends",
      "draftPrompt": "Detailed ready-to-run prompt that the admin can click once to generate this exact visual table/flowchart"
    }
  ]
}`

    let parsed: Record<string, unknown> | null = null
    let webGrounded = false
    let lastError = 'Recommendation failed'

    // Try with google_search grounding first, then clean JSON fallback without tools if needed
    for (let attempt = 0; attempt < 2; attempt++) {
      const apiKey = getNextApiKey(keys)
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`
      const useSearch = attempt === 0

      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: promptText }] }],
            ...(useSearch
              ? { tools: [{ google_search: {} }] }
              : {
                  generationConfig: {
                    temperature: 0.2,
                    responseMimeType: 'application/json',
                  },
                }),
          }),
        })

        if (!res.ok) {
          lastError = `Gemini error ${res.status}: ${(await res.text()).slice(0, 180)}`
          continue
        }

        const data = await res.json()
        const parts = data?.candidates?.[0]?.content?.parts || []
        const combinedText = parts
          .map((p: { text?: string }) => p.text || '')
          .join('\n')

        const candidate = parseJsonFromResponse(combinedText)
        if (candidate && Array.isArray(candidate.recommendations)) {
          parsed = candidate
          webGrounded = useSearch
          break
        }
        lastError = 'AI returned unparseable recommendation JSON'
      } catch (err: unknown) {
        lastError = err instanceof Error ? err.message : 'Request failed'
      }
    }

    if (!parsed) {
      return NextResponse.json({ error: lastError }, { status: 502 })
    }

    return NextResponse.json({
      webGrounded,
      questionCount: questions.length,
      ...parsed,
    })
  } catch (error) {
    console.error('[admin/revision/recommend] Error:', error)
    return NextResponse.json(
      { error: 'Failed to analyze chapter gaps' },
      { status: 500 }
    )
  }
}
