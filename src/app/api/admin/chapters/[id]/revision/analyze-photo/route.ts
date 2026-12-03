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
  const firstBrace = cleaned.indexOf('{')
  const lastBrace = cleaned.lastIndexOf('}')
  if (firstBrace === -1 || lastBrace === -1) {
    throw new Error('Model did not return valid JSON')
  }
  return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1))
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
    const rawImagesInput = Array.isArray(body.images)
      ? body.images
      : body.imageBase64
      ? [{ imageBase64: body.imageBase64, mimeType: body.mimeType }]
      : []

    const parsedImages = rawImagesInput
      .slice(0, 8)
      .map((img: { imageBase64?: unknown; mimeType?: unknown }) => ({
        mimeType: String(img?.mimeType || 'image/jpeg').trim() || 'image/jpeg',
        data: String(img?.imageBase64 || '')
          .trim()
          .replace(/^data:[^;]+;base64,/, ''),
      }))
      .filter((img: { mimeType: string; data: string }) => img.data.length >= 100)

    const adminFocus = String(body.adminFocus || '').trim()
    const preferredFormat = String(body.preferredFormat || 'AUTO').toUpperCase()

    if (parsedImages.length === 0) {
      return NextResponse.json(
        { error: 'Please upload at least one valid photo.' },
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

    // Sample existing chapter question topics & stems so AI can suggest authentic exam value additions
    const sampleQuestions = await prisma.question.findMany({
      where: { quiz: { chapterId } },
      take: 30,
      select: { topic: true, questionText: true },
    })

    const sampleContext = sampleQuestions
      .slice(0, 20)
      .map(q => `- (${q.topic || 'General'}) ${q.questionText.slice(0, 110)}`)
      .join('\n')

    const keys = getGeminiKeys()
    if (keys.length === 0) {
      return NextResponse.json({ error: 'Missing Gemini API keys' }, { status: 500 })
    }

    const analysisPrompt = `You are a NABARD Grade A (ARD) & ICAR Exam Content Architect.
An admin uploaded ${parsedImages.length} photo(s)/screenshot(s) of study material for the chapter "${chapter.name}".

Your task has TWO parts (DO NOT build the final website table yet—this is Step 1 for admin review & approval):
1. **Extract & Distill Across ALL Photos**: Read ALL facts, figures, classifications, thresholds, and steps across ALL ${parsedImages.length} uploaded image(s) in order and synthesize them accurately. Condense them into crisp, revision-friendly bullet points (NO prose paragraphs/walls of text). Keep exact numbers/units intact.
   - **CRITICAL (Bold / Highlighted Information)**: Notice any **bold**, **underlined**, **highlighted**, **boxed**, **italicized**, or **starred** words, numbers, classifications, or key statements in the images! Those mark high-priority facts that students MUST remember. Wrap all such bold/highlighted/important terms or figures in markdown bold (\`**important term**\`) inside \`extractedContent\`.
2. **Recommend Value Additions**: Compare the combined images' content against NABARD Grade A / ICAR ARS / AFO exam standards and our chapter's quiz topics below, and recommend **4 to 6 concrete value-addition points** that would upgrade this revision sheet (e.g., missing numeric thresholds, important Indian examples/varieties, missing comparison column/dimension, classification hierarchy clarification, or commonly asked related parameter).
   - Keep suggestions concrete and factual (give the actual added fact/column/threshold in detail!).
   - NEVER use "Exam Trap", "Common Mistake", or clickbait wording.

${adminFocus ? `ADMIN FOCUS NOTE: "${adminFocus}"\n` : ''}PREFERRED FORMAT HINT: ${preferredFormat}
CANONICAL TOPICS IN "${chapter.name}": ${canonicalTopics.length > 0 ? canonicalTopics.join(', ') : chapter.name}

SAMPLE MCQs FROM THIS CHAPTER (for exam relevance reference):
${sampleContext || 'No sample MCQs available.'}

Output STRICT JSON ONLY matching this exact schema:
{
  "extractedTitle": "Short descriptive title covering all uploaded images (max 70 chars)",
  "detectedTopic": "Best matching canonical topic from the list above",
  "recommendedFormat": "TABLE" | "COMPARISON" | "MATRIX" | "FLOWCHART",
  "formatReason": "1 concise sentence explaining why this visual format suits the content best",
  "extractedContent": "Crisp bulleted summary of ALL facts extracted across the photo(s), with **bold/highlighted facts** wrapped in **...** (multiline string using '- ' bullets)",
  "valueAdditions": [
    {
      "id": "va_1",
      "category": "Missing Metric" | "Exam Benchmark" | "Added Dimension" | "Indian Context" | "Structural Clarity",
      "title": "Short 3-6 word heading of what to add",
      "detail": "Exact factual value-addition point, figure, or column to enrich the revision sheet"
    }
  ]
}`

    const model = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite'
    let parsed: Record<string, unknown> | null = null
    let lastError = 'Photo analysis failed'

    const imageParts = parsedImages.map((img: { mimeType: string; data: string }) => ({
      inlineData: {
        mimeType: img.mimeType,
        data: img.data,
      },
    }))

    const maxAttempts = Math.min(keys.length + 1, 3)
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const apiKey = getNextApiKey(keys)
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`

      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [
              {
                parts: [{ text: analysisPrompt }, ...imageParts],
              },
            ],
            generationConfig: {
              temperature: 0.2,
              responseMimeType: 'application/json',
            },
          }),
        })

        if (!res.ok) {
          lastError = `Gemini Vision error ${res.status}: ${(await res.text()).slice(0, 180)}`
          continue
        }

        const data = await res.json()
        const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text
        if (!rawText) {
          lastError = 'Empty response from Gemini Vision'
          continue
        }

        parsed = extractJsonObject(rawText)
        break
      } catch (err: unknown) {
        lastError = err instanceof Error ? err.message : 'Vision request failed'
      }
    }

    if (!parsed) {
      return NextResponse.json({ error: lastError }, { status: 502 })
    }

    return NextResponse.json({ analysis: parsed })
  } catch (error) {
    console.error('[admin/revision/analyze-photo] Error:', error)
    return NextResponse.json({ error: 'Failed to analyze uploaded photo' }, { status: 500 })
  }
}
