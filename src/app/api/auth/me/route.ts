import { NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { jwtVerify } from 'jose'
import prisma from '@/lib/prisma'

export async function GET() {
  try {
    const cookieStore = await cookies()
    const adminSession = cookieStore.get('admin_session')?.value
    const isAdminSession = adminSession === 'true' || adminSession === 'authenticated'

    const token = cookieStore.get('auth_token')?.value
    let user: any = null

    if (token) {
      try {
        const secret = process.env.JWT_SECRET || 'fallback-secret-key-change-me'
        const { payload } = await jwtVerify(token, new TextEncoder().encode(secret))
        user = payload
      } catch {
        // ignore invalid user token
      }
    }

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
      user: user ? { id: user.id, email: user.email, name: user.name, role: dbIsAdmin ? 'ADMIN' : user.role } : null
    })
  } catch (err) {
    return NextResponse.json({ isAdmin: false, user: null })
  }
}
