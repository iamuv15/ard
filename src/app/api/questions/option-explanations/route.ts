import { NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { getUserSession } from '@/lib/auth'

const OPTION_KEYS = ['A', 'B', 'C', 'D', 'E'] as const
type OptionKey = (typeof OPTION_KEYS)[number]

const EXP_FIELD_MAP: Record<OptionKey, 'explanationA' | 'explanationB' | 'explanationC' | 'explanationD' | 'explanationE'> = {
  A: 'explanationA',
  B: 'explanationB',
  C: 'explanationC',
  D: 'explanationD',
  E: 'explanationE',
}

function isValidOptionText(val?: string | null): val is string {
  return Boolean(val && val.trim() !== '' && val.trim() !== 'undefined')
}

export async function POST(request: Request) {
  try {
    const session = await getUserSession()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized. Please log in.' }, { status: 401 })
    }

    const body = await request.json()
    const questionId = typeof body?.questionId === 'number' ? body.questionId : parseInt(String(body?.questionId), 10)
    if (isNaN(questionId)) {
      return NextResponse.json({ error: 'Valid questionId is required' }, { status: 400 })
    }

    const question = await prisma.question.findUnique({
      where: { id: questionId },
      select: {
        id: true,
        questionText: true,
        optionA: true,
        optionB: true,
        optionC: true,
        optionD: true,
        optionE: true,
        explanationA: true,
        explanationB: true,
        explanationC: true,
        explanationD: true,
        explanationE: true,
        correctAnswer: true,
        explanation: true,
      },
    })

    if (!question) {
      return NextResponse.json({ error: 'Question not found' }, { status: 404 })
    }

    const correctKey = (question.correctAnswer || '').toUpperCase().trim()

    const optionTexts: Record<OptionKey, string | null | undefined> = {
      A: question.optionA,
      B: question.optionB,
      C: question.optionC,
      D: question.optionD,
      E: question.optionE,
    }

    const existingExps: Record<OptionKey, string | null> = {
      A: question.explanationA || null,
      B: question.explanationB || null,
      C: question.explanationC || null,
      D: question.explanationD || null,
      E: question.explanationE || null,
    }

    // Only fill missing non-correct options (correct option is already explained in the main rationale)
    const missingKeys: OptionKey[] = OPTION_KEYS.filter(key => {
      if (key === correctKey) return false
      if (!isValidOptionText(optionTexts[key])) return false
      return !existingExps[key] || existingExps[key]!.trim().length === 0
    })

    if (missingKeys.length === 0) {
      return NextResponse.json({
        success: true,
        cached: true,
        explanations: existingExps,
      })
    }

    const apiKey = process.env.GEMINI_API_KEY
    if (!apiKey) {
      return NextResponse.json({ error: 'GEMINI_API_KEY is not configured.' }, { status: 503 })
    }

    const allOptionsText = OPTION_KEYS.filter(k => isValidOptionText(optionTexts[k]))
      .map(k => `${k}) ${optionTexts[k]}`)
      .join('\n')

    const missingListText = missingKeys
      .map(k => `${k}) ${optionTexts[k]}`)
      .join('\n')

    const prompt = `You are an expert exam content editor helping a student understand the terms listed in a multiple-choice question's options.

QUESTION:
${question.questionText}

ALL OPTIONS:
${allOptionsText}

CORRECT ANSWER: Option ${correctKey}
MAIN EXPLANATION (for context only): ${question.explanation || 'None provided'}

TASK:
Provide a concise meaning/definition ONLY for these options:
${missingListText}

STRICT RULES:
1. Do NOT explain why an option is incorrect or compare it to the correct answer (no "Incorrect because...", "This is wrong...", "Unlike Option B...").
2. Simply explain WHAT each option means in 1 to 2 short, factual sentences.
3. Use the question's context when needed to clarify what the term/value refers to.
4. If an option is clearly fabricated, nonsensical, or has no real-world/academic meaning in this context, state that plainly in one short sentence (e.g., "Fabricated distractor with no established meaning in this context.").
5. Remove any citation tags like [cite: xx].
6. Return ONLY valid JSON with these exact keys: ${missingKeys.map(k => `"${k}"`).join(', ')}.`

    const callGemini = async (modelName: string) => {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${apiKey}`
      return fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.2,
            maxOutputTokens: 600,
            responseMimeType: 'application/json',
          },
        }),
      })
    }

    const model = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite'
    let response = await callGemini(model)

    if (response.status === 404 && model !== 'gemini-3.5-flash') {
      response = await callGemini('gemini-3.5-flash')
    }

    if (!response.ok) {
      const errText = await response.text().catch(() => '')
      console.error('Gemini option-explanations error:', response.status, errText)
      return NextResponse.json({ error: 'Failed to generate option explanations.' }, { status: 502 })
    }

    const data = await response.json()
    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || ''

    let parsed: Record<string, unknown>
    try {
      const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim()
      parsed = JSON.parse(cleaned)
    } catch {
      console.error('Failed to parse Gemini option-explanations JSON:', rawText)
      return NextResponse.json({ error: 'AI returned an unexpected format. Please try again.' }, { status: 502 })
    }

    const updateData: Record<string, string> = {}
    const merged: Record<OptionKey, string | null> = { ...existingExps }

    for (const key of missingKeys) {
      const val = parsed[key]
      if (typeof val === 'string' && val.trim().length > 0) {
        const cleanedVal = val.replace(/\[cite:\s*\d+\]/gi, '').trim()
        updateData[EXP_FIELD_MAP[key]] = cleanedVal
        merged[key] = cleanedVal
      }
    }

    if (Object.keys(updateData).length === 0) {
      return NextResponse.json({ error: 'Could not extract option explanations.' }, { status: 502 })
    }

    await prisma.question.update({
      where: { id: questionId },
      data: updateData,
    })

    return NextResponse.json({
      success: true,
      cached: false,
      explanations: merged,
    })
  } catch (error) {
    console.error('Error generating option explanations:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
