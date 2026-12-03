import { redirect, notFound } from 'next/navigation'
import { cookies } from 'next/headers'
import prisma from '@/lib/prisma'
import { getUserSession } from '@/lib/auth'
import { ChapterRevisionClient } from '@/components/revision/ChapterRevisionClient'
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

export default async function ChapterRevisionPage(props: {
  params: Promise<{ id: string }>
}) {
  const session = await getUserSession()
  if (!session) {
    redirect('/login')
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
    },
  })

  if (!chapter) {
    notFound()
  }

  const rawAssets = await prisma.chapterRevisionAsset.findMany({
    where: {
      chapterId,
      isPublished: true,
    },
    orderBy: [{ order: 'asc' }, { id: 'asc' }],
  })

  const assets: RevisionAssetItem[] = rawAssets.map(a => ({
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

  const cookieStore = await cookies()
  const adminCookie = cookieStore.get('admin_session')
  const isAdmin = Boolean(
    adminCookie && (adminCookie.value === 'true' || adminCookie.value === 'authenticated')
  )

  return (
    <ChapterRevisionClient
      chapter={{ id: chapter.id, name: chapter.name, emoji: getChapterEmoji(chapter.name) }}
      assets={assets}
      isAdmin={isAdmin}
    />
  )
}
