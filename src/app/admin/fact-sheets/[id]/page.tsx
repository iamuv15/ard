import { notFound, redirect } from 'next/navigation'
import prisma from '@/lib/prisma'
import { checkAdminAuth } from '@/lib/adminAuth'
import { FactSheetEditor } from '@/components/admin/FactSheetEditor'
import type { FactSheetBlock } from '@/lib/factSheetTypes'

export const dynamic = 'force-dynamic'

export default async function AdminFactSheetDetailPage(props: {
  params: Promise<{ id: string }>
}) {
  if (!(await checkAdminAuth())) {
    redirect('/admin/login')
  }

  const { id } = await props.params
  const sheetId = parseInt(id, 10)
  if (isNaN(sheetId)) notFound()

  const [sheet, chapters] = await Promise.all([
    prisma.factSheet.findUnique({
      where: { id: sheetId },
      include: { chapter: { select: { id: true, name: true } } },
    }),
    prisma.chapter.findMany({
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    }),
  ])

  if (!sheet) notFound()

  const serialized = {
    ...sheet,
    blocksJson: (Array.isArray(sheet.blocksJson) ? sheet.blocksJson : []) as unknown as FactSheetBlock[],
    createdAt: sheet.createdAt.toISOString(),
    updatedAt: sheet.updatedAt.toISOString(),
  }

  return <FactSheetEditor initialSheet={serialized} chapters={chapters} />
}
