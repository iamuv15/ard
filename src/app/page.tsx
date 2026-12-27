import prisma from '@/lib/prisma'
import { getUserSession } from '@/lib/auth'
import CourseDashboard from '@/components/CourseDashboard'
import LastMinuteClient from '@/components/LastMinuteClient'
import PublicLandingPage from '@/components/PublicLandingPage'

export const dynamic = 'force-dynamic'

export default async function Home(props: {
  searchParams?: Promise<{ chapterId?: string; view?: string }>
}) {
  const session = await getUserSession()
  const resolvedSearchParams = props.searchParams ? await props.searchParams : {}
  const viewMode = resolvedSearchParams?.view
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

  // Default for logged-in users: open Last Minute Practice mode unless user explicitly
  // switches back to the classic full syllabus (`?view=syllabus`) or deep-links a chapter.
  if (viewMode !== 'syllabus' && !initialChapterId) {
    return <LastMinuteClient />
  }

  // Classic full syllabus dashboard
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
