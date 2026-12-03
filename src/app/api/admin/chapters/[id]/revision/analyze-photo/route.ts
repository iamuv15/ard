import { NextRequest, NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { checkAdminAuth } from '@/lib/adminAuth'
import { callGeminiJson, type GeminiPart } from '@/lib/geminiPool'
import {
  fetchRawQuestionsContext,
  formatLedgerFactsForPrompt,
  getOrMineChapterQuizLedger,
  selectRelevantLedgerFacts,
} from '@/lib/chapterQuizMiner'

export const maxDuration = 60
export const dynamic = 'force-dynamic'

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

    // Deep quiz ledger (auto-mines all chapter MCQs once if not cached yet)
    const ledger = await getOrMineChapterQuizLedger(chapterId)
    const searchHint = `${adminFocus} ${preferredFormat}`
    const { selectedFacts, matchedQuestionIds } = selectRelevantLedgerFacts(
      ledger.facts,
      searchHint,
      100
    )
    const rawSampleContext = await fetchRawQuestionsContext(
      chapterId,
      matchedQuestionIds,
      adminFocus.toLowerCase().split(/\W+/).filter(Boolean),
      40
    )

    const analysisPrompt = `You are a NABARD Grade A (ARD) & ICAR Exam Content Architect.
An admin uploaded ${parsedImages.length} photo(s)/screenshot(s) of study material for the chapter "${chapter.name}".

Your task has TWO parts (DO NOT build the final website table yet—this is Step 1 for admin review & approval):
1. **Extract & Distill Across ALL Photos**: Read ALL facts, figures, classifications, thresholds, and steps across ALL ${parsedImages.length} uploaded image(s) in order and synthesize them accurately. Condense them into crisp, revision-friendly bullet points (NO prose paragraphs/walls of text). Keep exact numbers/units intact.
   - **CRITICAL (Bold / Highlighted Information)**: Notice any **bold**, **underlined**, **highlighted**, **boxed**, **italicized**, or **starred** words, numbers, classifications, or key statements in the images! Those mark high-priority facts that students MUST remember. Wrap all such bold/highlighted/important terms or figures in markdown bold (\`**important term**\`) inside \`extractedContent\`.
2. **Recommend Value Additions (Backed by Full Chapter Quiz Bank)**: Compare the combined images' content against the **Full Chapter Quiz Knowledge Ledger (${ledger.questionCount} MCQs analyzed)** and NABARD/ICAR standards below, and recommend **4 to 7 concrete value-addition points** that enrich the uploaded content:
   - Specifically highlight **missing synonyms** tested in our quizzes (e.g., if the photo says "Piglet" but a quiz asks "Boarling", suggest adding "Boarling / Piglet"!).
   - Highlight **missing rows/species/categories, numeric thresholds, Indian breeds/varieties, or extra columns** tested in our portal's quizzes!
   - Keep suggestions concrete and factual (give the actual added fact/column/threshold in detail!).
   - NEVER use "Exam Trap", "Common Mistake", or clickbait wording.

${adminFocus ? `ADMIN FOCUS NOTE: "${adminFocus}"\n` : ''}PREFERRED FORMAT HINT: ${preferredFormat}
CANONICAL TOPICS IN "${chapter.name}": ${canonicalTopics.length > 0 ? canonicalTopics.join(', ') : chapter.name}

CHAPTER QUIZ KNOWLEDGE LEDGER (${ledger.questionCount} total MCQs indexed):
${formatLedgerFactsForPrompt(selectedFacts)}

RAW QUIZ EVIDENCE SAMPLE:
${rawSampleContext || 'No raw MCQs sampled.'}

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
      "category": "Quiz Bank Gap" | "Synonym / Term" | "Missing Metric" | "Added Dimension" | "Indian Context",
      "title": "Short 3-6 word heading of what to add",
      "detail": "Exact factual value-addition point, synonym, figure, or column to enrich the revision sheet (mention MCQ backing if present)"
    }
  ]
}`

    const parts: GeminiPart[] = [
      { text: analysisPrompt },
      ...parsedImages.map((img: { mimeType: string; data: string }) => ({
        inlineData: {
          mimeType: img.mimeType,
          data: img.data,
        },
      })),
    ]

    const { data } = await callGeminiJson<Record<string, unknown>>({
      parts,
      temperature: 0.2,
    })

    return NextResponse.json({
      analysis: data,
      ledgerQuestionCount: ledger.questionCount,
    })
  } catch (error) {
    console.error('[admin/revision/analyze-photo] Error:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to analyze uploaded photo' },
      { status: 500 }
    )
  }
}
