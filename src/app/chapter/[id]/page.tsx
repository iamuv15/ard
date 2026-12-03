import { notFound, redirect } from 'next/navigation'

export const dynamic = 'force-dynamic'

export default async function ChapterPage(props: { params: Promise<{ id: string }> }) {
  const params = await props.params
  const chapterId = parseInt(params.id, 10)

  if (isNaN(chapterId)) {
    notFound()
  }

  redirect(`/?chapterId=${chapterId}`)
}
