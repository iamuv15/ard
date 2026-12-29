import { cookies } from 'next/headers'
import { jwtVerify } from 'jose'
import prisma from '@/lib/prisma'

export async function checkAdminAuth(): Promise<boolean> {
  const cookieStore = await cookies()
  const sessionCookie = cookieStore.get('admin_session')
  if (
    sessionCookie &&
    (sessionCookie.value === 'true' || sessionCookie.value === 'authenticated')
  ) {
    return true
  }

  const token = cookieStore.get('auth_token')?.value
  if (token) {
    try {
      const secret = process.env.JWT_SECRET || 'fallback-secret-key-change-me'
      const { payload } = await jwtVerify(token, new TextEncoder().encode(secret))
      if (String(payload?.role || '').toUpperCase() === 'ADMIN') return true
      if (payload?.id) {
        const dbUser = await prisma.user.findUnique({
          where: { id: Number(payload.id) },
          select: { role: true },
        })
        if (String(dbUser?.role || '').toUpperCase() === 'ADMIN') return true
      }
    } catch {
      // ignore
    }
  }
  return false
}
