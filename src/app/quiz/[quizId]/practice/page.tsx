'use client'

import { useState, useEffect, Suspense } from 'react'
import { useRouter, useParams, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { Loader2, ArrowRight, CheckCircle2, XCircle, HelpCircle, ChevronLeft, ChevronRight, Bookmark, Sparkles, Volume2, Check, ExternalLink, RotateCcw } from 'lucide-react'
import { ReportQuestionButton } from '@/components/ReportQuestionButton'
import { FormattedExplanation } from '@/components/FormattedExplanation'
import { SimplifyExplanationButton } from '@/components/SimplifyExplanationButton'
import { OptionExplanationsTable } from '@/components/OptionExplanationsTable'
import { AdminReEnrichButton } from '@/components/admin/AdminReEnrichButton'
import { AdminDeleteQuestionButton } from '@/components/admin/AdminDeleteQuestionButton'
import { AdminHideQuestionButton } from '@/components/admin/AdminHideQuestionButton'
import { HideUndoToast } from '@/components/admin/HideUndoToast'
import { AdminSendToSheetButton } from '@/components/admin/AdminSendToSheetButton'
import { ConceptDossierModal } from '@/components/concepts/ConceptDossierModal'
import { BookOpen } from 'lucide-react'
import { sanitizeQuestionText } from '@/lib/sanitizeQuestion'
import { VoiceTutorBar } from '@/components/voice/VoiceTutorBar'
import { useVoiceTutor } from '@/lib/useVoiceTutor'

type Question = {
  id: number
  questionText: string
  optionA: string
  optionB: string
  optionC: string
  optionD: string
  optionE?: string | null
  explanationA?: string | null
  explanationB?: string | null
  explanationC?: string | null
  explanationD?: string | null
  explanationE?: string | null
  topic?: string | null
  difficulty?: string | null
  explanation?: string | null
  simpleExplanation?: string | null
  correctAnswer: string
  voiceQuestion?: string | null
  voiceOptions?: string | null
  voiceExplanation?: string | null
  concepts?: { id: number; term: string; slug: string; category: string }[]
}


function QuizPageContent() {
  const [questions, setQuestions] = useState<Question[]>([])
  const [currentIndex, setCurrentIndex] = useState(0)
  const [selectedOption, setSelectedOption] = useState<string | null>(null)
  const [activeConceptSlug, setActiveConceptSlug] = useState<string | null>(null)
  const [isAnswered, setIsAnswered] = useState(false)
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [score, setScore] = useState(0)
  const [loading, setLoading] = useState(true)
  const [isFinished, setIsFinished] = useState(false)
  const [bookmarks, setBookmarks] = useState<Record<number, string>>({})
  const [bookmarkDropdownOpen, setBookmarkDropdownOpen] = useState<number | null>(null)
  const [geminiToast, setGeminiToast] = useState(false)
  const [lastHidden, setLastHidden] = useState<{ question: Question; index: number } | null>(null)
  const [sessionTitle, setSessionTitle] = useState<string | null>(null)
  const [practiceSessionId, setPracticeSessionId] = useState<string | null>(null)
  const [answersMap, setAnswersMap] = useState<Record<string, string>>({})
  const [reviewFilter, setReviewFilter] = useState<'ALL' | 'INCORRECT' | 'CORRECT' | 'UNATTEMPTED'>('ALL')
  const [highestIndex, setHighestIndex] = useState(0)
  const router = useRouter()
  const params = useParams()
  const searchParams = useSearchParams()

  const currentQ = questions[currentIndex] as Question | undefined

  const options = currentQ ? [
    { key: 'A', value: currentQ.optionA, explanation: currentQ.explanationA },
    { key: 'B', value: currentQ.optionB, explanation: currentQ.explanationB },
    { key: 'C', value: currentQ.optionC, explanation: currentQ.explanationC },
    { key: 'D', value: currentQ.optionD, explanation: currentQ.explanationD },
    ...(currentQ.optionE ? [{ key: 'E', value: currentQ.optionE, explanation: currentQ.explanationE }] : [])
  ].filter(opt => opt.value !== 'undefined' && opt.value !== '' && opt.value !== null) : []

  // Dynamic Document Title to steer Chrome's Native Gemini Side Panel (Alt + G)
  useEffect(() => {
    if (currentQ) {
      document.title = `Question ${currentIndex + 1}: ${currentQ.topic || 'Agriculture Engineering'} - LiveShala ARD`
    }
    return () => {
      document.title = 'LiveShala ARD Practice'
    }
  }, [currentIndex, currentQ])

  const handleOpenGeminiInChrome = () => {
    if (!currentQ) return

    const correctOptionLetter = currentQ.correctAnswer.toUpperCase()
    const correctOptionVal = options.find(o => o.key === correctOptionLetter)?.value || ''
    const otherOptionVals = options.filter(o => o.key !== correctOptionLetter).map(o => `${o.key}: ${sanitizeQuestionText(o.value)}`).join(', ')

    const prompt = `Please provide a deep conceptual explanation with diagrams/schematics and practical field demonstration video suggestions for this question:

📌 Topic: ${currentQ.topic || 'Agriculture Engineering'}
❓ Question: ${sanitizeQuestionText(currentQ.questionText)}

Options:
${options.map(o => `${o.key}) ${sanitizeQuestionText(o.value)}`).join('\n')}

✅ Correct Answer: Option ${correctOptionLetter} (${correctOptionVal})

Please break down:
1. Core Concept & Mechanism: Explain in detail how ${correctOptionVal} works, its engineering/agronomic principles, and why it is the correct answer.
2. Conceptual Comparison & Option Differentiation: Define and contrast the other options (${otherOptionVals}) so their individual definitions and roles are completely clear.
3. Visuals & Field Practice: Describe what this looks like in practice (schematics/diagrams) and suggest exact search terms or topics for field machinery demonstration videos.`

    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(prompt).catch(err => {
        console.error('Failed to write prompt to clipboard:', err)
      })
    }
    setGeminiToast(true)
    setTimeout(() => setGeminiToast(false), 7000)
  }

  // Keyboard shortcut listener: Auto-copy prompt to clipboard when student presses Alt + G
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && (e.key === 'g' || e.key === 'G')) {
        handleOpenGeminiInChrome()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [currentQ, currentIndex, options])

  const isQuiz12 = params.quizId === '12'
  const voiceTutor = useVoiceTutor({ isQuiz12 })

  // Stop audio and abort pending TTS when moving between questions or finishing
  useEffect(() => {
    voiceTutor.stopAudio()
    if (currentQ && voiceTutor.isEnabled && !isFinished) {
      // Instantaneously pre-buffer current question audio in background while student reads
      voiceTutor.preloadExplanation(currentQ)

      // Opportunistically pre-buffer next question in background
      if (questions[currentIndex + 1]) {
        const timer = setTimeout(() => {
          voiceTutor.preloadExplanation(questions[currentIndex + 1])
        }, 1200)
        return () => clearTimeout(timer)
      }
    }
  }, [currentIndex, isFinished, currentQ?.id, voiceTutor.isEnabled])

  useEffect(() => {
    fetch('/ard/api/bookmarks')
      .then(res => res.json())
      .then(data => {
        if (data.bookmarksRecord) {
          setBookmarks(data.bookmarksRecord)
        }
      })
      .catch(err => console.error('Failed to load bookmarks', err))
  }, [])

  useEffect(() => {
    const quizId = params.quizId as string
    if (!quizId) return

    const isResume = searchParams.get('resume') === 'true'
    if (isResume) {
      fetch(`/api/practice/session?quizId=${encodeURIComponent(quizId)}&includeQuestions=true`)
        .then(res => res.json())
        .then(data => {
          const s = data?.session
          const qs: Question[] = Array.isArray(data?.questions) ? data.questions : []
          if (s && qs.length > 0) {
            const restoredAnswers: Record<string, string> = s.answers || {}
            const restoredIdx = Math.min(Math.max(0, Number(s.currentIndex) || 0), qs.length - 1)
            const restoredScore = qs.reduce((acc, item, i) => {
              const a = restoredAnswers[String(i)]
              return acc + (a && a.toUpperCase() === item.correctAnswer.toUpperCase() ? 1 : 0)
            }, 0)
            setPracticeSessionId(s.id)
            setSessionTitle(s.label || null)
            setQuestions(qs)
            setAnswersMap(restoredAnswers)
            setCurrentIndex(restoredIdx)
            setHighestIndex(restoredIdx)
            setScore(restoredScore)
            const curAns = restoredAnswers[String(restoredIdx)]
            if (curAns) {
              setSelectedOption(curAns)
              setIsAnswered(true)
            }
            setLoading(false)
            return
          }
          setLoading(false)
        })
        .catch(() => setLoading(false))
      return
    }

    const isChapterMode = quizId.startsWith('chapter-')
    const cId = isChapterMode ? quizId.replace('chapter-', '') : null
    const customKey = searchParams.get('customKey')
    const difficultyParam = searchParams.get('difficulty')
    const orderParam = searchParams.get('order')
    const limitParam = searchParams.get('limit')

    if (isChapterMode && customKey) {
      try {
        const raw = localStorage.getItem(`custom_quiz_${customKey}`)
        if (raw) {
          const parsed = JSON.parse(raw)
          if (parsed.title) setSessionTitle(parsed.title)
          fetch('/ard/api/questions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              ids: parsed.ids || [],
              chapterId: cId ? parseInt(cId, 10) : undefined,
              shuffle: (parsed.order || orderParam) !== 'chronological',
              order: parsed.order || orderParam || 'relevance',
              limit: parsed.limit || limitParam || 'all'
            })
          })
            .then(res => res.json())
            .then(data => {
              if (data.questions) {
                setQuestions(data.questions)
              }
              setLoading(false)
            })
            .catch(() => setLoading(false))
          return
        }
      } catch (e) {
        console.error('Failed to load custom quiz session', e)
      }
    }

    let fetchUrl = `/ard/api/questions?quizId=${quizId}`
    if (isChapterMode) {
      const qs = new URLSearchParams()
      qs.set('chapterId', cId || '')
      if (difficultyParam) {
        qs.set('difficulty', difficultyParam)
        setSessionTitle(`Chapter ${difficultyParam.charAt(0) + difficultyParam.slice(1).toLowerCase()} Sweep`)
      } else {
        setSessionTitle('Chapter Random Practice')
      }
      if (orderParam === 'chronological') {
        qs.set('order', 'chronological')
      } else {
        qs.set('random', 'true')
      }
      if (limitParam) {
        qs.set('limit', limitParam)
      } else if (!difficultyParam) {
        qs.set('limit', '50')
      }
      fetchUrl = `/ard/api/questions?${qs.toString()}`
    }

    fetch(fetchUrl)
      .then(res => res.json())
      .then(data => {
        if (data.questions) {
          if (orderParam === 'chronological') {
            setQuestions(data.questions)
          } else {
            const shuffled = [...data.questions]
            for (let i = shuffled.length - 1; i > 0; i--) {
              const j = Math.floor(Math.random() * (i + 1));
              [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]
            }
            setQuestions(shuffled)
          }
        }
        setLoading(false)
      })
      .catch(() => setLoading(false))
  }, [params.quizId, searchParams])

  // Auto-save practice session progress (for "Continue Where You Left Off" on Full Syllabus)
  useEffect(() => {
    if (loading || questions.length === 0) return
    const quizId = params.quizId as string
    if (!quizId) return

    const timer = setTimeout(() => {
      if (practiceSessionId) {
        fetch('/api/practice/session', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: practiceSessionId,
            currentIndex,
            answersJson: answersMap,
            isCompleted: isFinished,
          }),
        }).catch(() => {})
      } else if (Object.keys(answersMap).length > 0 && !isFinished) {
        const numericChapterId = quizId.startsWith('chapter-')
          ? parseInt(quizId.replace('chapter-', ''), 10) || 0
          : 0
        const derivedLabel =
          sessionTitle || questions[0]?.topic || `Quiz #${quizId}`
        fetch('/api/practice/session', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            quizKey: quizId,
            chapterId: numericChapterId,
            label: derivedLabel,
            questionIds: questions.map(q => q.id),
            currentIndex,
            answersJson: answersMap,
          }),
        })
          .then(r => r.json())
          .then(data => {
            if (data?.session?.id) setPracticeSessionId(data.session.id)
          })
          .catch(() => {})
      }
    }, 350)
    return () => clearTimeout(timer)
  }, [loading, questions, practiceSessionId, currentIndex, answersMap, isFinished, params.quizId, sessionTitle])

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
      </div>
    )
  }

  if (questions.length === 0) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-gray-50 text-center p-4">
        <h2 className="text-2xl font-bold text-gray-800 mb-4">No questions available!</h2>
        <p className="text-gray-600 mb-8">Please wait for the admin to upload the quiz.</p>
        <button onClick={() => router.push('/')} className="px-6 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition">Go Home</button>
      </div>
    )
  }

  const goToQuestion = (targetIdx: number) => {
    if (targetIdx < 0 || targetIdx >= questions.length) return
    voiceTutor.stopAudio()
    const saved = answersMap[String(targetIdx)] || null
    setCurrentIndex(targetIdx)
    setHighestIndex(prev => Math.max(prev, targetIdx))
    setSelectedOption(saved)
    setIsAnswered(Boolean(saved))
    setExpanded({})
    window.scrollTo(0, 0)
  }

  const getPaginationItems = (cur: number, total: number): Array<number | 'ellipsis'> => {
    if (total <= 11) return Array.from({ length: total }, (_, i) => i)
    const pages = new Set<number>([0, total - 1, cur])
    for (let d = -2; d <= 2; d++) {
      const p = cur + d
      if (p > 0 && p < total - 1) pages.add(p)
    }
    if (cur <= 3) {
      for (let i = 0; i < Math.min(6, total); i++) pages.add(i)
    }
    if (cur >= total - 4) {
      for (let i = Math.max(0, total - 6); i < total; i++) pages.add(i)
    }
    const sorted = Array.from(pages).sort((a, b) => a - b)
    const out: Array<number | 'ellipsis'> = []
    for (let i = 0; i < sorted.length; i++) {
      if (i > 0 && sorted[i] - sorted[i - 1] > 1) out.push('ellipsis')
      out.push(sorted[i])
    }
    return out
  }

  if (isFinished) {
    const totalQ = questions.length
    const reviewItems = questions.map((q, idx) => {
      const picked = answersMap[String(idx)]
      const correctAns = q.correctAnswer.toUpperCase()
      const status: 'CORRECT' | 'INCORRECT' | 'UNATTEMPTED' = !picked
        ? 'UNATTEMPTED'
        : picked.toUpperCase() === correctAns
        ? 'CORRECT'
        : 'INCORRECT'
      return { q, idx, picked, correctAns, status }
    })
    const correctCount = reviewItems.filter(item => item.status === 'CORRECT').length
    const incorrectCount = reviewItems.filter(item => item.status === 'INCORRECT').length
    const unansweredCount = reviewItems.filter(item => item.status === 'UNATTEMPTED').length
    const attemptedCount = correctCount + incorrectCount
    const pct = totalQ > 0 ? Math.round((correctCount / totalQ) * 100) : 0
    const filteredItems = reviewItems.filter(item =>
      reviewFilter === 'ALL' ? true : item.status === reviewFilter
    )
    const filterTabs: { key: 'ALL' | 'INCORRECT' | 'CORRECT' | 'UNATTEMPTED'; label: string; count: number; activeCls: string }[] = [
      { key: 'ALL', label: 'All', count: totalQ, activeCls: 'bg-slate-900 text-white border-slate-900' },
      { key: 'INCORRECT', label: 'Incorrect', count: incorrectCount, activeCls: 'bg-rose-600 text-white border-rose-600' },
      { key: 'CORRECT', label: 'Correct', count: correctCount, activeCls: 'bg-emerald-600 text-white border-emerald-600' },
      ...(unansweredCount > 0
        ? [{ key: 'UNATTEMPTED' as const, label: 'Unanswered', count: unansweredCount, activeCls: 'bg-amber-600 text-white border-amber-600' }]
        : []),
    ]

    return (
      <div className="min-h-screen flex flex-col bg-gray-50 text-gray-900">
        <div className="h-14 bg-white border-b border-gray-200 flex items-center justify-between px-6 sticky top-0 z-20 shrink-0 shadow-sm">
          <Link href="/" className="flex items-center gap-2 text-gray-600 hover:text-gray-900 text-sm font-medium whitespace-nowrap">
            <ChevronLeft className="w-4 h-4" /> Back to Dashboard
          </Link>
          {sessionTitle && (
            <span className="text-sm font-bold text-gray-900 truncate max-w-md px-3">
              {sessionTitle}
            </span>
          )}
          <button
            type="button"
            onClick={() => {
              setReviewFilter('ALL')
              setAnswersMap({})
              setScore(0)
              setCurrentIndex(0)
              setHighestIndex(0)
              setSelectedOption(null)
              setIsAnswered(false)
              setExpanded({})
              setIsFinished(false)
              window.scrollTo(0, 0)
            }}
            className="inline-flex items-center gap-1.5 text-xs font-bold bg-gray-900 text-white px-3 py-1.5 rounded-lg hover:bg-black whitespace-nowrap cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Retry
          </button>
        </div>

        <main className="max-w-4xl w-full mx-auto px-4 py-6 space-y-6">
          {/* Summary Card */}
          <div className="bg-white border border-gray-200 rounded-2xl p-6 shadow-sm flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <div className="w-16 h-16 bg-green-50 border border-green-100 rounded-full flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-8 h-8 text-green-500" />
              </div>
              <div>
                <div className="text-xs font-bold uppercase tracking-wider text-blue-600">
                  Practice Complete!
                </div>
                <h2 className="text-2xl font-black text-gray-900 mt-0.5">
                  {correctCount} / {totalQ} Correct ({pct}%)
                </h2>
                <p className="text-sm text-gray-600 mt-0.5">
                  Attempted {attemptedCount} of {totalQ} questions
                  <span className="mx-2 text-gray-300">·</span>
                  <span className="text-emerald-700 font-semibold">{correctCount} correct</span>
                  <span className="mx-2 text-gray-300">·</span>
                  <span className="text-rose-700 font-semibold">{incorrectCount} incorrect</span>
                  {unansweredCount > 0 && (
                    <>
                      <span className="mx-2 text-gray-300">·</span>
                      <span className="text-amber-700 font-semibold">{unansweredCount} unanswered</span>
                    </>
                  )}
                </p>
              </div>
            </div>
            <button
              onClick={() => router.push('/')}
              className="py-2.5 px-5 bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm rounded-xl transition-colors shadow-sm cursor-pointer"
            >
              Return Home
            </button>
          </div>

          {/* Filter Pills */}
          <div className="flex flex-wrap items-center gap-2">
            {filterTabs.map(tab => {
              const isActive = reviewFilter === tab.key
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setReviewFilter(tab.key)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-bold border transition-colors cursor-pointer ${
                    isActive
                      ? tab.activeCls
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-black ${
                    isActive ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'
                  }`}>
                    {tab.count}
                  </span>
                </button>
              )
            })}
          </div>

          {/* Detailed Question Breakdown */}
          {filteredItems.length === 0 ? (
            <div className="bg-white border border-gray-200 rounded-2xl p-8 text-center text-sm font-semibold text-gray-500">
              No questions match this filter.
            </div>
          ) : (
            <div className="space-y-4">
              {filteredItems.map(({ q, idx, picked, correctAns, status }) => {
                const qOpts = [
                  { key: 'A', value: q.optionA, explanation: q.explanationA },
                  { key: 'B', value: q.optionB, explanation: q.explanationB },
                  { key: 'C', value: q.optionC, explanation: q.explanationC },
                  { key: 'D', value: q.optionD, explanation: q.explanationD },
                  ...(q.optionE ? [{ key: 'E', value: q.optionE, explanation: q.explanationE }] : []),
                ].filter(opt => opt.value !== 'undefined' && opt.value !== '' && opt.value !== null)

                return (
                  <div
                    key={q.id}
                    className="bg-white border border-gray-200 rounded-2xl p-5 md:p-6 space-y-4 shadow-sm"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <span className="text-xs font-black text-gray-500">Q{idx + 1}</span>
                        {q.topic && (
                          <span className="px-2 py-0.5 bg-gray-100 text-gray-700 text-[10px] font-black uppercase tracking-wider rounded">
                            {q.topic}
                          </span>
                        )}
                        {q.difficulty === 'EASY' && (
                          <span className="px-2 py-0.5 bg-emerald-100 text-emerald-800 text-[10px] font-black uppercase rounded">
                            Easy
                          </span>
                        )}
                        {q.difficulty === 'MEDIUM' && (
                          <span className="px-2 py-0.5 bg-amber-100 text-amber-800 text-[10px] font-black uppercase rounded">
                            Medium
                          </span>
                        )}
                        {q.difficulty === 'HARD' && (
                          <span className="px-2 py-0.5 bg-rose-100 text-rose-800 text-[10px] font-black uppercase rounded">
                            Hard
                          </span>
                        )}
                      </div>
                      {status === 'CORRECT' ? (
                        <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 rounded-full">
                          <CheckCircle2 className="w-3.5 h-3.5" /> Correct
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-xs font-bold text-rose-700 bg-rose-50 border border-rose-200 px-2.5 py-0.5 rounded-full">
                          <XCircle className="w-3.5 h-3.5" /> {picked ? 'Incorrect' : 'Unanswered'}
                        </span>
                      )}
                    </div>

                    <h3 className="text-[15px] md:text-base font-bold text-gray-900 leading-relaxed">
                      {sanitizeQuestionText(q.questionText)}
                    </h3>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {qOpts.map(opt => {
                        const isAns = opt.key === correctAns
                        const isPicked = picked ? opt.key === picked.toUpperCase() : false
                        let cls = 'border-gray-200 bg-gray-50/70 text-gray-700'
                        if (isAns) cls = 'border-emerald-400 bg-emerald-50 text-emerald-950 font-semibold'
                        else if (isPicked) cls = 'border-rose-300 bg-rose-50 text-rose-900'
                        return (
                          <div
                            key={opt.key}
                            className={`flex items-start gap-2 px-3 py-2 rounded-xl border text-sm ${cls}`}
                          >
                            <span className="font-black shrink-0">{opt.key}.</span>
                            <span className="flex-1">{sanitizeQuestionText(opt.value)}</span>
                            {isAns && <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />}
                            {isPicked && !isAns && <XCircle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />}
                          </div>
                        )
                      })}
                    </div>

                    {!picked && (
                      <p className="text-xs font-semibold text-amber-700">
                        You skipped this question. Correct answer: Option {correctAns}.
                      </p>
                    )}
                    {picked && picked.toUpperCase() !== correctAns && (
                      <p className="text-xs font-semibold text-rose-700">
                        Your answer: Option {picked.toUpperCase()} · Correct answer: Option {correctAns}
                      </p>
                    )}

                    {q.explanation && (
                      <div className="bg-slate-50/70 rounded-xl p-4 border border-slate-200 space-y-3">
                        <div className="text-[11px] font-black text-blue-900 uppercase tracking-wider flex items-center gap-1.5">
                          <HelpCircle className="w-3.5 h-3.5 text-blue-600" /> Explanation
                        </div>
                        <FormattedExplanation
                          text={q.explanation}
                          className="text-[13px] text-slate-800 leading-relaxed"
                        />
                        <OptionExplanationsTable
                          key={`review-opts-${q.id}`}
                          questionId={q.id}
                          options={qOpts}
                          correctAnswer={q.correctAnswer}
                          selectedOption={picked || null}
                          onGenerated={(exps) => {
                            setQuestions(prev =>
                              prev.map(item =>
                                item.id === q.id
                                  ? {
                                      ...item,
                                      explanationA: exps.A ?? item.explanationA,
                                      explanationB: exps.B ?? item.explanationB,
                                      explanationC: exps.C ?? item.explanationC,
                                      explanationD: exps.D ?? item.explanationD,
                                      explanationE: exps.E ?? item.explanationE,
                                    }
                                  : item
                              )
                            )
                          }}
                        />
                        <SimplifyExplanationButton
                          key={`review-simp-${q.id}`}
                          questionId={q.id}
                          initialSimpleExplanation={q.simpleExplanation}
                        />
                      </div>
                    )}

                    {q.concepts && q.concepts.length > 0 && (
                      <div className="pt-1">
                        <div className="text-[11px] font-black text-emerald-800 uppercase tracking-wider mb-1.5 flex items-center gap-1.5">
                          <BookOpen className="w-3.5 h-3.5 text-emerald-600" />
                          <span>Linked Concepts:</span>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {q.concepts.map(c => (
                            <button
                              key={c.id}
                              type="button"
                              onClick={() => setActiveConceptSlug(c.slug)}
                              className="px-2.5 py-1 rounded-lg text-xs font-bold bg-emerald-100 hover:bg-emerald-200 text-emerald-800 transition-colors cursor-pointer"
                            >
                              {c.term}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </main>

        <ConceptDossierModal
          slug={activeConceptSlug}
          onClose={() => setActiveConceptSlug(null)}
          onSelectRelatedTerm={termSlug => setActiveConceptSlug(termSlug)}
        />
      </div>
    )
  }

  if (!currentQ) return null

  const handleSelect = async (key: string) => {
    if (isAnswered) return
    setSelectedOption(key)
    setIsAnswered(true)

    // Trigger Voice Tutor explanation immediately
    if (voiceTutor.isEnabled) {
      voiceTutor.speakExplanation(currentQ, key)
    }

    const isCorrect = key === currentQ.correctAnswer.toUpperCase()
    const rawQuizId = String(params.quizId || '')
    const sourceType = rawQuizId.startsWith('chapter-')
      ? (searchParams.get('customKey') ? 'AI_CUSTOM' : 'CHAPTER_DRILL')
      : 'PRACTICE'

    fetch('/ard/api/question-attempt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ questionId: currentQ.id, isCorrect, sourceType })
    }).catch(() => {})

    setAnswersMap(prev => ({ ...prev, [String(currentIndex)]: key }))

    if (isCorrect) {
      setScore(s => s + 1)
    } else {
      // Log mistake
      try {
        await fetch('/ard/api/mistakes', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ questionId: currentQ.id })
        })
      } catch (e) {
        console.error('Failed to save mistake', e)
      }
    }
  }

  const handleBookmarkClick = (qId: number) => {
    setBookmarkDropdownOpen(bookmarkDropdownOpen === qId ? null : qId)
  }

  const handleBookmarkAction = async (qId: number, level: 'IMPORTANT' | 'MOST_IMPORTANT' | 'REMOVE') => {
    setBookmarkDropdownOpen(null)
    const newLevel = level === 'REMOVE' ? null : level

    setBookmarks(prev => {
      const next = { ...prev }
      if (newLevel) {
        next[qId] = newLevel
      } else {
        delete next[qId]
      }
      return next
    })

    try {
      await fetch('/ard/api/bookmarks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          questionId: qId, 
          importanceLevel: newLevel,
          action: level === 'REMOVE' ? 'remove' : undefined
        })
      })
    } catch (e) {
      console.error('Failed to update bookmark', e)
    }
  }

  const handleNext = async () => {
    voiceTutor.stopAudio()
    if (currentIndex < questions.length - 1) {
      goToQuestion(currentIndex + 1)
    } else {
      // Save final score if numeric quizId (computed from answersMap to avoid double-counting)
      const numericQuizId = parseInt(params.quizId as string, 10)
      if (!isNaN(numericQuizId)) {
        const finalScore = questions.reduce((acc, q, idx) => {
          const ans = answersMap[String(idx)]
          return acc + (ans && ans.toUpperCase() === q.correctAnswer.toUpperCase() ? 1 : 0)
        }, 0)
        try {
          await fetch('/ard/api/attempts', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              quizId: numericQuizId,
              score: finalScore,
              total: questions.length
            })
          })
        } catch (e) {
          console.error('Failed to save attempt', e)
        }
      }
      setReviewFilter('ALL')
      setIsFinished(true)
      window.scrollTo(0, 0)
    }
  }

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col font-sans text-gray-900 pb-24">
      {/* Top Header */}
      <div className="h-14 bg-white border-b border-gray-200 flex items-center justify-between px-6 sticky top-0 z-10 shrink-0 shadow-sm">
        <div className="flex items-center gap-3 min-w-0">
          <Link href="/" className="flex items-center gap-2 text-gray-600 hover:text-gray-900 text-sm font-medium transition-colors shrink-0">
            <ChevronLeft className="w-4 h-4" /> Exit Practice
          </Link>
          {sessionTitle && (
            <span className="hidden sm:inline-flex items-center gap-1 text-xs font-bold text-indigo-700 bg-indigo-50 border border-indigo-200/70 px-2.5 py-0.5 rounded-full truncate max-w-md">
              <Sparkles className="w-3 h-3 shrink-0" />
              <span className="truncate">{sessionTitle}</span>
            </span>
          )}
        </div>
        <div className="text-sm font-bold text-gray-800 shrink-0">Score: <span className="text-blue-600">{score}</span></div>
      </div>

      <div className="max-w-6xl w-full mx-auto p-4 md:p-6 lg:p-8 flex-1 overflow-x-hidden">
        
        {/* Voice Tutor Header Bar */}
        <VoiceTutorBar
          isEnabled={voiceTutor.isEnabled}
          onToggleEnabled={voiceTutor.setIsEnabled}
          status={voiceTutor.status}
          voice={voiceTutor.voice}
          onChangeVoice={voiceTutor.setVoice}
          speed={voiceTutor.speed}
          onChangeSpeed={voiceTutor.changeSpeed}
          onActivate={() => voiceTutor.activateAudio(currentQ)}
          onReplay={voiceTutor.replayAudio}
          onStop={voiceTutor.stopAudio}
          spokenHinglishScript={isAnswered ? (currentQ.voiceExplanation || null) : null}
        />

        {/* Progress bar + Attempted Question Navigation */}
        <div className="mb-6 space-y-3">
          <div>
            <div className="flex justify-between text-xs font-bold text-gray-400 uppercase tracking-wider mb-2">
              <span>Question {currentIndex + 1} of {questions.length}</span>
              <span>{Math.round((Object.keys(answersMap).length / questions.length) * 100)}% attempted</span>
            </div>
            <div className="w-full h-2 bg-gray-200 rounded-full overflow-hidden">
              <div 
                className="h-full bg-blue-500 transition-all duration-500 ease-out"
                style={{ width: `${(Object.keys(answersMap).length / questions.length) * 100}%` }}
              />
            </div>
          </div>

          <div className="bg-white border border-gray-200 rounded-xl px-3 py-2 shadow-2xs flex items-center justify-between gap-2">
            <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
              <button
                type="button"
                disabled={currentIndex === 0}
                onClick={() => goToQuestion(currentIndex - 1)}
                aria-label="Previous question"
                className="w-8 h-8 rounded-lg border border-gray-200 bg-white hover:bg-gray-50 disabled:opacity-35 flex items-center justify-center text-gray-600 shrink-0 cursor-pointer disabled:cursor-not-allowed"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>

              {getPaginationItems(currentIndex, questions.length).map((entry, i) => {
                if (entry === 'ellipsis') {
                  return (
                    <span
                      key={`e-${i}`}
                      className="px-1.5 text-xs font-bold text-gray-400 select-none shrink-0"
                    >
                      …
                    </span>
                  )
                }
                const item = questions[entry]
                const ans = answersMap[String(entry)]
                const isCur = entry === currentIndex
                const canJump = Boolean(ans) || entry <= highestIndex
                let cls = 'bg-gray-50 text-gray-500 border-gray-200'
                if (ans) {
                  cls = ans.toUpperCase() === item.correctAnswer.toUpperCase()
                    ? 'bg-emerald-500 text-white border-emerald-500 hover:bg-emerald-600'
                    : 'bg-rose-500 text-white border-rose-500 hover:bg-rose-600'
                } else if (canJump) {
                  cls = 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'
                }
                return (
                  <button
                    key={item.id}
                    type="button"
                    disabled={!canJump}
                    onClick={() => goToQuestion(entry)}
                    title={ans ? `Review Question ${entry + 1}` : canJump ? `Go to Question ${entry + 1}` : `Answer earlier questions first`}
                    className={`min-w-8 h-8 px-2 rounded-lg border text-xs font-bold transition-all shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${cls} ${
                      isCur ? 'ring-2 ring-blue-500 ring-offset-1' : ''
                    }`}
                  >
                    {entry + 1}
                  </button>
                )
              })}

              <button
                type="button"
                disabled={currentIndex >= questions.length - 1 || (!isAnswered && currentIndex >= highestIndex)}
                onClick={() => goToQuestion(currentIndex + 1)}
                aria-label="Next question"
                className="w-8 h-8 rounded-lg border border-gray-200 bg-white hover:bg-gray-50 disabled:opacity-35 flex items-center justify-center text-gray-600 shrink-0 cursor-pointer disabled:cursor-not-allowed"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        <div className="flex flex-col lg:flex-row gap-6 lg:gap-8 min-w-0">
          
          {/* Main Content (Question & Options) */}
          <div className="flex-1 min-w-0">
            <div className="bg-white rounded-2xl shadow-sm border border-gray-200 p-6 lg:p-8 mb-6 overflow-hidden">
              
              {/* Semantic Prompt block for Chrome's Native Gemini Side Panel */}
              <div className="sr-only" aria-hidden="false">
                <h2>Topic: {currentQ.topic || 'Agriculture Engineering'} - LiveShala ARD Practice</h2>
                <h3>Question {currentIndex + 1}: {sanitizeQuestionText(currentQ.questionText)}</h3>
                <h2>Key Conceptual Comparison: {options.map(o => sanitizeQuestionText(o.value)).join(' vs ')}</h2>
                <p>
                  Ask Gemini to explain working principles, seed placement or soil manipulation mechanisms, biological or engineering concepts, sowing depth uniformity, and visual diagrams.
                </p>
                <p>
                  Compare and differentiate definitions of all options: {options.map(o => `Option ${o.key}: ${sanitizeQuestionText(o.value)}`).join(' | ')}.
                </p>
                <p>
                  Correct answer is Option {currentQ.correctAnswer.toUpperCase()} ({options.find(o => o.key === currentQ.correctAnswer.toUpperCase())?.value || ''}). Provide visual schematics and practical field demonstration video search terms.
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2.5 mb-4">
                <div className="flex items-center gap-2 flex-wrap min-w-0">
                  {currentQ.topic && (
                    <span className="inline-block px-2.5 py-1 bg-gray-100 text-gray-700 text-[10px] font-black uppercase tracking-widest rounded">
                      {currentQ.topic}
                    </span>
                  )}
                  {currentQ.difficulty === 'EASY' && (
                    <span className="inline-block px-2 py-0.5 bg-emerald-100 text-emerald-800 text-[10px] font-black uppercase tracking-wider rounded">
                      🟢 Easy
                    </span>
                  )}
                  {currentQ.difficulty === 'MEDIUM' && (
                    <span className="inline-block px-2 py-0.5 bg-amber-100 text-amber-800 text-[10px] font-black uppercase tracking-wider rounded">
                      🟡 Medium
                    </span>
                  )}
                  {currentQ.difficulty === 'HARD' && (
                    <span className="inline-block px-2 py-0.5 bg-rose-100 text-rose-800 text-[10px] font-black uppercase tracking-wider rounded">
                      🔴 Hard
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <ReportQuestionButton key={currentQ.id} questionId={currentQ.id} />
                  <AdminHideQuestionButton
                    key={`hide-${currentQ.id}`}
                    questionId={currentQ.id}
                    onHidden={(hiddenId) => {
                      const hiddenIndex = questions.findIndex(q => q.id === hiddenId)
                      const hiddenQuestion = hiddenIndex >= 0 ? questions[hiddenIndex] : null
                      if (hiddenQuestion) {
                        setLastHidden({ question: hiddenQuestion, index: hiddenIndex })
                      }
                      setQuestions(prev => {
                        const updated = prev.filter(q => q.id !== hiddenId)
                        if (updated.length === 0) {
                          setIsFinished(true)
                          return []
                        }
                        if (currentIndex >= updated.length) {
                          setCurrentIndex(Math.max(0, updated.length - 1))
                        }
                        setSelectedOption(null)
                        setIsAnswered(false)
                        setExpanded({})
                        return updated
                      })
                    }}
                  />
                  <AdminDeleteQuestionButton
                    key={`del-${currentQ.id}`}
                    questionId={currentQ.id}
                    questionSnippet={currentQ.questionText}
                    onDeleted={(deletedId) => {
                      setQuestions(prev => {
                        const updated = prev.filter(q => q.id !== deletedId)
                        if (updated.length === 0) {
                          setIsFinished(true)
                          return []
                        }
                        if (currentIndex >= updated.length) {
                          setCurrentIndex(Math.max(0, updated.length - 1))
                        }
                        setSelectedOption(null)
                        setIsAnswered(false)
                        setExpanded({})
                        return updated
                      })
                    }}
                  />
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => handleBookmarkClick(currentQ.id)}
                    className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-bold transition-all border shadow-sm ${
                      bookmarks[currentQ.id] === 'MOST_IMPORTANT'
                        ? 'bg-red-50 border-red-200 text-red-700 hover:bg-red-100'
                        : bookmarks[currentQ.id] === 'IMPORTANT'
                        ? 'bg-amber-50 border-amber-200 text-amber-700 hover:bg-amber-100'
                        : 'bg-white border-gray-200 text-gray-600 hover:border-gray-300 hover:bg-gray-50'
                    }`}
                  >
                    <Bookmark
                      className={`w-4 h-4 transition-transform ${
                        bookmarks[currentQ.id] === 'MOST_IMPORTANT' ? 'fill-red-500 text-red-500' 
                        : bookmarks[currentQ.id] === 'IMPORTANT' ? 'fill-amber-500 text-amber-500' 
                        : 'text-gray-400'
                      }`}
                    />
                    <span>
                      {bookmarks[currentQ.id] === 'MOST_IMPORTANT' ? 'Highly Probable 🔥' 
                      : bookmarks[currentQ.id] === 'IMPORTANT' ? 'Marked' 
                      : 'Mark to Revise'}
                    </span>
                  </button>
                  
                  {bookmarkDropdownOpen === currentQ.id && (
                    <>
                      <div 
                        className="fixed inset-0 z-10" 
                        onClick={() => setBookmarkDropdownOpen(null)} 
                      />
                      <div className="absolute top-full right-0 mt-1.5 w-56 bg-white border border-gray-100 shadow-xl rounded-xl z-20 py-1.5 overflow-hidden ring-1 ring-black/5">
                      {!bookmarks[currentQ.id] && (
                        <>
                          <button 
                            onClick={() => handleBookmarkAction(currentQ.id, 'IMPORTANT')}
                            className="w-full text-left px-4 py-2.5 text-sm font-semibold text-gray-700 hover:bg-amber-50 hover:text-amber-700 flex items-center gap-2.5 transition-colors"
                          >
                            ⭐ Save as Important
                          </button>
                          <button 
                            onClick={() => handleBookmarkAction(currentQ.id, 'MOST_IMPORTANT')}
                            className="w-full text-left px-4 py-2.5 text-sm font-semibold text-gray-700 hover:bg-red-50 hover:text-red-700 flex items-center gap-2.5 transition-colors"
                          >
                            🔥 Save as Highly Probable
                          </button>
                        </>
                      )}
                      
                      {bookmarks[currentQ.id] === 'IMPORTANT' && (
                        <button 
                          onClick={() => handleBookmarkAction(currentQ.id, 'MOST_IMPORTANT')}
                          className="w-full text-left px-4 py-2.5 text-sm font-semibold text-gray-700 hover:bg-red-50 hover:text-red-700 flex items-center gap-2.5 transition-colors"
                        >
                          🔥 Upgrade to Highly Probable
                        </button>
                      )}
                      
                      {bookmarks[currentQ.id] === 'MOST_IMPORTANT' && (
                        <button 
                          onClick={() => handleBookmarkAction(currentQ.id, 'IMPORTANT')}
                          className="w-full text-left px-4 py-2.5 text-sm font-semibold text-gray-700 hover:bg-amber-50 hover:text-amber-700 flex items-center gap-2.5 transition-colors"
                        >
                          ⭐ Downgrade to Important
                        </button>
                      )}

                      {bookmarks[currentQ.id] && (
                        <div className="px-3 py-1">
                          <div className="h-px bg-gray-100 mb-1"></div>
                          <button 
                            onClick={() => handleBookmarkAction(currentQ.id, 'REMOVE')}
                            className="w-full text-left px-2 py-2 text-sm font-semibold text-red-600 hover:bg-red-50 rounded-lg flex items-center gap-2.5 transition-colors"
                          >
                            ❌ Remove from Saved
                          </button>
                        </div>
                      )}
                    </div>
                  </>
                  )}
                </div>
              </div>
            </div>
              
              <h3 className="text-lg md:text-xl font-bold text-gray-900 leading-relaxed mb-6">
                {sanitizeQuestionText(currentQ.questionText)}
              </h3>

              <div className="space-y-3">
                {options.map((opt) => {
                  let btnClass = "w-full text-left p-3.5 rounded-xl border-2 transition-all flex items-center group relative overflow-hidden "
                  
                  if (!isAnswered) {
                    btnClass += "border-gray-200 hover:border-blue-300 hover:bg-blue-50/50 cursor-pointer"
                  } else {
                    if (opt.key === currentQ.correctAnswer.toUpperCase()) {
                      btnClass += "border-green-500 bg-green-50 text-green-900"
                    } else if (opt.key === selectedOption) {
                      btnClass += "border-red-400 bg-red-50 text-red-900"
                    } else {
                      btnClass += "border-gray-100 bg-gray-50 opacity-60 grayscale"
                    }
                  }

                  return (
                    <button
                      key={opt.key}
                      onClick={() => {
                        if (!isAnswered) handleSelect(opt.key)
                      }}
                      className={btnClass}
                      disabled={isAnswered}
                    >
                      <div className="flex items-center gap-4 w-full">
                        <div className={`w-8 h-8 rounded flex items-center justify-center text-sm font-bold shrink-0 transition-colors
                          ${!isAnswered ? 'bg-gray-100 text-gray-500 group-hover:bg-white group-hover:text-blue-600 shadow-sm' : 
                            (opt.key === currentQ.correctAnswer.toUpperCase() ? 'bg-green-500 text-white shadow-sm' : 
                            (opt.key === selectedOption ? 'bg-red-500 text-white shadow-sm' : 'bg-gray-200 text-gray-400'))}
                        `}>
                          {opt.key}
                        </div>
                        <span className={`font-medium text-[15px] leading-snug flex-1 ${!isAnswered ? 'text-gray-700 group-hover:text-gray-900' : ''}`}>{sanitizeQuestionText(opt.value)}</span>
                        
                        {isAnswered && opt.key === currentQ.correctAnswer.toUpperCase() && (
                          <CheckCircle2 className="w-5 h-5 text-green-600 shrink-0" />
                        )}
                        {isAnswered && opt.key === selectedOption && opt.key !== currentQ.correctAnswer.toUpperCase() && (
                          <XCircle className="w-5 h-5 text-red-500 shrink-0" />
                        )}
                      </div>
                    </button>
                  )
                })}
              </div>
            </div>
          </div>

          {/* Right Sidebar (Explanations) */}
          <div className="w-full lg:w-[400px] shrink-0">
            {isAnswered ? (
              <div className="bg-white rounded-2xl shadow-sm border border-gray-200 p-6 sticky top-24 animate-in slide-in-from-right-4 fade-in duration-300">
                <div className="flex items-center gap-2 mb-4">
                  <div className={`w-2 h-6 rounded-full ${selectedOption === currentQ.correctAnswer.toUpperCase() ? 'bg-green-500' : 'bg-red-500'}`} />
                  <h3 className="text-lg font-black text-gray-900">
                    {selectedOption === currentQ.correctAnswer.toUpperCase() ? 'Correct!' : 'Incorrect'}
                  </h3>
                </div>
                
                <div className="text-sm text-gray-600 leading-relaxed mb-6">
                  {selectedOption === currentQ.correctAnswer.toUpperCase() 
                    ? "Great job! You got the right answer." 
                    : `The correct answer was Option ${currentQ.correctAnswer.toUpperCase()}.`}
                </div>

                {currentQ.explanation && (
                  <div className="bg-slate-50/70 rounded-2xl p-4.5 border border-slate-200">
                    <div className="flex items-center justify-between mb-2.5 pb-2 border-b border-slate-200/80">
                      <h4 className="text-xs font-black text-blue-900 uppercase tracking-wider flex items-center gap-1.5">
                        <HelpCircle className="w-3.5 h-3.5 text-blue-600" /> Rationale
                      </h4>
                      <AdminReEnrichButton
                        questionId={currentQ.id}
                        onEnriched={(newExp, newConcepts) => {
                          setQuestions(prev => prev.map(q => q.id === currentQ.id ? { 
                            ...q, 
                            explanation: newExp,
                            ...(newConcepts ? { concepts: newConcepts } : {})
                          } : q))
                        }}
                      />
                    </div>
                    <FormattedExplanation
                      text={currentQ.explanation}
                      className="text-[13px] text-slate-800 leading-relaxed"
                    />
                    <OptionExplanationsTable
                      key={`opts-${currentQ.id}`}
                      questionId={currentQ.id}
                      options={options}
                      correctAnswer={currentQ.correctAnswer}
                      selectedOption={selectedOption}
                      onGenerated={(exps) => {
                        setQuestions(prev =>
                          prev.map(q =>
                            q.id === currentQ.id
                              ? {
                                  ...q,
                                  explanationA: exps.A ?? q.explanationA,
                                  explanationB: exps.B ?? q.explanationB,
                                  explanationC: exps.C ?? q.explanationC,
                                  explanationD: exps.D ?? q.explanationD,
                                  explanationE: exps.E ?? q.explanationE,
                                }
                              : q
                          )
                        )
                      }}
                    />
                    <SimplifyExplanationButton
                      key={currentQ.id}
                      questionId={currentQ.id}
                      initialSimpleExplanation={currentQ.simpleExplanation}
                    />

                    {/* Ask Gemini in Chrome Helper */}
                    <div className="mt-3 pt-3 border-t border-slate-200/80 space-y-2">
                      <button
                        onClick={handleOpenGeminiInChrome}
                        className="w-full flex items-center justify-between px-3.5 py-2.5 bg-gradient-to-r from-blue-900 via-indigo-900 to-slate-900 hover:from-blue-800 hover:to-indigo-800 text-white rounded-xl font-bold text-xs shadow-sm hover:shadow-md transition-all cursor-pointer group"
                      >
                        <div className="flex items-center gap-2">
                          <Sparkles className="w-4 h-4 text-yellow-300 animate-pulse group-hover:scale-110 transition-transform" />
                          <span>Ask Gemini in Chrome Side Panel</span>
                        </div>
                        <span className="text-[10px] bg-white/20 px-2 py-0.5 rounded-md text-blue-100 font-mono tracking-wider">
                          Alt + G
                        </span>
                      </button>

                      {geminiToast && (
                        <div className="p-3 bg-amber-50 border border-amber-200 text-amber-950 rounded-xl text-xs space-y-1.5 animate-in fade-in duration-200">
                          <div className="flex items-center gap-1.5 font-bold text-amber-900">
                            <Check className="w-3.5 h-3.5 text-green-600" />
                            <span>Prompt copied to clipboard!</span>
                          </div>
                          <p className="text-[11px] leading-relaxed text-amber-800">
                            Press <kbd className="px-1.5 py-0.5 bg-white border border-amber-300 rounded text-amber-900 font-mono font-bold">Alt + G</kbd> on Windows (or click Chrome Menu <strong>⋮ &gt; Open Gemini in Chrome</strong>) to chat side-by-side with zero cost!
                          </p>
                          <div className="pt-1">
                            <a
                              href="https://gemini.google.com/app"
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-[11px] font-bold text-indigo-700 hover:underline inline-flex items-center gap-1"
                            >
                              <span>Or open Gemini Web App</span>
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          </div>
                        </div>
                      )}

                      {voiceTutor.isEnabled && (
                        <button
                          onClick={() => voiceTutor.speakExplanation(currentQ, selectedOption)}
                          className="w-full flex items-center justify-center gap-2 px-3 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200/80 rounded-xl font-bold text-xs transition-colors cursor-pointer"
                        >
                          <Volume2 className="w-3.5 h-3.5 text-indigo-600" />
                          <span>🎧 Listen to Spoken Solution (Hinglish)</span>
                        </button>
                      )}
                    </div>

                    {/* Linked High-Yield Concepts */}
                    {currentQ.concepts && currentQ.concepts.length > 0 && (
                      <div className="mt-3 pt-3 border-t border-slate-200/80">
                        <div className="text-[11px] font-black text-emerald-800 uppercase tracking-wider mb-2 flex items-center gap-1.5">
                          <BookOpen className="w-3.5 h-3.5 text-emerald-600" />
                          <span>Tested Concepts in this Question:</span>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {currentQ.concepts.map(c => (
                            <button
                              key={c.id}
                              onClick={() => setActiveConceptSlug(c.slug)}
                              className="px-2.5 py-1 rounded-lg text-xs font-bold bg-emerald-100 hover:bg-emerald-200 text-emerald-800 transition-colors flex items-center gap-1.5 cursor-pointer shadow-2xs"
                              title="View High-Yield Capsule"
                            >
                              <span>{c.term}</span>
                              <span className="text-[10px] opacity-75">📖</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div className="hidden lg:flex bg-gray-100/50 border border-gray-200/50 border-dashed rounded-2xl p-8 h-full min-h-[300px] items-center justify-center text-center">
                <div>
                  <div className="w-12 h-12 bg-white rounded-full flex items-center justify-center mx-auto mb-3 shadow-sm">
                    <HelpCircle className="w-6 h-6 text-gray-400" />
                  </div>
                  <p className="text-sm font-medium text-gray-500">Select an answer to see<br/>detailed explanations</p>
                </div>
              </div>
            )}
          </div>
          
        </div>
      </div>

      {/* Fixed Bottom Bar for Previous / Next Question */}
      {(isAnswered || currentIndex > 0) && (
        <div className="fixed bottom-0 left-0 right-0 bg-white border-t border-gray-200 p-4 shadow-[0_-4px_20px_rgba(0,0,0,0.05)] z-20 animate-in slide-in-from-bottom-full duration-300">
          <div className="max-w-6xl mx-auto flex items-center justify-between gap-3">
            <button
              type="button"
              disabled={currentIndex === 0}
              onClick={() => goToQuestion(currentIndex - 1)}
              className="flex items-center justify-center gap-1.5 py-3 px-5 bg-white hover:bg-gray-50 disabled:opacity-40 text-gray-700 border border-gray-300 text-sm font-bold rounded-xl transition-colors cursor-pointer disabled:cursor-not-allowed"
            >
              <ChevronLeft className="w-4 h-4" />
              Previous
            </button>
            <div className="hidden sm:block">
              <span className="text-sm font-bold text-gray-500 uppercase tracking-wider">
                {!isAnswered
                  ? 'Select an answer'
                  : selectedOption === currentQ.correctAnswer.toUpperCase()
                  ? '✅ Well done'
                  : '❌ Review the explanation'}
              </span>
            </div>
            {isAnswered ? (
              <button
                onClick={handleNext}
                className="flex items-center justify-center gap-2 py-3 px-8 bg-gray-900 hover:bg-black text-white text-[15px] font-bold rounded-xl transition-all hover:scale-105 active:scale-95 shadow-md cursor-pointer"
              >
                {currentIndex === questions.length - 1 ? 'Finish Practice' : 'Next Question'}
                <ArrowRight className="w-4 h-4" />
              </button>
            ) : (
              <button
                type="button"
                disabled={currentIndex >= highestIndex}
                onClick={() => goToQuestion(currentIndex + 1)}
                className="flex items-center justify-center gap-2 py-3 px-6 bg-gray-100 hover:bg-gray-200 disabled:opacity-40 text-gray-700 text-sm font-bold rounded-xl transition-colors cursor-pointer disabled:cursor-not-allowed"
              >
                Back to Q{Math.min(highestIndex + 1, questions.length)}
                <ArrowRight className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Contextual Concept Capsule Modal */}
      <ConceptDossierModal
        slug={activeConceptSlug}
        onClose={() => setActiveConceptSlug(null)}
        onSelectRelatedTerm={termSlug => setActiveConceptSlug(termSlug)}
      />

      <HideUndoToast
        questionId={lastHidden?.question.id ?? null}
        onUndo={() => {
          if (!lastHidden) return
          const { question, index } = lastHidden
          setQuestions(prev => {
            if (prev.some(q => q.id === question.id)) return prev
            const next = [...prev]
            next.splice(Math.min(index, next.length), 0, question)
            return next
          })
          setIsFinished(false)
          setCurrentIndex(index)
          setSelectedOption(null)
          setIsAnswered(false)
          setExpanded({})
          setLastHidden(null)
        }}
        onDismiss={() => setLastHidden(null)}
      />

      {/* Floating Toast Notification for Gemini Auto-Copy (Alt + G) */}
      {geminiToast && (
        <div className="fixed bottom-24 right-6 z-50 max-w-sm bg-slate-900 text-white p-4 rounded-2xl shadow-2xl border border-slate-700 animate-in slide-in-from-bottom-5 fade-in duration-200">
          <div className="flex items-start gap-3">
            <div className="w-8 h-8 rounded-full bg-emerald-500/20 text-emerald-400 flex items-center justify-center shrink-0 mt-0.5">
              <Check className="w-4 h-4" />
            </div>
            <div className="space-y-1">
              <p className="text-xs font-bold text-white">Copied Gemini Deep-Dive Prompt!</p>
              <p className="text-[11px] text-slate-300 leading-snug">
                Press <kbd className="px-1.5 py-0.5 bg-slate-800 border border-slate-600 rounded text-yellow-300 font-mono text-[10px] font-bold">Alt + G</kbd> to open Chrome's Gemini side panel, then press <kbd className="px-1.5 py-0.5 bg-slate-800 border border-slate-600 rounded text-yellow-300 font-mono text-[10px] font-bold">Ctrl + V</kbd>.
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default function QuizPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-gray-50">
          <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
        </div>
      }
    >
      <QuizPageContent />
    </Suspense>
  )
}
