import { cookies } from 'next/headers'
import prisma from '@/lib/prisma'
import { getUserSession } from '@/lib/auth'

export async function checkAdminAuth(): Promise<boolean> {
  const cookieStore = await cookies()
  const sessionCookie = cookieStore.get('admin_session')
  if (
    sessionCookie &&
    (sessionCookie.value === 'true' || sessionCookie.value === 'authenticated')
  ) {
    return true
  }

  // Works for both auth_token JWT AND Liveshala Hub Supabase SSO sessions
  const user = await getUserSession()
  if (user) {
    if (String(user.role || '').toUpperCase() === 'ADMIN') return true
    if (user.id) {
      const dbUser = await prisma.user.findUnique({
        where: { id: Number(user.id) },
        select: { role: true },
      })
      if (String(dbUser?.role || '').toUpperCase() === 'ADMIN') return true
    }
  }
  return false
}
