import { NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { jwtVerify } from 'jose'
import prisma from '@/lib/prisma'

async function checkIsAdmin(): Promise<boolean> {
  const cookieStore = await cookies()
  const adminSession = cookieStore.get('admin_session')?.value
  if (adminSession === 'true' || adminSession === 'authenticated') return true

  const token = cookieStore.get('auth_token')?.value
  if (token) {
    try {
      const secret = process.env.JWT_SECRET || 'fallback-secret-key-change-me'
      const { payload } = await jwtVerify(token, new TextEncoder().encode(secret))
      if (payload && payload.role === 'ADMIN') return true
    } catch {
      // ignore invalid token
    }
  }
  return false
}

export async function GET() {
  try {
    const isAdmin = await checkIsAdmin()
    if (!isAdmin) {
      return NextResponse.json({ error: 'Unauthorized. Admin privileges required.' }, { status: 401 })
    }

    const questions = await prisma.question.findMany({
      where: { isHidden: true },
      orderBy: [{ hiddenAt: 'desc' }, { id: 'desc' }],
      select: {
        id: true,
        questionText: true,
        optionA: true,
        optionB: true,
        optionC: true,
        optionD: true,
        optionE: true,
        correctAnswer: true,
        topic: true,
        difficulty: true,
        hiddenAt: true,
        quiz: {
          select: {
            id: true,
            name: true,
            chapter: {
              select: {
                id: true,
                name: true,
              },
            },
          },
        },
      },
    })

    return NextResponse.json({ success: true, count: questions.length, questions })
  } catch (error) {
    console.error('Error fetching hidden questions:', error)
    return NextResponse.json({ error: 'Failed to fetch hidden questions' }, { status: 500 })
  }
}
