import fs from 'node:fs';
import path from 'node:path';
import { NextRequest, NextResponse } from 'next/server';
import { getUserSession } from '@/lib/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NOTES_ROOT = path.resolve(process.cwd(), 'notes-site');

const MIME_MAP: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8',
};

function resolveNoteFile(slugParts: string[]): string | null {
  const safeParts = slugParts.filter((p) => p && p !== '.' && p !== '..');
  if (safeParts.length !== slugParts.length) return null;

  const base = path.resolve(NOTES_ROOT, ...safeParts);
  if (base !== NOTES_ROOT && !base.startsWith(NOTES_ROOT + path.sep)) {
    return null;
  }

  const candidates = [
    base,
    path.join(base, 'index.html'),
    base + '.html',
  ];

  for (const cand of candidates) {
    if (cand !== NOTES_ROOT && !cand.startsWith(NOTES_ROOT + path.sep)) continue;
    try {
      const stat = fs.statSync(cand);
      if (stat.isFile()) return cand;
    } catch {
      // keep trying
    }
  }
  return null;
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ slug?: string[] }> }
) {
  const session = await getUserSession();
  if (!session) {
    const loginUrl = new URL('/ard/login', req.url);
    loginUrl.searchParams.set('redirect', req.nextUrl.pathname);
    return NextResponse.redirect(loginUrl);
  }

  if (!fs.existsSync(NOTES_ROOT)) {
    return new NextResponse(
      'Notes have not been built yet. Run scripts/sync_notes_to_ardshala.py from Jarvis.',
      { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }
    );
  }

  const { slug = [] } = await context.params;
  const decoded = slug.map((part) => {
    try {
      return decodeURIComponent(part);
    } catch {
      return part;
    }
  });

  const filePath = resolveNoteFile(decoded);
  if (!filePath) {
    const notFoundPath = path.join(NOTES_ROOT, '404.html');
    if (fs.existsSync(notFoundPath)) {
      const html = fs.readFileSync(notFoundPath);
      return new NextResponse(html, {
        status: 404,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }
    return new NextResponse('Note not found', { status: 404 });
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_MAP[ext] || 'application/octet-stream';
  const buf = fs.readFileSync(filePath);
  const isImmutableAsset =
    ext === '.woff2' || ext === '.woff' || ext === '.png' || ext === '.jpg' || ext === '.jpeg' || ext === '.webp';

  return new NextResponse(buf, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': isImmutableAsset ? 'private, max-age=86400' : 'private, no-cache',
    },
  });
}
