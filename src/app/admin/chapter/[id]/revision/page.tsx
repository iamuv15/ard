import { notFound, redirect } from 'next/navigation'
import { cookies } from 'next/headers'
import prisma from '@/lib/prisma'
import { AdminRevisionStudio } from '@/components/admin/AdminRevisionStudio'
import { getChapterLedgerStatus } from '@/lib/chapterQuizMiner'
import type { RevisionAssetItem } from '@/components/revision/RevisionAssetCard'

export const dynamic = 'force-dynamic'

function getChapterEmoji(name: string): string {
  const n = name.toLowerCase()
  if (n.includes('soil')) return '🪨'
  if (n.includes('animal')) return '🐄'
  if (n.includes('horticulture')) return '🍎'
  if (n.includes('agronomy') || n.includes('crop')) return '🌾'
  if (n.includes('forest')) return '🌳'
  if (n.includes('fisher')) return '🐟'
  if (n.includes('engineer')) return '🚜'
  if (n.includes('extension')) return '📣'
  if (n.includes('water') || n.includes('irrigat')) return '💧'
  return '🌱'
}

export default async function AdminChapterRevisionPage(props: {
  params: Promise<{ id: string }>
}) {
  const cookieStore = await cookies()
  const sessionCookie = cookieStore.get('admin_session')
  const isAdmin = Boolean(
    sessionCookie &&
      (sessionCookie.value === 'true' || sessionCookie.value === 'authenticated')
  )
  if (!isAdmin) {
    redirect('/admin')
  }

  const { id } = await props.params
  const chapterId = parseInt(id, 10)
  if (isNaN(chapterId)) {
    notFound()
  }

  const chapter = await prisma.chapter.findUnique({
    where: { id: chapterId },
    select: {
      id: true,
      name: true,
      quizzes: {
        where: { topic: { not: null } },
        select: { topic: true },
      },
    },
  })

  if (!chapter) {
    notFound()
  }

  const rawAssets = await prisma.chapterRevisionAsset.findMany({
    where: { chapterId },
    orderBy: [{ order: 'asc' }, { id: 'asc' }],
  })

  const topics = Array.from(
    new Set([
      ...chapter.quizzes
        .map(q => q.topic?.trim())
        .filter((t): t is string => Boolean(t)),
      ...rawAssets.map(a => a.topic.trim()).filter(Boolean),
    ])
  )

  const initialAssets: RevisionAssetItem[] = rawAssets.map(a => ({
    id: a.id,
    chapterId: a.chapterId,
    topic: a.topic,
    title: a.title,
    subtitle: a.subtitle,
    assetType: a.assetType,
    content: (a.payloadJson as Record<string, unknown>) || {},
    keywords: a.keywords || [],
    sortOrder: a.order,
    isPublished: a.isPublished,
  }))

  const ledgerStatus = await getChapterLedgerStatus(chapterId)

  return (
    <AdminRevisionStudio
      chapter={{ id: chapter.id, name: chapter.name, emoji: getChapterEmoji(chapter.name) }}
      topics={topics}
      initialAssets={initialAssets}
      initialLedgerStatus={
        ledgerStatus
          ? {
              questionCount: ledgerStatus.questionCount,
              currentQuestionCount: ledgerStatus.currentQuestionCount,
              totalFacts: ledgerStatus.totalFacts,
              syncedAt: ledgerStatus.syncedAt,
              stale: ledgerStatus.stale,
            }
          : undefined
      }
    />
  )
}
