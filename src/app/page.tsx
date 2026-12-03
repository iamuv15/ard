import prisma from '@/lib/prisma'
import { getUserSession } from '@/lib/auth'
import CourseDashboard from '@/components/CourseDashboard'
import PublicLandingPage from '@/components/PublicLandingPage'

export const dynamic = 'force-dynamic'

export default async function Home(props: {
  searchParams?: Promise<{ chapterId?: string }>
}) {
  const session = await getUserSession()
  const resolvedSearchParams = props.searchParams ? await props.searchParams : {}
  const initialChapterIdRaw = resolvedSearchParams?.chapterId
    ? parseInt(resolvedSearchParams.chapterId, 10)
    : undefined
  const initialChapterId =
    initialChapterIdRaw && !isNaN(initialChapterIdRaw) ? initialChapterIdRaw : undefined

  const user = session ? await prisma.user.findUnique({ where: { id: session.id } }) : null
  const cohort = user?.cohort || 'BETA'

  const chapters = await prisma.chapter.findMany({
    where: cohort === 'ALPHA' ? {} : { cohort: 'BETA' },
    include: {
      _count: {
        select: { concepts: true }
      },
      quizzes: {
        where: cohort === 'ALPHA' ? {} : { cohort: 'BETA' },
        include: {
          _count: {
            select: { questions: true }
          }
        },
        orderBy: [{ order: 'asc' }, { id: 'asc' }]
      }
    },
    orderBy: [{ order: 'asc' }, { name: 'asc' }]
  })

  // If not logged in: Show the rich preview landing page reflecting what's inside
  if (!session) {
    return <PublicLandingPage chapters={chapters} />
  }

  // If logged in: Show the actual course dashboard with full quiz access
  let mistakeCount = 0
  let bookmarkCount = 0
  const chapterMistakesCount: Record<number, number> = {}

  if (session) {
    const now = new Date()
    const activeMistakeWhere = {
      userId: session.id,
      OR: [
        { reviewLevel: 0 },
        { nextReviewAt: { lte: now } }
      ]
    }

    const [mCount, bCount, userMistakes] = await Promise.all([
      prisma.userMistake.count({ where: activeMistakeWhere }),
      prisma.userBookmark.count({ where: { userId: session.id } }),
      prisma.userMistake.findMany({
        where: activeMistakeWhere,
        select: {
          question: {
            select: {
              quiz: {
                select: { chapterId: true }
              }
            }
          }
        }
      })
    ])
    mistakeCount = mCount
    bookmarkCount = bCount

    for (const m of userMistakes) {
      const cId = m.question?.quiz?.chapterId
      if (cId) {
        chapterMistakesCount[cId] = (chapterMistakesCount[cId] || 0) + 1
      }
    }
  }

  return (
    <CourseDashboard 
      chapters={chapters} 
      initialChapterId={initialChapterId}
      mistakeCount={mistakeCount} 
      bookmarkCount={bookmarkCount} 
      chapterMistakesCount={chapterMistakesCount}
      userName={session?.name || null} 
    />
  )
}
