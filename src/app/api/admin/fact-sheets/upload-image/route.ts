import { NextRequest, NextResponse } from 'next/server'
import { mkdir, writeFile } from 'fs/promises'
import path from 'path'
import { checkAdminAuth } from '@/lib/adminAuth'

export const dynamic = 'force-dynamic'

const MAX_BYTES = 8 * 1024 * 1024 // 8MB
const THUMBNAIL_WARN_BYTES = 12 * 1024 // < 12KB is often a Google thumbnail

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/avif': '.avif',
  'image/svg+xml': '.svg',
  'image/bmp': '.bmp',
}

function getBasePath(): string {
  const slug = (process.env.APP_SLUG || 'ard').toLowerCase().trim()
  return `/${slug}`
}

async function saveBufferToPublic(
  buffer: Buffer,
  mimeType: string
): Promise<{ url: string; sizeBytes: number; isLikelyThumbnail: boolean }> {
  const normalizedMime = mimeType.split(';')[0].trim().toLowerCase()
  const ext = MIME_TO_EXT[normalizedMime] || '.jpg'
  const uploadDir = path.join(process.cwd(), 'public', 'uploads', 'fact-sheets')
  await mkdir(uploadDir, { recursive: true })

  const filename = `fs_${Date.now()}_${Math.random().toString(36).slice(2, 8)}${ext}`
  await writeFile(path.join(uploadDir, filename), buffer)

  return {
    url: `${getBasePath()}/uploads/fact-sheets/${filename}`,
    sizeBytes: buffer.byteLength,
    isLikelyThumbnail: buffer.byteLength < THUMBNAIL_WARN_BYTES,
  }
}

export async function POST(request: NextRequest) {
  if (!(await checkAdminAuth())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const contentType = request.headers.get('content-type') || ''

    // 1. Direct file upload / Ctrl+V pasted image blob
    if (contentType.includes('multipart/form-data')) {
      const formData = await request.formData()
      const file = formData.get('file')
      if (!file || typeof file === 'string') {
        return NextResponse.json({ error: 'No image file provided' }, { status: 400 })
      }
      if (!file.type.startsWith('image/')) {
        return NextResponse.json({ error: 'Only image files are allowed' }, { status: 400 })
      }
      if (file.size > MAX_BYTES) {
        return NextResponse.json({ error: 'Image must be under 8MB' }, { status: 400 })
      }

      const buffer = Buffer.from(await file.arrayBuffer())
      const saved = await saveBufferToPublic(buffer, file.type)
      return NextResponse.json({ success: true, ...saved })
    }

    // 2. Dragged URL or data:image/... URI from Google Images
    const body = await request.json()
    const rawUrl = String(body.imageUrl || '').trim()
    if (!rawUrl) {
      return NextResponse.json({ error: 'No image URL provided' }, { status: 400 })
    }

    // Handle data URI (e.g. dragged thumbnail from Google Images grid)
    if (rawUrl.startsWith('data:image/')) {
      const match = rawUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/)
      if (!match) {
        return NextResponse.json({ error: 'Invalid base64 image data' }, { status: 400 })
      }
      const mimeType = match[1]
      const buffer = Buffer.from(match[2], 'base64')
      if (buffer.byteLength > MAX_BYTES) {
        return NextResponse.json({ error: 'Image must be under 8MB' }, { status: 400 })
      }
      const saved = await saveBufferToPublic(buffer, mimeType)
      return NextResponse.json({ success: true, ...saved })
    }

    // Handle http(s) URL: download server-side to bypass CORS & prevent broken PDF links
    if (!rawUrl.startsWith('http://') && !rawUrl.startsWith('https://')) {
      return NextResponse.json({ error: 'Unsupported image URL scheme' }, { status: 400 })
    }

    const res = await fetch(rawUrl, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
      },
      signal: AbortSignal.timeout(10000),
    })

    if (!res.ok) {
      return NextResponse.json(
        {
          error: `Could not download image from source (${res.status}). Try right-click → Copy Image → Ctrl+V instead.`,
        },
        { status: 400 }
      )
    }

    const respType = (res.headers.get('content-type') || '').toLowerCase()
    if (!respType.startsWith('image/')) {
      return NextResponse.json(
        {
          error: 'That link did not return an image file. Try right-click → Copy Image → Ctrl+V.',
        },
        { status: 400 }
      )
    }

    const arrayBuf = await res.arrayBuffer()
    if (arrayBuf.byteLength > MAX_BYTES) {
      return NextResponse.json({ error: 'Image must be under 8MB' }, { status: 400 })
    }

    const buffer = Buffer.from(arrayBuf)
    const saved = await saveBufferToPublic(buffer, respType)
    return NextResponse.json({ success: true, ...saved })
  } catch (error) {
    console.error('[admin/fact-sheets/upload-image] Error:', error)
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : 'Failed to ingest image. Try Copy Image → Ctrl+V instead.',
      },
      { status: 500 }
    )
  }
}
