import { NextRequest, NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { checkAdminAuth } from '@/lib/adminAuth'

export const dynamic = 'force-dynamic'

export async function GET(
  _request: NextRequest,
  props: { params: Promise<{ id: string }> }
) {
  if (!(await checkAdminAuth())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const { id } = await props.params
    const questionId = parseInt(id, 10)
    if (isNaN(questionId)) {
      return NextResponse.json({ error: 'Invalid question ID' }, { status: 400 })
    }

    const q = await prisma.question.findUnique({
      where: { id: questionId },
      select: {
        id: true,
        questionText: true,
        optionA: true,
        optionB: true,
        optionC: true,
        optionD: true,
        optionE: true,
        correctAnswer: true,
        explanation: true,
        topic: true,
        quiz: {
          select: {
            chapterId: true,
            chapter: { select: { id: true, name: true } },
          },
        },
      },
    })

    if (!q || !q.quiz?.chapterId) {
      return NextResponse.json({ error: 'Question not found' }, { status: 404 })
    }

    const key = (q.correctAnswer || '').trim().toUpperCase()
    const correctOptionText =
      key === 'A'
        ? q.optionA
        : key === 'B'
        ? q.optionB
        : key === 'C'
        ? q.optionC
        : key === 'D'
        ? q.optionD
        : key === 'E' && q.optionE
        ? q.optionE
        : q.correctAnswer

    const sheets = await prisma.chapterRevisionAsset.findMany({
      where: { chapterId: q.quiz.chapterId },
      orderBy: [{ order: 'asc' }, { id: 'asc' }],
    })

    return NextResponse.json({
      chapterId: q.quiz.chapterId,
      chapterName: q.quiz.chapter.name,
      topic: q.topic || '',
      questionText: q.questionText,
      correctOptionText,
      explanation: q.explanation || '',
      sheets: sheets.map(s => ({
        id: s.id,
        chapterId: s.chapterId,
        topic: s.topic,
        assetType: s.assetType,
        title: s.title,
        subtitle: s.subtitle,
        content: (s.payloadJson as Record<string, unknown>) || {},
        keywords: s.keywords || [],
        sortOrder: s.order,
        isPublished: s.isPublished,
      })),
    })
  } catch (error) {
    console.error('[revision-context] Error:', error)
    return NextResponse.json({ error: 'Failed to load revision context' }, { status: 500 })
  }
}
