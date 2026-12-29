import { NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import prisma from '@/lib/prisma'
import { getUserSession } from '@/lib/auth'

export async function GET() {
  try {
    const cookieStore = await cookies()
    const adminSession = cookieStore.get('admin_session')?.value
    const isAdminSession = adminSession === 'true' || adminSession === 'authenticated'

    // Works for both auth_token JWT AND Liveshala Hub Supabase SSO sessions
    const user = await getUserSession()

    let dbIsAdmin = false
    if (user?.id) {
      const dbUser = await prisma.user.findUnique({
        where: { id: Number(user.id) },
        select: { role: true },
      })
      dbIsAdmin = String(dbUser?.role || '').toUpperCase() === 'ADMIN'
    }

    const isAdmin = Boolean(
      isAdminSession || String(user?.role || '').toUpperCase() === 'ADMIN' || dbIsAdmin
    )

    return NextResponse.json({
      isAdmin,
      user: user
        ? { id: user.id, email: user.email, name: user.name, role: dbIsAdmin ? 'ADMIN' : user.role }
        : null,
    })
  } catch (err) {
    return NextResponse.json({ isAdmin: false, user: null })
  }
}
