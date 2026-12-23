import { redirect } from 'next/navigation'
import prisma from '@/lib/prisma'
import { checkAdminAuth } from '@/lib/adminAuth'
import { FactSheetHubClient } from '@/components/admin/FactSheetHubClient'
import type { FactSheetBlock } from '@/lib/factSheetTypes'

export const dynamic = 'force-dynamic'

export default async function AdminFactSheetsPage() {
  if (!(await checkAdminAuth())) {
    redirect('/admin/login')
  }

  const [sheets, chapters] = await Promise.all([
    prisma.factSheet.findMany({
      include: { chapter: { select: { id: true, name: true } } },
      orderBy: { updatedAt: 'desc' },
    }),
    prisma.chapter.findMany({
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    }),
  ])

  const serialized = sheets.map((s) => ({
    ...s,
    blocksJson: (Array.isArray(s.blocksJson) ? s.blocksJson : []) as unknown as FactSheetBlock[],
    createdAt: s.createdAt.toISOString(),
    updatedAt: s.updatedAt.toISOString(),
  }))

  return <FactSheetHubClient initialSheets={serialized} chapters={chapters} />
}
