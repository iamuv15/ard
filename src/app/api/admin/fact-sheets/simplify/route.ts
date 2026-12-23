import { NextRequest, NextResponse } from 'next/server'
import { checkAdminAuth } from '@/lib/adminAuth'
import { callGeminiJson } from '@/lib/geminiPool'

export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest) {
  if (!(await checkAdminAuth())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const body = await request.json()
    const term = String(body.term || '').trim()
    const definition = String(body.definition || '').trim()

    if (!term && !definition) {
      return NextResponse.json({ error: 'Missing term or definition' }, { status: 400 })
    }

    const prompt = `Explain this agriculture / NABARD exam definition in ONE crystal-clear, super-simple sentence (max 28 words) so a student grasps it instantly. Include a tiny relatable example only if helpful. No fluff, no preamble.

Term: ${term}
Definition: ${definition}

Return strict JSON ONLY:
{ "simplified": "..." }`

    const { data } = await callGeminiJson<{ simplified?: string }>({
      parts: [{ text: prompt }],
      temperature: 0.2,
    })

    const simplified = String(data.simplified || '').trim()
    if (!simplified) {
      return NextResponse.json({ error: 'Empty AI response' }, { status: 500 })
    }

    return NextResponse.json({ simplified })
  } catch (error) {
    console.error('[admin/fact-sheets/simplify] Error:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to simplify definition' },
      { status: 500 }
    )
  }
}
