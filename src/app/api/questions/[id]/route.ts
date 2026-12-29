import { NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { cookies } from 'next/headers'
import { jwtVerify } from 'jose'
import { sanitizeQuestionText } from '@/lib/sanitizeQuestion'

async function checkIsAdmin(): Promise<boolean> {
  const cookieStore = await cookies()
  const adminSession = cookieStore.get('admin_session')?.value
  if (adminSession === 'true' || adminSession === 'authenticated') return true

  const token = cookieStore.get('auth_token')?.value
  if (token) {
    try {
      const secret = process.env.JWT_SECRET || 'fallback-secret-key-change-me'
      const { payload } = await jwtVerify(token, new TextEncoder().encode(secret))
      if (payload && String(payload.role || '').toUpperCase() === 'ADMIN') return true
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

export async function DELETE(request: Request, props: { params: Promise<{ id: string }> }) {
  try {
    const params = await props.params;
    const isAdmin = await checkIsAdmin()

    if (!isAdmin) {
      return NextResponse.json({ error: 'Unauthorized. Admin privileges required.' }, { status: 401 })
    }

    const questionId = parseInt(params.id, 10)
    if (isNaN(questionId)) {
      return NextResponse.json({ error: 'Invalid question ID' }, { status: 400 })
    }

    await prisma.question.delete({
      where: { id: questionId }
    })

    return NextResponse.json({ success: true, message: 'Question permanently deleted' })
  } catch (error) {
    console.error('Error deleting question:', error)
    return NextResponse.json({ error: 'Failed to delete question' }, { status: 500 })
  }
}

export async function PUT(request: Request, props: { params: Promise<{ id: string }> }) {
  try {
    const params = await props.params;
    const cookieStore = await cookies()
    const sessionCookie = cookieStore.get('admin_session')

    if (!sessionCookie || sessionCookie.value !== 'true') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const questionId = parseInt(params.id, 10)
    if (isNaN(questionId)) {
      return NextResponse.json({ error: 'Invalid question ID' }, { status: 400 })
    }

    const body = await request.json()
    const { 
      questionText, optionA, optionB, optionC, optionD, optionE, correctAnswer,
      explanationA, explanationB, explanationC, explanationD, explanationE,
      topic, explanation, simpleExplanation, voiceExplanation, voiceQuestion, voiceOptions, voiceScriptVersion
    } = body

    if (!questionText || !optionA || !optionB || !correctAnswer) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 })
    }

    const updatedQuestion = await prisma.question.update({
      where: { id: questionId },
      data: {
        questionText: sanitizeQuestionText(questionText),
        optionA: sanitizeQuestionText(optionA),
        optionB: sanitizeQuestionText(optionB),
        optionC: sanitizeQuestionText(optionC || ''),
        optionD: sanitizeQuestionText(optionD || ''),
        optionE: optionE ? sanitizeQuestionText(optionE) : null,
        explanationA: explanationA || null,
        explanationB: explanationB || null,
        explanationC: explanationC || null,
        explanationD: explanationD || null,
        explanationE: explanationE || null,
        topic: topic ? sanitizeQuestionText(topic) : null,
        explanation: explanation || null,
        simpleExplanation: simpleExplanation !== undefined ? (simpleExplanation || null) : undefined,
        voiceExplanation: voiceExplanation !== undefined ? (voiceExplanation || null) : undefined,
        voiceQuestion: voiceQuestion !== undefined ? (voiceQuestion || null) : undefined,
        voiceOptions: voiceOptions !== undefined ? (voiceOptions || null) : undefined,
        voiceScriptVersion: typeof voiceScriptVersion === 'number' ? voiceScriptVersion : 2,
        correctAnswer: correctAnswer.toUpperCase()
      }
    })

    return NextResponse.json({ success: true, question: updatedQuestion })
  } catch (error) {
    console.error('Error updating question:', error)
    return NextResponse.json({ error: 'Failed to update question' }, { status: 500 })
  }
}

export async function PATCH(request: Request, props: { params: Promise<{ id: string }> }) {
  try {
    const params = await props.params
    const isAdmin = await checkIsAdmin()

    if (!isAdmin) {
      return NextResponse.json({ error: 'Unauthorized. Admin privileges required.' }, { status: 401 })
    }

    const questionId = parseInt(params.id, 10)
    if (isNaN(questionId)) {
      return NextResponse.json({ error: 'Invalid question ID' }, { status: 400 })
    }

    const body = await request.json()
    if (typeof body?.isHidden !== 'boolean') {
      return NextResponse.json({ error: 'isHidden boolean is required' }, { status: 400 })
    }

    const updated = await prisma.question.update({
      where: { id: questionId },
      data: {
        isHidden: body.isHidden,
        hiddenAt: body.isHidden ? new Date() : null,
      },
      select: {
        id: true,
        isHidden: true,
        hiddenAt: true,
      },
    })

    return NextResponse.json({ success: true, question: updated })
  } catch (error) {
    console.error('Error toggling question visibility:', error)
    return NextResponse.json({ error: 'Failed to update question visibility' }, { status: 500 })
  }
}
