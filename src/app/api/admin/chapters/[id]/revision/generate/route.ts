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

function extractJsonObject(raw: string): Record<string, unknown> {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()
  return JSON.parse(cleaned)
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
    const prompt = String(body.prompt || '').trim()
    const requestedType = String(body.assetType || 'AUTO').toUpperCase()
    const topicHint = String(body.topic || '').trim()
    const approvedPhoto = body.approvedPhotoContent as
      | {
          title?: string
          extractedContent?: string
          approvedAdditions?: Array<{ title?: string; detail?: string }>
          adminTweaks?: string
          images?: Array<{ imageBase64?: string; mimeType?: string }>
          imageBase64?: string
          mimeType?: string
        }
      | undefined

    const hasApprovedPhoto = Boolean(
      approvedPhoto && String(approvedPhoto.extractedContent || '').trim().length >= 4
    )

    if (!hasApprovedPhoto && prompt.length < 4) {
      return NextResponse.json(
        { error: 'Please describe the table, comparison, or flowchart to generate.' },
        { status: 400 }
      )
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
      },
    })
    if (!chapter) {
      return NextResponse.json({ error: 'Chapter not found' }, { status: 404 })
    }

    const canonicalTopics = Array.from(
      new Set(chapter.quizzes.map(q => q.topic?.trim()).filter((t): t is string => Boolean(t)))
    )

    // Pull a compact sample of related MCQs in this chapter so the table/flowchart matches exam facts
    const keywordSourceText = hasApprovedPhoto
      ? `${approvedPhoto?.title || ''} ${approvedPhoto?.extractedContent || ''} ${approvedPhoto?.adminTweaks || ''}`
      : prompt
    const keywords = keywordSourceText
      .toLowerCase()
      .split(/\W+/)
      .filter(w => w.length >= 3)
      .slice(0, 6)

    const sampleQuestions = await prisma.question.findMany({
      where: {
        quiz: { chapterId },
        ...(keywords.length > 0
          ? {
              OR: keywords.map(kw => ({
                questionText: { contains: kw, mode: 'insensitive' as const },
              })),
            }
          : {}),
      },
      take: 25,
      select: {
        topic: true,
        questionText: true,
        correctAnswer: true,
        optionA: true,
        optionB: true,
        optionC: true,
        optionD: true,
        explanation: true,
      },
    })

    const mcqContext = sampleQuestions
      .map((q, idx) => {
        const key = (q.correctAnswer || '').trim().toUpperCase()
        const ans =
          key === 'A'
            ? q.optionA
            : key === 'B'
            ? q.optionB
            : key === 'C'
            ? q.optionC
            : key === 'D'
            ? q.optionD
            : q.correctAnswer
        return `[${idx + 1}] (${q.topic || 'General'}) ${q.questionText.slice(0, 140)} -> Ans: ${(ans || '').slice(0, 90)}`
      })
      .join('\n')

    const keys = getGeminiKeys()
    if (keys.length === 0) {
      return NextResponse.json(
        { error: 'Missing Gemini API keys' },
        { status: 500 }
      )
    }

    const systemPrompt = `You are a NABARD Grade A / ICAR ARD exam content architect creating skimmable Quick Revision sheets.
Rules:
1. ZERO walls of text. Produce high-density, exam-accurate data strictly formatted as either a TABLE/COMPARISON/MATRIX or a Mermaid FLOWCHART.
2. NEVER include any "Exam Trap", "Common Mistake", or "Alert" sections.
3. Keep cells crisp (2-12 words where possible) so a student can use "Blur Answers" active recall mode cleanly (Column 0 = entity/parameter name; Columns 1+ = testable attributes/numbers/facts).
4. **CRITICAL — Highlight Important / Bold Facts**: Any terms, numbers, exceptions, or statements marked bold (\`**...**\`) in the approved content (or printed in bold/underlined/highlighted style in source photos) MUST remain wrapped in \`**...**\` inside table cells, \`keyTakeaway\`, and \`notes\` so students see them highlighted! Inside Mermaid node labels (\`["..."]\`), use HTML \`<b>...</b>\` tags instead of asterisks for those important items.
5. If assetType is FLOWCHART:
   - Output valid Mermaid v11 syntax starting with "flowchart TD" or "flowchart LR".
   - Always quote every node label cleanly with double quotes, e.g. A["Soil Salinity (EC > 4 dS/m)"] -->|"Low Na+"| B["Saline Soil (pH < 8.5)"].
   - Use 6 to 16 clear nodes max; avoid raw unquoted parentheses inside [...].
5. Canonical chapter topics available: ${canonicalTopics.length > 0 ? canonicalTopics.join(', ') : chapter.name}.
   Pick the best matching canonical topic (or use "${topicHint}" if provided).
6. Output STRICT JSON ONLY matching this exact schema:
{
  "title": "Short crisp title (max 70 chars)",
  "subtitle": "1 concise line explaining what this sheet covers",
  "topic": "Matching canonical topic name",
  "assetType": "TABLE" | "COMPARISON" | "MATRIX" | "FLOWCHART",
  "keywords": ["6 to 10 high-yield searchable keywords/acronyms from this asset"],
  "content": {
    // IF TABLE / COMPARISON / MATRIX:
    "columns": ["Column 1 (Parameter)", "Column 2", "..."],
    "rows": [["Row 1 Col 1", "Row 1 Col 2", "..."]],
    "keyTakeaway": "Optional 1-sentence factual synthesis (no exam trap wording)",
    "notes": "Optional brief unit/formula clarification"
    // OR IF FLOWCHART:
    "mermaidCode": "flowchart TD\\n  A[\\\"...\\\"] --> B[\\\"...\\\"]",
    "keyTakeaway": "Optional 1-sentence synthesis",
    "legend": "Optional 1-line legend for abbreviations used"
  }
}`

    const photoSection = hasApprovedPhoto
      ? `APPROVED PHOTO EXTRACTION (${approvedPhoto?.title || 'Uploaded Content'}):
${approvedPhoto?.extractedContent}

ADMIN-APPROVED VALUE ADDITIONS TO INCORPORATE:
${
  (approvedPhoto?.approvedAdditions || []).length > 0
    ? (approvedPhoto?.approvedAdditions || [])
        .map((va, i) => `${i + 1}. ${va.title || ''}: ${va.detail || ''}`)
        .join('\n')
    : 'None added (use extracted content strictly).'
}
${approvedPhoto?.adminTweaks ? `\nADMIN FINAL TWEAKS:\n${approvedPhoto.adminTweaks}` : ''}`
      : `ADMIN INSTRUCTION:\n"${prompt}"`

    const fullPrompt = `${systemPrompt}

CHAPTER: ${chapter.name}
REQUESTED FORMAT: ${requestedType === 'AUTO' ? 'Choose TABLE, COMPARISON, MATRIX, or FLOWCHART based on what makes this clearest to skim' : requestedType}
${topicHint ? `PREFERRED TOPIC: ${topicHint}\n` : ''}${photoSection}

RELEVANT MCQs FROM OUR CHAPTER PORTAL (cross-verify numbers/classifications with these):
${mcqContext || 'No direct keyword matches sampled; use authoritative ICAR/NABARD ARD facts.'}`

    const rawPhotoList = hasApprovedPhoto
      ? Array.isArray(approvedPhoto?.images) && approvedPhoto.images.length > 0
        ? approvedPhoto.images
        : approvedPhoto?.imageBase64
        ? [{ imageBase64: approvedPhoto.imageBase64, mimeType: approvedPhoto.mimeType }]
        : []
      : []

    const contentParts: Array<Record<string, unknown>> = [{ text: fullPrompt }]
    for (const img of rawPhotoList.slice(0, 8)) {
      const cleaned = String(img?.imageBase64 || '').replace(/^data:[^;]+;base64,/, '')
      if (cleaned.length > 100) {
        contentParts.push({
          inlineData: {
            mimeType: img?.mimeType || 'image/jpeg',
            data: cleaned,
          },
        })
      }
    }

    const model = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite'
    let generated: Record<string, unknown> | null = null
    let lastError = 'AI generation failed'

    const maxAttempts = Math.min(keys.length + 1, 3)
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const apiKey = getNextApiKey(keys)
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: contentParts }],
            generationConfig: {
              temperature: 0.2,
              responseMimeType: 'application/json',
            },
          }),
        })

        if (!res.ok) {
          lastError = `Gemini API error ${res.status}: ${(await res.text()).slice(0, 180)}`
          continue
        }

        const data = await res.json()
        const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text
        if (!rawText) {
          lastError = 'Empty Gemini response'
          continue
        }

        generated = extractJsonObject(rawText)
        break
      } catch (err: unknown) {
        lastError = err instanceof Error ? err.message : 'Request failed'
      }
    }

    if (!generated) {
      return NextResponse.json({ error: lastError }, { status: 502 })
    }

    return NextResponse.json({ draft: generated })
  } catch (error) {
    console.error('[admin/revision/generate] Error:', error)
    return NextResponse.json({ error: 'Failed to generate revision asset' }, { status: 500 })
  }
}
