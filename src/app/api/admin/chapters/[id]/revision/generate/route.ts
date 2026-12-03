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

    const keywordSourceText = hasApprovedPhoto
      ? `${approvedPhoto?.title || ''} ${approvedPhoto?.extractedContent || ''} ${approvedPhoto?.adminTweaks || ''} ${topicHint}`
      : `${prompt} ${topicHint}`

    // Pull 100%-indexed chapter quiz ledger + matched raw MCQ evidence
    const ledger = await getOrMineChapterQuizLedger(chapterId)
    const { selectedFacts, matchedQuestionIds } = selectRelevantLedgerFacts(
      ledger.facts,
      keywordSourceText,
      130
    )

    const keywords = keywordSourceText
      .toLowerCase()
      .split(/\W+/)
      .filter(w => w.length >= 3)
      .slice(0, 8)

    const mcqContext = await fetchRawQuestionsContext(
      chapterId,
      matchedQuestionIds,
      keywords,
      70
    )

    const ledgerContext = formatLedgerFactsForPrompt(selectedFacts)

    const systemPrompt = `You are a NABARD Grade A / ICAR ARD exam content architect creating comprehensive yet skimmable Quick Revision sheets.
Rules:
1. ZERO walls of text. Produce high-density, exam-accurate data strictly formatted as either a TABLE/COMPARISON/MATRIX or a Mermaid FLOWCHART.
2. NEVER include any "Exam Trap", "Common Mistake", or "Alert" sections.
3. Keep cells crisp (2-14 words where possible) so a student can use "Blur Answers" active recall mode cleanly (Column 0 = entity/parameter name; Columns 1+ = testable attributes/numbers/facts).
4. **CRITICAL — Deep Quiz Enrichment & Synonyms**:
   - Incorporate ALL relevant facts, metrics, rows, and alternate terminology from the **Chapter Quiz Knowledge Ledger** and **Raw Portal MCQs** below!
   - If different MCQs use different synonyms for the same concept (e.g., "Boarling" and "Piglet"), include BOTH cleanly inside the cell ("**Boarling / Piglet**").
   - Do not omit edge-case species/categories or numeric thresholds tested in the quizzes!
5. **CRITICAL — Highlight Important / Bold Facts**: Any terms, numbers, exceptions, or statements marked bold (\`**...**\`) in the approved content (or printed in bold/underlined/highlighted style in source photos) MUST remain wrapped in \`**...**\` inside table cells, \`keyTakeaway\`, and \`notes\` so students see them highlighted! Inside Mermaid node labels (\`["..."]\`), use HTML \`<b>...</b>\` tags instead of asterisks for those important items.
6. If assetType is FLOWCHART:
   - Output valid Mermaid v11 syntax starting with "flowchart TD" or "flowchart LR".
   - Always quote every node label cleanly with double quotes, e.g. A["Soil Salinity (EC > 4 dS/m)"] -->|"Low Na+"| B["Saline Soil (pH < 8.5)"].
   - Use 6 to 16 clear nodes max; avoid raw unquoted parentheses inside [...].
7. Canonical chapter topics available: ${canonicalTopics.length > 0 ? canonicalTopics.join(', ') : chapter.name}.
   Pick the best matching canonical topic (or use "${topicHint}" if provided).
8. Output STRICT JSON ONLY matching this exact schema:
{
  "title": "Short crisp title (max 70 chars)",
  "subtitle": "1 concise line explaining what this sheet covers",
  "topic": "Matching canonical topic name",
  "assetType": "TABLE" | "COMPARISON" | "MATRIX" | "FLOWCHART",
  "keywords": ["6 to 12 high-yield searchable keywords/acronyms from this asset"],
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
    : 'None added (use extracted content + quiz ledger facts).'
}
${approvedPhoto?.adminTweaks ? `\nADMIN FINAL TWEAKS:\n${approvedPhoto.adminTweaks}` : ''}`
      : `ADMIN INSTRUCTION:\n"${prompt}"`

    const fullPrompt = `${systemPrompt}

CHAPTER: ${chapter.name}
REQUESTED FORMAT: ${requestedType === 'AUTO' ? 'Choose TABLE, COMPARISON, MATRIX, or FLOWCHART based on what makes this clearest to skim' : requestedType}
${topicHint ? `PREFERRED TOPIC: ${topicHint}\n` : ''}${photoSection}

EXHAUSTIVE CHAPTER QUIZ KNOWLEDGE LEDGER (mined across all ${ledger.questionCount} MCQs — make sure tested entities & synonyms are represented!):
${ledgerContext}

RAW SUPPORTING MCQs FROM OUR CHAPTER PORTAL (${matchedQuestionIds.length} linked Qs, top sample shown):
${mcqContext || 'No direct keyword matches sampled; use ledger + authoritative ICAR/NABARD ARD facts.'}`

    const rawPhotoList = hasApprovedPhoto
      ? Array.isArray(approvedPhoto?.images) && approvedPhoto.images.length > 0
        ? approvedPhoto.images
        : approvedPhoto?.imageBase64
        ? [{ imageBase64: approvedPhoto.imageBase64, mimeType: approvedPhoto.mimeType }]
        : []
      : []

    const parts: GeminiPart[] = [{ text: fullPrompt }]
    for (const img of rawPhotoList.slice(0, 8)) {
      const cleaned = String(img?.imageBase64 || '').replace(/^data:[^;]+;base64,/, '')
      if (cleaned.length > 100) {
        parts.push({
          inlineData: {
            mimeType: img?.mimeType || 'image/jpeg',
            data: cleaned,
          },
        })
      }
    }

    const { data } = await callGeminiJson<Record<string, unknown>>({
      parts,
      temperature: 0.2,
    })

    return NextResponse.json({
      draft: data,
      ledgerQuestionCount: ledger.questionCount,
    })
  } catch (error) {
    console.error('[admin/revision/generate] Error:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to generate revision asset' },
      { status: 500 }
    )
  }
}
