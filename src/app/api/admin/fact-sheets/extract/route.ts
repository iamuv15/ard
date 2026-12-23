import { NextRequest, NextResponse } from 'next/server'
import { checkAdminAuth } from '@/lib/adminAuth'
import { callGeminiJson, type GeminiPart } from '@/lib/geminiPool'
import { makeFactSheetId, type FactSheetBlock } from '@/lib/factSheetTypes'

export const maxDuration = 60
export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest) {
  if (!(await checkAdminAuth())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const body = await request.json()
    const rawImages = Array.isArray(body.images) ? body.images : []
    const rawText = String(body.rawText || '').trim()

    const parsedImages = rawImages
      .slice(0, 6)
      .map((img: { imageBase64?: unknown; mimeType?: unknown }) => ({
        mimeType: String(img?.mimeType || 'image/jpeg').trim() || 'image/jpeg',
        data: String(img?.imageBase64 || '')
          .trim()
          .replace(/^data:[^;]+;base64,/, ''),
      }))
      .filter((img: { mimeType: string; data: string }) => img.data.length >= 100)

    if (parsedImages.length === 0 && !rawText) {
      return NextResponse.json(
        { error: 'Please upload or paste at least one screenshot or text block.' },
        { status: 400 }
      )
    }

    const prompt = `You are a precision OCR & exam fact-sheet structurer for NABARD Grade A (ARD) and agriculture exams.

The admin uploaded ${parsedImages.length} screenshot(s) of offline study notes${rawText ? ' plus some pasted text' : ''}.
These screenshots may have:
- Highlighted words, handwritten circles, underlines, or arrows
- Handwritten margin notes (e.g. "foliage -> overall appearance of plant (related to leaves)")
- Exam tags in brackets like "(NABARD 2021)", "(AFO-2021)", etc.

Your job is to create a **faithful, compact quick-revision replica** — NO extra fluff, NO filler intros, NO missing definitions!

RULES:
1. Extract EVERY definition/fact in order. Do NOT skip short items like abbreviations (e.g. VAM, Mycorrhiza).
2. Ignore visual scribbles/circles/underlines as noise, EXCEPT:
   - Wrap the key phrases that are highlighted/underlined/circled in markdown **bold** inside \`definition\`.
   - Put any handwritten margin note or arrow explanation in the item's \`note\` field (short, clean text).
   - Put any exam tag like "NABARD 2021" or "AFO-2021" in \`examTag\` (without outer parentheses).
3. Use \`bullet_list\` blocks for standalone definitions (just like the original screenshot).
4. Use a \`table\` block ONLY where a table genuinely makes revision faster (e.g. already a table in the image, or a direct comparison like "Tillage vs No-till farming", types/categories, or structured specs). Keep table cells concise!
5. Output STRICT JSON ONLY matching this exact schema:
{
  "title": "Short descriptive sheet title (3-6 words)",
  "blocks": [
    {
      "type": "bullet_list",
      "heading": null,
      "items": [
        {
          "term": "Precision farming",
          "definition": "Precision agriculture is the **use of data analysis** to help farmers improve crop production practices...",
          "examTag": "NABARD 2021",
          "note": null
        }
      ]
    },
    {
      "type": "table",
      "heading": "Tillage vs No-till Farming",
      "headers": ["Practice", "Soil Plowing", "Crop Residue", "Key Benefit"],
      "rows": [
        ["**Tillage**", "Before & after harvest", "Removed", "Clears stalks/leaves"],
        ["**No-till**", "None", "Left in field", "Retains water, prevents erosion"]
      ]
    }
  ]
}

${rawText ? `PASTED TEXT:\n${rawText}\n` : ''}`

    const parts: GeminiPart[] = [
      { text: prompt },
      ...parsedImages.map((img: { mimeType: string; data: string }) => ({
        inlineData: {
          mimeType: img.mimeType,
          data: img.data,
        },
      })),
    ]

    const { data } = await callGeminiJson<{
      title?: string
      blocks?: Array<Record<string, unknown>>
    }>({
      parts,
      temperature: 0.1,
    })

    const normalizedBlocks: FactSheetBlock[] = (Array.isArray(data.blocks) ? data.blocks : [])
      .map((b): FactSheetBlock | null => {
        if (b.type === 'table' && Array.isArray(b.headers) && Array.isArray(b.rows)) {
          return {
            id: makeFactSheetId('tbl'),
            type: 'table',
            heading: typeof b.heading === 'string' && b.heading.trim() ? b.heading.trim() : null,
            headers: b.headers.map((h) => String(h ?? '').trim()),
            rows: b.rows.map((r) =>
              Array.isArray(r) ? r.map((cell) => String(cell ?? '').trim()) : []
            ),
          }
        }
        if (b.type === 'bullet_list' && Array.isArray(b.items)) {
          const items = b.items
            .map((raw) => {
              const item = (raw ?? {}) as Record<string, unknown>
              const term = String(item.term ?? '').trim()
              const definition = String(item.definition ?? '').trim()
              if (!term && !definition) return null
              return {
                id: makeFactSheetId('itm'),
                term,
                definition,
                examTag:
                  typeof item.examTag === 'string' && item.examTag.trim()
                    ? item.examTag.trim()
                    : null,
                note:
                  typeof item.note === 'string' && item.note.trim() ? item.note.trim() : null,
                simplified: null,
                imageUrl: null,
                videoUrl: null,
              }
            })
            .filter((x): x is NonNullable<typeof x> => x !== null)

          if (items.length === 0) return null
          return {
            id: makeFactSheetId('lst'),
            type: 'bullet_list',
            heading: typeof b.heading === 'string' && b.heading.trim() ? b.heading.trim() : null,
            items,
          }
        }
        return null
      })
      .filter((b): b is FactSheetBlock => b !== null)

    return NextResponse.json({
      title: typeof data.title === 'string' && data.title.trim() ? data.title.trim() : 'Fact Sheet',
      blocks: normalizedBlocks,
    })
  } catch (error) {
    console.error('[admin/fact-sheets/extract] Error:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to extract notes from screenshot' },
      { status: 500 }
    )
  }
}
