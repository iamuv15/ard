'use client'

import React, { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import {
  AlertTriangle,
  ArrowLeft,
  Bookmark,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Flame,
  HelpCircle,
  Layers,
  Loader2,
  Menu,
  Play,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Target,
  X,
  XCircle,
  Zap,
} from 'lucide-react'
import { FormattedQuestion } from '@/components/FormattedQuestion'
import { FormattedExplanation } from '@/components/FormattedExplanation'
import { QuestionExplainerPanel, type ConceptTag } from '@/components/QuestionExplainerPanel'
import { ConceptDossierModal } from '@/components/concepts/ConceptDossierModal'
import { ReportQuestionButton } from '@/components/ReportQuestionButton'
import { AdminHideQuestionButton } from '@/components/admin/AdminHideQuestionButton'
import { AdminDeleteQuestionButton } from '@/components/admin/AdminDeleteQuestionButton'
import { HideUndoToast } from '@/components/admin/HideUndoToast'
import { parseQuestionLayout } from '@/lib/questionLayout'
import { sanitizeQuestionText } from '@/lib/sanitizeQuestion'

type TierKey = 'MUST_DO' | 'HIGH_YIELD' | 'CORE' | 'OPTIONAL'
type CountChoice = 15 | 25 | 50 | 'ALL'
type OrderChoice = 'SHUFFLED' | 'TOPIC'
type StatusChoice = 'ALL' | 'UNATTEMPTED' | 'INCORRECT'

type ResumeSessionMeta = {
  id: string
  chapterId: number
  tier: string
  subtopic: string
  mode: 'PRACTICE' | 'TIMED'
  label: string
  totalQuestions: number
  currentIndex: number
  answeredCount: number
  updatedAt: string
}

type SubtopicStat = {
  subtopic: string
  total: number
  MUST_DO: number
  HIGH_YIELD: number
  OPTIONAL: number
}

type GapRow = {
  subtopic: string
  pyqHits: number
  pyqYears: number[]
  ardshalaTotal: number
  status: string
}

type ChapterSummary = {
  id: number
  name: string
  pyqCount?: number
  total: number
  counts: {
    MUST_DO: number
    HIGH_YIELD: number
    OPTIONAL: number
  }
  evergreenCount: number
  progress?: { attempted: number; correct: number; incorrect: number }
  subtopics: SubtopicStat[]
  gaps: GapRow[]
}

type BasicChapter = {
  id: number
  name: string
  order: number
  pyqCount?: number
}

type PriorityQuestion = {
  id: number
  questionText: string
  questionLayout?: unknown | null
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
  correctAnswer: string
  explanation?: string | null
  simpleExplanation?: string | null
  topic?: string | null
  concepts?: ConceptTag[]
  priority: {
    tier: 'MUST_DO' | 'HIGH_YIELD' | 'OPTIONAL'
    subtopic: string
    coreFactKey: string
    matchType: string
    matchedPyqYears: number[]
    reason: string
    isEvergreen: boolean
  }
}

const EXAM_TARGET_MS = new Date('2027-02-01T09:00:00+05:30').getTime()

function getChapterIcon(name: string) {
  const lower = name.toLowerCase()
  if (lower.includes('soil')) return '🌱'
  if (lower.includes('animal') || lower.includes('husbandry') || lower.includes('poultry')) return '🐄'
  if (lower.includes('horticulture') || lower.includes('fruit')) return '🍎'
  if (lower.includes('agronomy') || lower.includes('crop')) return '🌾'
  if (lower.includes('irrigation') || lower.includes('water')) return '💧'
  if (lower.includes('engineering') || lower.includes('machinery') || lower.includes('mechan')) return '🚜'
  if (lower.includes('nutrition') || lower.includes('fertilizer')) return '🧪'
  if (lower.includes('seed')) return '🥜'
  if (lower.includes('extension')) return '📢'
  if (lower.includes('forestry')) return '🌲'
  if (lower.includes('fish')) return '🐟'
  if (lower.includes('ecology')) return '🌿'
  if (lower.includes('basic')) return '📚'
  return '📝'
}

function getTierBadge(tier: 'MUST_DO' | 'HIGH_YIELD' | 'OPTIONAL') {
  if (tier === 'MUST_DO') {
    return { label: 'Must Do', cls: 'bg-rose-50 text-rose-700 border-rose-200' }
  }
  if (tier === 'HIGH_YIELD') {
    return { label: 'High Yield', cls: 'bg-amber-50 text-amber-800 border-amber-200' }
  }
  return { label: 'Optional', cls: 'bg-slate-100 text-slate-700 border-slate-200' }
}

function getTierLabel(tier: TierKey) {
  if (tier === 'MUST_DO') return 'Must Do'
  if (tier === 'HIGH_YIELD') return 'High Yield'
  if (tier === 'CORE') return 'Must Do + High Yield'
  return 'Optional'
}

function formatClock(sec: number) {
  const s = Math.max(0, sec)
  const m = Math.floor(s / 60)
  const rem = s % 60
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`
}

function getPaginationItems(currentIdx: number, total: number): Array<number | 'ellipsis'> {
  if (total <= 11) {
    return Array.from({ length: total }, (_, i) => i)
  }
  const cur = currentIdx
  const pages = new Set<number>([0, total - 1, cur])
  for (let d = -2; d <= 2; d++) {
    const p = cur + d
    if (p > 0 && p < total - 1) pages.add(p)
  }
  // Keep edge runs clean near start/end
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

function shuffleArray<T>(items: T[]): T[] {
  const copy = [...items]
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[copy[i], copy[j]] = [copy[j], copy[i]]
  }
  return copy
}

function useExamCountdown() {
  const [now, setNow] = useState<number>(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(id)
  }, [])
  const diff = Math.max(0, EXAM_TARGET_MS - now)
  const days = Math.floor(diff / (1000 * 60 * 60 * 24))
  const hours = Math.floor((diff / (1000 * 60 * 60)) % 24)
  const mins = Math.floor((diff / (1000 * 60)) % 60)
  return { days, hours, mins, expired: diff === 0 }
}

export default function LastMinuteClient() {
  const countdown = useExamCountdown()
  const [isAdmin, setIsAdmin] = useState(false)
  const [chapters, setChapters] = useState<ChapterSummary[]>([])
  const [allChapters, setAllChapters] = useState<BasicChapter[]>([])
  const [loadingChapters, setLoadingChapters] = useState(true)
  const [selectedChapterId, setSelectedChapterId] = useState<number | null>(null)
  const [sidebarOpen, setSidebarOpen] = useState(false)

  // Quick Launch Builder state (matching screenshot #2)
  const [builderTier, setBuilderTier] = useState<TierKey>('MUST_DO')
  const [countChoice, setCountChoice] = useState<CountChoice>(25)
  const [orderChoice, setOrderChoice] = useState<OrderChoice>('SHUFFLED')
  const [statusChoice, setStatusChoice] = useState<StatusChoice>('ALL')
  const [resumeSession, setResumeSession] = useState<ResumeSessionMeta | null>(null)
  const [launching, setLaunching] = useState(false)

  // Subtopic accordion state (matching screenshot #3)
  const [expandedSubtopics, setExpandedSubtopics] = useState<Record<string, boolean>>({})
  const [showGaps, setShowGaps] = useState(false)
  const [passageCollapsed, setPassageCollapsed] = useState(false)
  const [jumpInput, setJumpInput] = useState('')
  const [activeConceptSlug, setActiveConceptSlug] = useState<string | null>(null)
  const [bookmarks, setBookmarks] = useState<Record<number, string>>({})
  const [bookmarkDropdownOpen, setBookmarkDropdownOpen] = useState<number | null>(null)
  const [lastHidden, setLastHidden] = useState<{
    question: PriorityQuestion
    index: number
    answer?: string
  } | null>(null)
  const [reviewFilter, setReviewFilter] = useState<'ALL' | 'INCORRECT' | 'CORRECT' | 'UNATTEMPTED'>('ALL')

  // Active quiz/practice session
  const [session, setSession] = useState<{
    id?: string
    chapterId: number
    mode: 'PRACTICE' | 'TIMED'
    label: string
    questions: PriorityQuestion[]
    currentIndex: number
    answers: Record<number, string>
    submitted: boolean
    timeLeftSec: number
  } | null>(null)

  function refreshOverview() {
    return fetch('/api/last-minute')
      .then(r => r.json())
      .then(data => {
        setIsAdmin(Boolean(data?.isAdmin))
        setResumeSession(data?.resumeSession || null)
        const list: ChapterSummary[] = Array.isArray(data?.chapters) ? data.chapters : []
        const all: BasicChapter[] = Array.isArray(data?.allChapters) ? data.allChapters : []
        setChapters(list)
        setAllChapters(all)
        setSelectedChapterId(prev => prev ?? (list.length > 0 ? list[0].id : null))
      })
      .catch(err => console.error(err))
  }

  useEffect(() => {
    let active = true
    setLoadingChapters(true)
    refreshOverview().finally(() => {
      if (active) setLoadingChapters(false)
    })
    fetch('/api/bookmarks')
      .then(r => r.json())
      .then(data => {
        if (active && data?.bookmarksRecord) setBookmarks(data.bookmarksRecord)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [])

  const chapterMap = useMemo(
    () => new Map(chapters.map(c => [c.id, c])),
    [chapters]
  )
  const activeChapter = useMemo(
    () => chapters.find(c => c.id === selectedChapterId) || null,
    [chapters, selectedChapterId]
  )

  const totalPrioritizedQuestions = useMemo(
    () => chapters.reduce((acc, c) => acc + c.total, 0),
    [chapters]
  )

  const builderAvailableCount = useMemo(() => {
    if (!activeChapter) return 0
    if (builderTier === 'CORE') {
      return activeChapter.counts.MUST_DO + activeChapter.counts.HIGH_YIELD
    }
    return activeChapter.counts[builderTier]
  }, [activeChapter, builderTier])

  // Countdown timer for TIMED mode
  useEffect(() => {
    if (!session || session.mode !== 'TIMED' || session.submitted) return
    const timer = setInterval(() => {
      setSession(prev => {
        if (!prev || prev.mode !== 'TIMED' || prev.submitted) return prev
        if (prev.timeLeftSec <= 1) return { ...prev, timeLeftSec: 0, submitted: true }
        return { ...prev, timeLeftSec: prev.timeLeftSec - 1 }
      })
    }, 1000)
    return () => clearInterval(timer)
  }, [session?.mode, session?.submitted])

  // Silent debounced save of session progress whenever index/answers/submitted change
  useEffect(() => {
    if (!session?.id) return
    const timer = setTimeout(() => {
      fetch('/api/last-minute/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: session.id,
          currentIndex: session.currentIndex,
          answersJson: session.answers,
          timeLeftSec: session.mode === 'TIMED' ? session.timeLeftSec : null,
          isCompleted: session.submitted,
        }),
      }).catch(() => {})
    }, 350)
    return () => clearTimeout(timer)
  }, [session?.id, session?.currentIndex, session?.answers, session?.submitted])

  async function handleResumeSession() {
    if (!resumeSession || launching) return
    setLaunching(true)
    try {
      const res = await fetch(`/api/last-minute/session?id=${encodeURIComponent(resumeSession.id)}`)
      const data = await res.json()
      const s = data?.session
      const list: PriorityQuestion[] = Array.isArray(data?.questions) ? data.questions : []
      if (!s || list.length === 0) {
        setResumeSession(null)
        return
      }
      setSession({
        id: s.id,
        chapterId: s.chapterId,
        mode: s.mode === 'TIMED' ? 'TIMED' : 'PRACTICE',
        label: s.label,
        questions: list,
        currentIndex: Math.min(Math.max(0, Number(s.currentIndex) || 0), list.length - 1),
        answers: s.answersJson && typeof s.answersJson === 'object' ? s.answersJson : {},
        submitted: false,
        timeLeftSec: typeof s.timeLeftSec === 'number' ? s.timeLeftSec : list.length * 60,
      })
    } catch (err) {
      console.error(err)
    } finally {
      setLaunching(false)
    }
  }

  async function handleDiscardResume() {
    if (!resumeSession) return
    const id = resumeSession.id
    setResumeSession(null)
    fetch(`/api/last-minute/session?id=${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {})
  }

  async function launchQuiz({
    tier,
    subtopic = 'ALL',
    mode,
    count,
    order,
    status = 'ALL',
    label,
  }: {
    tier: TierKey
    subtopic?: string
    mode: 'PRACTICE' | 'TIMED'
    count: CountChoice
    order: OrderChoice
    status?: StatusChoice
    label: string
  }) {
    if (!selectedChapterId || launching) return
    setLaunching(true)
    try {
      const params = new URLSearchParams({ tier, subtopic, status })
      const res = await fetch(`/api/last-minute/${selectedChapterId}?${params.toString()}`)
      const data = await res.json()
      let list: PriorityQuestion[] = Array.isArray(data?.questions) ? data.questions : []
      if (list.length === 0) return

      if (order === 'SHUFFLED') {
        list = shuffleArray(list)
      }
      if (count !== 'ALL' && list.length > count) {
        list = list.slice(0, count)
      }

      // Persist session in background for "Continue where you left off"
      let createdId: string | undefined
      try {
        const sRes = await fetch('/api/last-minute/session', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chapterId: selectedChapterId,
            tier,
            subtopic,
            mode,
            label,
            questionIds: list.map(q => q.id),
            currentIndex: 0,
            answersJson: {},
            timeLeftSec: mode === 'TIMED' ? list.length * 60 : null,
          }),
        })
        if (sRes.ok) {
          const sData = await sRes.json()
          createdId = sData?.session?.id
        }
      } catch {
        // Non-blocking
      }

      setSession({
        id: createdId,
        chapterId: selectedChapterId,
        mode,
        label,
        questions: list,
        currentIndex: 0,
        answers: {},
        submitted: false,
        timeLeftSec: list.length * 60,
      })
    } catch (err) {
      console.error(err)
    } finally {
      setLaunching(false)
    }
  }

  function handleSelectOption(optKey: string) {
    setSession(prev => {
      if (!prev || prev.submitted) return prev
      if (prev.mode === 'PRACTICE' && prev.answers[prev.currentIndex]) return prev
      const q = prev.questions[prev.currentIndex]
      if (q) {
        fetch('/api/last-minute/attempt', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            questionId: q.id,
            chapterId: prev.chapterId,
            isCorrect: optKey === q.correctAnswer,
          }),
        }).catch(() => {})
      }
      return { ...prev, answers: { ...prev.answers, [prev.currentIndex]: optKey } }
    })
  }

  function toggleSubtopic(name: string) {
    setExpandedSubtopics(prev => ({ ...prev, [name]: !prev[name] }))
  }

  function expandAllSubtopics() {
    if (!activeChapter) return
    const next: Record<string, boolean> = {}
    for (const s of activeChapter.subtopics) next[s.subtopic] = true
    setExpandedSubtopics(next)
  }

  function collapseAllSubtopics() {
    setExpandedSubtopics({})
  }

  // ===== ACTIVE QUIZ / PRACTICE SESSION =====
  if (session) {
    const totalQ = session.questions.length
    const answeredCount = Object.keys(session.answers).length
    const score = session.questions.reduce(
      (acc, q, idx) => acc + (session.answers[idx] === q.correctAnswer ? 1 : 0),
      0
    )

    if (session.submitted) {
      const pct = totalQ > 0 ? Math.round((score / totalQ) * 100) : 0
      const reviewItems = session.questions.map((q, idx) => {
        const picked = session.answers[idx]
        const status: 'CORRECT' | 'INCORRECT' | 'UNATTEMPTED' = !picked
          ? 'UNATTEMPTED'
          : picked === q.correctAnswer
          ? 'CORRECT'
          : 'INCORRECT'
        return { q, idx, picked, status }
      })
      const correctCount = reviewItems.filter(item => item.status === 'CORRECT').length
      const incorrectCount = reviewItems.filter(item => item.status === 'INCORRECT').length
      const unansweredCount = reviewItems.filter(item => item.status === 'UNATTEMPTED').length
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
        <div className="min-h-screen bg-[#F8FAFC] text-slate-900">
          <header className="sticky top-0 z-20 bg-white/95 backdrop-blur border-b border-slate-200 px-4 py-3">
            <div className="max-w-4xl mx-auto flex items-center justify-between gap-3">
              <button
                onClick={() => {
                  setReviewFilter('ALL')
                  setSession(null)
                }}
                className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-700 hover:text-slate-900 whitespace-nowrap"
              >
                <ArrowLeft className="w-4 h-4" /> Back
              </button>
              <div className="text-sm font-bold text-slate-900 truncate">{session.label}</div>
              <button
                onClick={() => {
                  setReviewFilter('ALL')
                  setSession({
                    ...session,
                    currentIndex: 0,
                    answers: {},
                    submitted: false,
                    timeLeftSec: session.questions.length * 60,
                  })
                }}
                className="inline-flex items-center gap-1.5 text-xs font-bold bg-slate-900 text-white px-3 py-1.5 rounded-lg hover:bg-slate-800 whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Retry
              </button>
            </div>
          </header>

          <main className="max-w-4xl mx-auto px-4 py-6 space-y-6">
            <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs flex flex-wrap items-center justify-between gap-4">
              <div>
                <div className="text-xs font-bold uppercase tracking-wider text-rose-600">
                  {session.mode === 'TIMED' ? 'Timed Exam Complete' : 'Practice Complete'}
                </div>
                <h2 className="text-2xl font-black text-slate-900 mt-1">
                  {score} / {totalQ} Correct ({pct}%)
                </h2>
                <p className="text-sm text-slate-600 mt-0.5">
                  Attempted {answeredCount} of {totalQ} questions
                  <span className="mx-2 text-slate-300">·</span>
                  <span className="text-emerald-700 font-semibold">{correctCount} correct</span>
                  <span className="mx-2 text-slate-300">·</span>
                  <span className="text-rose-700 font-semibold">{incorrectCount} incorrect</span>
                  {unansweredCount > 0 && (
                    <>
                      <span className="mx-2 text-slate-300">·</span>
                      <span className="text-amber-700 font-semibold">{unansweredCount} unanswered</span>
                    </>
                  )}
                </p>
              </div>
              <button
                onClick={() => {
                  setReviewFilter('ALL')
                  setSession(null)
                  refreshOverview()
                }}
                className="px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-sm"
              >
                Back to Modules
              </button>
            </div>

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

            {filteredItems.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm font-semibold text-slate-500">
                No questions match this filter.
              </div>
            ) : (
            <div className="space-y-4">
              {filteredItems.map(({ q, idx, picked }) => {
                const isCorrect = picked === q.correctAnswer
                const badge = getTierBadge(q.priority.tier)
                const opts = [
                  { k: 'A', v: q.optionA },
                  { k: 'B', v: q.optionB },
                  { k: 'C', v: q.optionC },
                  { k: 'D', v: q.optionD },
                  ...(q.optionE ? [{ k: 'E', v: q.optionE }] : []),
                ]
                return (
                  <div
                    key={q.id}
                    className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 shadow-2xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-black text-slate-500">Q{idx + 1}</span>
                        <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full border ${badge.cls}`}>
                          {badge.label}
                        </span>
                        {q.priority.isEvergreen && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                            <ShieldCheck className="w-3 h-3" /> Evergreen
                          </span>
                        )}
                        <span className="text-[11px] font-semibold text-slate-500">
                          {q.priority.subtopic}
                        </span>
                      </div>
                      {isCorrect ? (
                        <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700">
                          <CheckCircle2 className="w-4 h-4" /> Correct
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-xs font-bold text-rose-700">
                          <XCircle className="w-4 h-4" /> {picked ? 'Incorrect' : 'Unanswered'}
                        </span>
                      )}
                    </div>

                    <div className="text-[15px] font-semibold text-slate-900 leading-relaxed">
                      <FormattedQuestion
                        text={q.questionText}
                        layout={q.questionLayout}
                        correctAnswerText={opts.find(o => o.k === q.correctAnswer)?.v || ''}
                        showMatchSummary
                        compact
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {opts.map(opt => {
                        const isAns = opt.k === q.correctAnswer
                        const isPicked = opt.k === picked
                        let cls = 'border-slate-200 bg-slate-50/70 text-slate-700'
                        if (isAns) cls = 'border-emerald-400 bg-emerald-50 text-emerald-950 font-semibold'
                        else if (isPicked) cls = 'border-rose-300 bg-rose-50 text-rose-900'
                        return (
                          <div
                            key={opt.k}
                            className={`flex items-start gap-2 px-3 py-2 rounded-xl border text-sm ${cls}`}
                          >
                            <span className="font-black shrink-0">{opt.k}.</span>
                            <span>{sanitizeQuestionText(opt.v)}</span>
                          </div>
                        )
                      })}
                    </div>

                    {q.priority.reason && (
                      <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200/80 rounded-lg px-3 py-2">
                        <strong className="text-slate-800">Why prioritized:</strong>{' '}
                        {q.priority.reason}
                        {q.priority.matchedPyqYears.length > 0 && (
                          <span className="ml-1 text-slate-500">
                            (PYQ: {q.priority.matchedPyqYears.join(', ')})
                          </span>
                        )}
                      </div>
                    )}

                    {q.explanation && (
                      <div className="pt-2 border-t border-slate-100">
                        <FormattedExplanation text={q.explanation} />
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
            )}
          </main>
        </div>
      )
    }

    const q = session.questions[session.currentIndex]
    const picked = session.answers[session.currentIndex]
    const showInstant = session.mode === 'PRACTICE' && Boolean(picked)
    const badge = getTierBadge(q.priority.tier)
    const parsedLayout = parseQuestionLayout(sanitizeQuestionText(q.questionText))
    const caseStudy = parsedLayout?.type === 'case_study' ? parsedLayout : null
    const opts = [
      { k: 'A', v: q.optionA },
      { k: 'B', v: q.optionB },
      { k: 'C', v: q.optionC },
      { k: 'D', v: q.optionD },
      ...(q.optionE ? [{ k: 'E', v: q.optionE }] : []),
    ]

    async function handleBookmarkAction(
    qId: number,
    level: 'IMPORTANT' | 'MOST_IMPORTANT' | 'REMOVE'
  ) {
    setBookmarkDropdownOpen(null)
    const newLevel = level === 'REMOVE' ? null : level
    setBookmarks(prev => {
      const next = { ...prev }
      if (newLevel) next[qId] = newLevel
      else delete next[qId]
      return next
    })
    try {
      await fetch('/api/bookmarks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          questionId: qId,
          importanceLevel: newLevel,
          action: level === 'REMOVE' ? 'remove' : undefined,
        }),
      })
    } catch (err) {
      console.error('Failed to update bookmark', err)
    }
  }

  function removeQuestionFromSession(targetId: number, allowUndo: boolean) {
    setSession(prev => {
      if (!prev) return prev
      const idx = prev.questions.findIndex(item => item.id === targetId)
      if (idx === -1) return prev
      if (allowUndo) {
        setLastHidden({
          question: prev.questions[idx],
          index: idx,
          answer: prev.answers[idx],
        })
      }
      const nextQs = prev.questions.filter(item => item.id !== targetId)
      const nextAnswers: Record<number, string> = {}
      for (const [k, v] of Object.entries(prev.answers)) {
        const n = Number(k)
        if (n < idx) nextAnswers[n] = v
        else if (n > idx) nextAnswers[n - 1] = v
      }
      if (nextQs.length === 0) {
        return { ...prev, questions: [], answers: {}, submitted: true }
      }
      return {
        ...prev,
        questions: nextQs,
        answers: nextAnswers,
        currentIndex: Math.min(prev.currentIndex, nextQs.length - 1),
      }
    })
  }

  const isBookmarked = Boolean(bookmarks[q.id])
  const bookmarkLevel = bookmarks[q.id]
  const questionActionsBar = (
    <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100">
      {/* Bookmark / Save Dropdown */}
      <div className="relative">
        <button
          type="button"
          onClick={() =>
            setBookmarkDropdownOpen(bookmarkDropdownOpen === q.id ? null : q.id)
          }
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
            isBookmarked
              ? bookmarkLevel === 'MOST_IMPORTANT'
                ? 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100'
                : 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
              : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
          }`}
        >
          <Bookmark
            className={`w-3.5 h-3.5 ${
              isBookmarked
                ? bookmarkLevel === 'MOST_IMPORTANT'
                  ? 'fill-rose-500 text-rose-500'
                  : 'fill-amber-500 text-amber-500'
                : 'text-slate-400'
            }`}
          />
          <span>
            {isBookmarked
              ? bookmarkLevel === 'MOST_IMPORTANT'
                ? 'Highly Probable 🔥'
                : 'Saved'
              : 'Save'}
          </span>
        </button>

        {bookmarkDropdownOpen === q.id && (
          <div className="absolute left-0 top-full mt-1.5 w-48 bg-white rounded-xl shadow-lg border border-slate-200 py-1.5 z-30">
            <button
              type="button"
              onClick={() => handleBookmarkAction(q.id, 'IMPORTANT')}
              className="w-full text-left px-3 py-2 text-xs font-bold text-amber-800 hover:bg-amber-50"
            >
              ⭐ Mark Important
            </button>
            <button
              type="button"
              onClick={() => handleBookmarkAction(q.id, 'MOST_IMPORTANT')}
              className="w-full text-left px-3 py-2 text-xs font-bold text-rose-700 hover:bg-rose-50"
            >
              🔥 Highly Probable
            </button>
            {isBookmarked && (
              <button
                type="button"
                onClick={() => handleBookmarkAction(q.id, 'REMOVE')}
                className="w-full text-left px-3 py-2 text-xs font-semibold text-slate-500 hover:bg-slate-50 border-t border-slate-100 mt-1"
              >
                Remove Bookmark
              </button>
            )}
          </div>
        )}
      </div>

      <ReportQuestionButton key={`rep-${q.id}`} questionId={q.id} />
      <AdminHideQuestionButton
        key={`hide-${q.id}`}
        questionId={q.id}
        onHidden={hiddenId => removeQuestionFromSession(hiddenId, true)}
      />
      <AdminDeleteQuestionButton
        key={`del-${q.id}`}
        questionId={q.id}
        questionSnippet={q.questionText}
        onDeleted={deletedId => removeQuestionFromSession(deletedId, false)}
      />
    </div>
  )

  const explainerPanel = showInstant ? (
      <QuestionExplainerPanel
        questionId={q.id}
        correctAnswer={q.correctAnswer}
        selectedOption={picked || null}
        explanation={q.explanation}
        simpleExplanation={q.simpleExplanation}
        concepts={q.concepts}
        onSelectConcept={slug => setActiveConceptSlug(slug)}
        options={[
          { key: 'A', value: q.optionA, explanation: q.explanationA },
          { key: 'B', value: q.optionB, explanation: q.explanationB },
          { key: 'C', value: q.optionC, explanation: q.explanationC },
          { key: 'D', value: q.optionD, explanation: q.explanationD },
          ...(q.optionE ? [{ key: 'E', value: q.optionE, explanation: q.explanationE }] : []),
        ]}
        onOptionExplanationsGenerated={exps => {
          setSession(prev => {
            if (!prev) return prev
            const nextQs = prev.questions.map(item =>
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
            return { ...prev, questions: nextQs }
          })
        }}
        onEnriched={(newExp, newConcepts) => {
          setSession(prev => {
            if (!prev) return prev
            const nextQs = prev.questions.map(item =>
              item.id === q.id
                ? {
                    ...item,
                    explanation: newExp,
                    ...(newConcepts ? { concepts: newConcepts } : {}),
                  }
                : item
            )
            return { ...prev, questions: nextQs }
          })
        }}
        priorityNote={
          q.priority.reason
            ? {
                tierLabel: badge.label,
                reason: q.priority.reason,
                years: q.priority.matchedPyqYears,
              }
            : null
        }
      />
    ) : (
      <div className="hidden lg:flex bg-slate-100/60 border border-slate-200 border-dashed rounded-2xl p-8 min-h-[280px] items-center justify-center text-center">
        <div>
          <div className="w-12 h-12 bg-white rounded-full flex items-center justify-center mx-auto mb-3 shadow-xs">
            <HelpCircle className="w-6 h-6 text-slate-400" />
          </div>
          <p className="text-sm font-semibold text-slate-500">
            Select an answer to see
            <br />
            detailed explanations
          </p>
        </div>
      </div>
    )

    return (
      <div className="min-h-screen bg-[#F8FAFC] text-slate-900 flex flex-col">
        <header className="sticky top-0 z-20 bg-white/95 backdrop-blur border-b border-slate-200 px-4 py-3">
          <div className="max-w-7xl mx-auto flex items-center justify-between gap-3">
            <button
              onClick={() => { setSession(null); refreshOverview() }}
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-700 hover:text-slate-900 whitespace-nowrap"
            >
              <ArrowLeft className="w-4 h-4" /> Exit
            </button>
            <div className="text-xs sm:text-sm font-bold text-slate-900 truncate">
              {session.label} · Q{session.currentIndex + 1}/{totalQ}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {session.mode === 'TIMED' && (
                <span
                  className={`inline-flex items-center gap-1 text-xs font-black px-2.5 py-1.5 rounded-lg border ${
                    session.timeLeftSec < 60
                      ? 'bg-rose-50 text-rose-700 border-rose-200 animate-pulse'
                      : 'bg-slate-100 text-slate-800 border-slate-200'
                  }`}
                >
                  <Clock className="w-3.5 h-3.5" /> {formatClock(session.timeLeftSec)}
                </span>
              )}
              <button
                onClick={() => setSession(prev => (prev ? { ...prev, submitted: true } : prev))}
                className="text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 rounded-lg whitespace-nowrap"
              >
                Finish ({answeredCount}/{totalQ})
              </button>
            </div>
          </div>
        </header>

        <main className="max-w-7xl w-full mx-auto px-4 lg:px-6 pt-5 pb-24 flex-1 space-y-5">
          {/* Clean Top Single-Row Pagination Bar */}
          <div className="bg-white border border-slate-200 rounded-xl px-3 py-2 shadow-2xs flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
              <button
                disabled={session.currentIndex === 0}
                onClick={() =>
                  setSession(prev =>
                    prev ? { ...prev, currentIndex: Math.max(0, prev.currentIndex - 1) } : prev
                  )
                }
                aria-label="Previous question"
                className="w-8 h-8 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-35 flex items-center justify-center text-slate-600 shrink-0"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>

              {getPaginationItems(session.currentIndex, totalQ).map((entry, i) => {
                if (entry === 'ellipsis') {
                  return (
                    <span
                      key={`e-${i}`}
                      className="px-1.5 text-xs font-bold text-slate-400 select-none shrink-0"
                    >
                      …
                    </span>
                  )
                }
                const item = session.questions[entry]
                const isCur = entry === session.currentIndex
                const ans = session.answers[entry]
                let cls = 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                if (session.mode === 'PRACTICE' && ans) {
                  cls =
                    ans === item.correctAnswer
                      ? 'bg-emerald-500 text-white border-emerald-500'
                      : 'bg-rose-500 text-white border-rose-500'
                } else if (ans) {
                  cls = 'bg-indigo-500 text-white border-indigo-500'
                }
                if (isCur) {
                  cls = ans
                    ? `${cls} ring-2 ring-slate-900 ring-offset-1`
                    : 'bg-slate-900 text-white border-slate-900'
                }
                return (
                  <button
                    key={item.id}
                    onClick={() =>
                      setSession(prev => (prev ? { ...prev, currentIndex: entry } : prev))
                    }
                    className={`min-w-8 h-8 px-2 rounded-lg border text-xs font-bold tabular-nums transition-all shrink-0 ${cls}`}
                  >
                    {entry + 1}
                  </button>
                )
              })}

              <button
                disabled={session.currentIndex >= totalQ - 1}
                onClick={() =>
                  setSession(prev =>
                    prev
                      ? { ...prev, currentIndex: Math.min(totalQ - 1, prev.currentIndex + 1) }
                      : prev
                  )
                }
                aria-label="Next question"
                className="w-8 h-8 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-35 flex items-center justify-center text-slate-600 shrink-0"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            {totalQ > 11 && (
              <form
                onSubmit={e => {
                  e.preventDefault()
                  const num = parseInt(jumpInput, 10)
                  if (!isNaN(num) && num >= 1 && num <= totalQ) {
                    setSession(prev => (prev ? { ...prev, currentIndex: num - 1 } : prev))
                    setJumpInput('')
                  }
                }}
                className="flex items-center gap-1.5 shrink-0"
              >
                <span className="text-[11px] font-bold text-slate-400">Go to</span>
                <input
                  type="number"
                  min={1}
                  max={totalQ}
                  value={jumpInput}
                  onChange={e => setJumpInput(e.target.value)}
                  placeholder={`1–${totalQ}`}
                  className="w-16 h-7 px-2 rounded-lg border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                />
                <button
                  type="submit"
                  className="h-7 px-2.5 rounded-lg bg-slate-800 hover:bg-slate-900 text-white text-[11px] font-bold"
                >
                  Go
                </button>
              </form>
            )}
          </div>

          {caseStudy ? (
            /* ===== CASE STUDY DESKTOP SPLIT VIEW (Left sticky passage | Right question + options + explainer) ===== */
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              <div className="lg:col-span-5 lg:sticky lg:top-20 bg-white border border-slate-200 border-l-4 border-l-indigo-500 rounded-2xl p-5 shadow-xs space-y-3 lg:max-h-[calc(100vh-7rem)] lg:overflow-y-auto">
                <div className="flex items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wider text-indigo-700 bg-indigo-50 border border-indigo-200/80 px-2.5 py-0.5 rounded-full">
                    {caseStudy.title || 'Case Study Passage'}
                  </div>
                  <button
                    onClick={() => setPassageCollapsed(prev => !prev)}
                    className="lg:hidden text-xs font-bold text-indigo-600"
                  >
                    {passageCollapsed ? 'Show Passage' : 'Hide'}
                  </button>
                </div>
                <div
                  className={`${passageCollapsed ? 'hidden lg:block' : 'block'} space-y-3 text-[14.5px] font-normal text-slate-700 leading-[1.72]`}
                >
                  {caseStudy.paragraphs.map((para, idx) => (
                    <p key={idx}>{para}</p>
                  ))}
                </div>
              </div>

              <div className="lg:col-span-7 space-y-5">
                <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 shadow-xs space-y-5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${badge.cls}`}>
                      {badge.label}
                    </span>
                    {q.priority.isEvergreen && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                        <ShieldCheck className="w-3 h-3" /> Evergreen Core
                      </span>
                    )}
                    <span className="text-xs font-semibold text-slate-500">{q.priority.subtopic}</span>
                    {q.priority.matchedPyqYears.length > 0 && (
                      <span className="ml-auto text-[11px] font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded-full">
                        PYQ: {q.priority.matchedPyqYears.join(', ')}
                      </span>
                    )}
                  </div>

                  {caseStudy.question && (
                    <p className="text-base sm:text-lg font-bold text-slate-900 leading-relaxed">
                      {caseStudy.question}
                    </p>
                  )}

                  {questionActionsBar}

                  <div className="space-y-2.5">
                    {opts.map(opt => {
                      const isPicked = picked === opt.k
                      const isAns = q.correctAnswer === opt.k
                      let cls = 'border-slate-200 bg-white hover:border-slate-400 hover:bg-slate-50 text-slate-800'
                      if (showInstant) {
                        if (isAns) cls = 'border-emerald-500 bg-emerald-50 text-emerald-950 font-semibold'
                        else if (isPicked) cls = 'border-rose-400 bg-rose-50 text-rose-900'
                        else cls = 'border-slate-200 bg-slate-50/50 text-slate-500'
                      } else if (isPicked) {
                        cls = 'border-indigo-500 bg-indigo-50 text-indigo-950 font-semibold'
                      }
                      return (
                        <button
                          key={opt.k}
                          onClick={() => handleSelectOption(opt.k)}
                          className={`w-full text-left flex items-start gap-3 px-4 py-3 rounded-xl border-2 transition-all ${cls}`}
                        >
                          <span className="font-black text-sm shrink-0 mt-0.5">{opt.k}.</span>
                          <span className="text-[15px] leading-snug flex-1">
                            {sanitizeQuestionText(opt.v)}
                          </span>
                          {showInstant && isAns && (
                            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                          )}
                          {showInstant && isPicked && !isAns && (
                            <XCircle className="w-5 h-5 text-rose-500 shrink-0" />
                          )}
                        </button>
                      )
                    })}
                  </div>
                </div>

                {session.mode === 'PRACTICE' && showInstant && explainerPanel}
              </div>
            </div>
          ) : (
            /* ===== STANDARD VIEW (Matches Normal Practice Mode with Right-Side Explainer Sidebar) ===== */
            <div className={session.mode === 'PRACTICE' ? 'grid grid-cols-1 lg:grid-cols-12 gap-5 items-start' : 'max-w-3xl mx-auto'}>
              <div className={`${session.mode === 'PRACTICE' ? 'lg:col-span-7' : ''} bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 shadow-xs space-y-5`}>
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${badge.cls}`}>
                    {badge.label}
                  </span>
                  {q.priority.isEvergreen && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                      <ShieldCheck className="w-3 h-3" /> Evergreen Core
                    </span>
                  )}
                  <span className="text-xs font-semibold text-slate-500">{q.priority.subtopic}</span>
                  {q.priority.matchedPyqYears.length > 0 && (
                    <span className="ml-auto text-[11px] font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded-full">
                      PYQ: {q.priority.matchedPyqYears.join(', ')}
                    </span>
                  )}
                </div>

                <div className="text-base sm:text-lg font-semibold text-slate-900 leading-relaxed">
                  <FormattedQuestion
                    text={q.questionText}
                    layout={q.questionLayout}
                    correctAnswerText={showInstant ? opts.find(o => o.k === q.correctAnswer)?.v || '' : ''}
                    showMatchSummary={showInstant}
                  />
                </div>

                {questionActionsBar}

                <div className="space-y-2.5">
                  {opts.map(opt => {
                    const isPicked = picked === opt.k
                    const isAns = q.correctAnswer === opt.k
                    let cls = 'border-slate-200 bg-white hover:border-slate-400 hover:bg-slate-50 text-slate-800'
                    if (showInstant) {
                      if (isAns) cls = 'border-emerald-500 bg-emerald-50 text-emerald-950 font-semibold'
                      else if (isPicked) cls = 'border-rose-400 bg-rose-50 text-rose-900'
                      else cls = 'border-slate-200 bg-slate-50/50 text-slate-500'
                    } else if (isPicked) {
                      cls = 'border-indigo-500 bg-indigo-50 text-indigo-950 font-semibold'
                    }
                    return (
                      <button
                        key={opt.k}
                        onClick={() => handleSelectOption(opt.k)}
                        className={`w-full text-left flex items-start gap-3 px-4 py-3 rounded-xl border-2 transition-all ${cls}`}
                      >
                        <span className="font-black text-sm shrink-0 mt-0.5">{opt.k}.</span>
                        <span className="text-[15px] leading-snug flex-1">
                          {sanitizeQuestionText(opt.v)}
                        </span>
                        {showInstant && isAns && (
                          <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                        )}
                        {showInstant && isPicked && !isAns && (
                          <XCircle className="w-5 h-5 text-rose-500 shrink-0" />
                        )}
                      </button>
                    )
                  })}
                </div>
              </div>

              {session.mode === 'PRACTICE' && (
                <div className="lg:col-span-5">
                  {explainerPanel}
                </div>
              )}
            </div>
          )}

        </main>

        {/* Fixed Bottom Navigation Bar */}
        <footer className="sticky bottom-0 z-20 bg-white/95 backdrop-blur border-t border-slate-200 px-4 py-3 shadow-[0_-2px_10px_rgba(15,23,42,0.04)]">
          <div className="max-w-7xl mx-auto flex items-center justify-between gap-3">
            <button
              disabled={session.currentIndex === 0}
              onClick={() =>
                setSession(prev =>
                  prev ? { ...prev, currentIndex: Math.max(0, prev.currentIndex - 1) } : prev
                )
              }
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-sm font-bold text-slate-700 disabled:opacity-40"
            >
              <ChevronLeft className="w-4 h-4" /> Previous
            </button>

            <span className="text-xs font-semibold text-slate-500 tabular-nums">
              {answeredCount} of {totalQ} answered
            </span>

            {session.currentIndex < totalQ - 1 ? (
              <button
                onClick={() =>
                  setSession(prev =>
                    prev
                      ? { ...prev, currentIndex: Math.min(totalQ - 1, prev.currentIndex + 1) }
                      : prev
                  )
                }
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-sm font-bold text-white"
              >
                Next <ChevronRight className="w-4 h-4" />
              </button>
            ) : (
              <button
                onClick={() => setSession(prev => (prev ? { ...prev, submitted: true } : prev))}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-sm font-bold text-white"
              >
                Submit
              </button>
            )}
          </div>
        </footer>
        {activeConceptSlug && (
          <ConceptDossierModal
            slug={activeConceptSlug}
            onClose={() => setActiveConceptSlug(null)}
          />
        )}
        <HideUndoToast
          questionId={lastHidden?.question.id ?? null}
          onUndo={() => {
            if (!lastHidden) return
            const { question, index, answer } = lastHidden
            setSession(prev => {
              if (!prev) return prev
              if (prev.questions.some(item => item.id === question.id)) return prev
              const nextQs = [...prev.questions]
              nextQs.splice(Math.min(index, nextQs.length), 0, question)
              const nextAnswers: Record<number, string> = {}
              for (const [k, v] of Object.entries(prev.answers)) {
                const n = Number(k)
                nextAnswers[n >= index ? n + 1 : n] = v
              }
              if (answer !== undefined) nextAnswers[index] = answer
              return { ...prev, questions: nextQs, answers: nextAnswers, currentIndex: index }
            })
            setLastHidden(null)
          }}
          onDismiss={() => setLastHidden(null)}
        />
      </div>
    )
  }

  // ===== MAIN LAST MINUTE PRACTICE SHELL (Matches CourseDashboard Layout) =====
  return (
    <div className="flex h-screen overflow-hidden bg-[#F8FAFC] text-slate-900">
      {/* Mobile Sidebar Backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/40 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Left Sidebar */}
      <aside
        className={`fixed lg:static inset-y-0 left-0 z-40 w-72 bg-white border-r border-slate-200 flex flex-col shrink-0 transition-transform duration-200 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        {/* Brand Header */}
        <div className="h-16 px-4 border-b border-slate-200 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-rose-600 to-amber-500 text-white flex items-center justify-center shadow-xs shrink-0">
              <Flame className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-black text-slate-900 truncate leading-tight">
                Last Minute
              </div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-rose-600 truncate">
                Exam Sprint Mode
              </div>
            </div>
          </div>
          <button
            className="lg:hidden text-slate-500"
            onClick={() => setSidebarOpen(false)}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Urgency Countdown Card in Sidebar */}
        <div className="p-3.5 border-b border-slate-200 shrink-0">
          <div className="rounded-xl bg-gradient-to-br from-slate-900 via-rose-950 to-slate-900 text-white p-3.5 shadow-sm">
            <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-rose-300">
              <span>NABARD Grade A</span>
              <span>Feb 1, 2027</span>
            </div>
            <div className="mt-1.5 flex items-baseline gap-2">
              <span className="text-2xl font-black tabular-nums tracking-tight">
                {countdown.days}
              </span>
              <span className="text-xs font-bold text-rose-200">
                days left · {countdown.hours}h {countdown.mins}m
              </span>
            </div>
            <div className="mt-2 h-1.5 w-full rounded-full bg-white/15 overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-amber-400 to-rose-500 rounded-full"
                style={{ width: `${Math.min(100, Math.max(8, ((60 - Math.min(60, countdown.days)) / 60) * 100))}%` }}
              />
            </div>
            <div className="mt-1.5 text-[10px] text-slate-300 font-medium">
              {totalPrioritizedQuestions} priority Qs live across {chapters.length}{' '}
              {chapters.length === 1 ? 'chapter' : 'chapters'}
            </div>
          </div>
        </div>

        {/* Chapter List */}
        <div className="flex-1 overflow-y-auto p-3 space-y-1">
          <div className="px-2 pb-1.5 text-[10px] font-black uppercase tracking-wider text-slate-400">
            Select Chapter
          </div>
          {(allChapters.length > 0 ? allChapters : chapters).map(ch => {
            const summary = chapterMap.get(ch.id)
            const isReady = Boolean(summary)
            const isActive = ch.id === selectedChapterId
            return (
              <button
                key={ch.id}
                disabled={!isReady}
                onClick={() => {
                  if (!isReady) return
                  setSelectedChapterId(ch.id)
                  setExpandedSubtopics({})
                  setSidebarOpen(false)
                }}
                className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl text-left transition-all ${
                  isActive
                    ? 'bg-rose-50 border border-rose-200 text-rose-950 shadow-2xs'
                    : isReady
                      ? 'hover:bg-slate-100 text-slate-800 border border-transparent'
                      : 'opacity-45 cursor-not-allowed text-slate-500 border border-transparent'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="text-base shrink-0">{getChapterIcon(ch.name)}</span>
                  <div className="min-w-0">
                    <div className="text-xs font-bold truncate">{ch.name}</div>
                    <div className="text-[10px] text-slate-500 truncate">
                      {summary
                        ? `${summary.pyqCount ? `${summary.pyqCount} PYQs · ` : ''}${summary.counts.MUST_DO} Must Do${summary.progress?.attempted ? ` · ${summary.progress.attempted}/${summary.total} done` : ` · ${summary.total} Qs`}`
                        : 'Tagging soon'}
                    </div>
                  </div>
                </div>
                {isReady ? (
                  <ChevronRight
                    className={`w-3.5 h-3.5 shrink-0 ${
                      isActive ? 'text-rose-600' : 'text-slate-400'
                    }`}
                  />
                ) : (
                  <span className="text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-slate-100 text-slate-400 shrink-0">
                    Soon
                  </span>
                )}
              </button>
            )
          })}
        </div>

        {/* Clean Switcher Back to Classic Full Syllabus */}
        <div className="p-3 border-t border-slate-200 bg-slate-50/70 shrink-0">
          <Link
            href="/?view=syllabus"
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs font-bold text-slate-700 transition-colors shadow-2xs"
          >
            <BookOpen className="w-3.5 h-3.5 text-slate-500" />
            <span>Open Full Syllabus</span>
          </Link>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col h-screen overflow-hidden min-w-0">
        {/* Clean, Uncluttered Top Navbar */}
        <header className="h-16 border-b border-slate-200 bg-white flex items-center justify-between gap-3 px-4 lg:px-8 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              className="lg:hidden text-slate-500 shrink-0"
              onClick={() => setSidebarOpen(true)}
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm whitespace-nowrap min-w-0">
              <span className="text-slate-400 font-medium hidden sm:inline">Last Minute</span>
              <span className="text-slate-300 hidden sm:inline">/</span>
              <span className="font-bold text-slate-900 flex items-center gap-1.5 truncate">
                {activeChapter && <span>{getChapterIcon(activeChapter.name)}</span>}
                <span className="truncate">
                  {activeChapter ? activeChapter.name : 'Exam Sprint'}
                </span>
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 whitespace-nowrap">
            <span className="inline-flex items-center gap-1.5 text-xs font-black text-rose-700 bg-rose-50 border border-rose-200 px-3 py-1.5 rounded-full">
              <Clock className="w-3.5 h-3.5" />
              <span>{countdown.days}d left</span>
              <span className="hidden sm:inline font-semibold text-rose-500">· Feb 1</span>
            </span>
            <Link
              href="/notes"
              className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 px-3 py-1.5 rounded-lg transition-colors"
              title="Open interconnected Obsidian-style study notes"
            >
              <BookOpen className="w-3.5 h-3.5 text-emerald-600" />
              <span className="hidden sm:inline">Notes</span>
            </Link>
            <Link
              href="/?view=syllabus"
              className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 px-3 py-1.5 rounded-lg transition-colors"
              title="Switch to classic chapter & quiz view"
            >
              <BookOpen className="w-3.5 h-3.5 text-slate-500" />
              <span className="hidden sm:inline">Full Syllabus</span>
            </Link>
          </div>
        </header>

        {/* Scrollable Stage */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-6 lg:px-8 py-6">
          <div className="max-w-5xl mx-auto space-y-6">
            {loadingChapters ? (
              <div className="flex items-center justify-center py-24 text-slate-500 gap-2">
                <Loader2 className="w-5 h-5 animate-spin" /> Loading Last Minute Practice...
              </div>
            ) : !activeChapter ? (
              <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-slate-600">
                No prioritized chapters ready yet.
              </div>
            ) : (
              <>
                {/* Urgency Banner */}
                <div className="rounded-2xl bg-gradient-to-r from-slate-900 via-rose-950 to-slate-900 text-white px-5 py-4 flex flex-wrap items-center justify-between gap-3 shadow-sm">
                  <div className="space-y-0.5">
                    <div className="inline-flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wider text-amber-300">
                      <Zap className="w-3.5 h-3.5" /> Final Countdown · {countdown.days} Days to NABARD Grade A
                    </div>
                    <h1 className="text-lg sm:text-xl font-black tracking-tight">
                      {activeChapter.name} — High-Probability Focus
                    </h1>
                    <p className="text-xs text-slate-300">
                      Start with <strong>Must Do</strong>, then add <strong>High Yield</strong> for complete chapter coverage.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 bg-white/10 border border-white/15 rounded-xl px-3.5 py-2">
                    <div className="text-center">
                      <div className="text-lg font-black tabular-nums leading-none">{countdown.days}</div>
                      <div className="text-[9px] font-bold uppercase text-rose-200 mt-0.5">Days</div>
                    </div>
                    <span className="text-white/40 font-bold">:</span>
                    <div className="text-center">
                      <div className="text-lg font-black tabular-nums leading-none">
                        {String(countdown.hours).padStart(2, '0')}
                      </div>
                      <div className="text-[9px] font-bold uppercase text-rose-200 mt-0.5">Hrs</div>
                    </div>
                    <span className="text-white/40 font-bold">:</span>
                    <div className="text-center">
                      <div className="text-lg font-black tabular-nums leading-none">
                        {String(countdown.mins).padStart(2, '0')}
                      </div>
                      <div className="text-[9px] font-bold uppercase text-rose-200 mt-0.5">Min</div>
                    </div>
                  </div>
                </div>

                {/* Continue Where You Left Off Banner */}
                {resumeSession && (
                  <div className="bg-indigo-50 border border-indigo-200 rounded-2xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 shadow-2xs">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0">
                        <Play className="w-4 h-4 fill-white" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-[10px] font-black uppercase tracking-wider text-indigo-600">
                          Continue Where You Left Off
                        </div>
                        <div className="text-sm font-bold text-slate-900 truncate">
                          {resumeSession.label}{' '}
                          <span className="text-slate-500 font-semibold">
                            · Q{resumeSession.currentIndex + 1} of {resumeSession.totalQuestions} ({resumeSession.answeredCount} answered)
                          </span>
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        disabled={launching}
                        onClick={handleResumeSession}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-bold shadow-xs"
                      >
                        <Play className="w-3.5 h-3.5 fill-white" /> Resume
                      </button>
                      <button
                        onClick={handleDiscardResume}
                        className="px-3 py-2 rounded-xl border border-indigo-200 bg-white hover:bg-indigo-100/60 text-xs font-bold text-indigo-700"
                      >
                        Discard
                      </button>
                    </div>
                  </div>
                )}

                {/* Quick Launch Priority Quiz Builder (Matches Screenshot #2) */}
                <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <div className="w-10 h-10 rounded-xl bg-rose-50 border border-rose-200 flex items-center justify-center shrink-0">
                        <Sparkles className="w-5 h-5 text-rose-600" />
                      </div>
                      <div>
                        <h2 className="text-base font-black text-slate-900">
                          Priority Quiz Builder{' '}
                          <span className="text-sm font-semibold text-indigo-600">
                            ({activeChapter.name})
                          </span>
                        </h2>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Pick your priority bucket, question count, and order to launch instantly.
                        </p>
                      </div>
                    </div>

                    {/* Colored Tier Pills */}
                    <div className="flex flex-wrap items-center gap-2">
                      {(
                        [
                          {
                            key: 'MUST_DO' as TierKey,
                            label: `Must Do (${activeChapter.counts.MUST_DO})`,
                            dot: 'bg-rose-500',
                            idle: 'bg-rose-50 text-rose-700 border-rose-200',
                            active: 'bg-rose-600 text-white border-rose-600 shadow-xs',
                          },
                          {
                            key: 'HIGH_YIELD' as TierKey,
                            label: `High Yield (${activeChapter.counts.HIGH_YIELD})`,
                            dot: 'bg-amber-500',
                            idle: 'bg-amber-50 text-amber-800 border-amber-200',
                            active: 'bg-amber-500 text-white border-amber-500 shadow-xs',
                          },
                          {
                            key: 'CORE' as TierKey,
                            label: `Both (${activeChapter.counts.MUST_DO + activeChapter.counts.HIGH_YIELD})`,
                            dot: 'bg-emerald-500',
                            idle: 'bg-emerald-50 text-emerald-700 border-emerald-200',
                            active: 'bg-emerald-600 text-white border-emerald-600 shadow-xs',
                          },
                          {
                            key: 'OPTIONAL' as TierKey,
                            label: `Optional (${activeChapter.counts.OPTIONAL})`,
                            dot: 'bg-slate-400',
                            idle: 'bg-slate-100 text-slate-700 border-slate-200',
                            active: 'bg-slate-800 text-white border-slate-800 shadow-xs',
                          },
                        ] as const
                      ).map(pill => {
                        const isActive = builderTier === pill.key
                        return (
                          <button
                            key={pill.key}
                            onClick={() => setBuilderTier(pill.key)}
                            className={`inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-full border transition-all whitespace-nowrap ${
                              isActive ? pill.active : pill.idle
                            }`}
                          >
                            <span
                              className={`w-2 h-2 rounded-full ${
                                isActive ? 'bg-white' : pill.dot
                              }`}
                            />
                            <span>{pill.label}</span>
                          </button>
                        )
                      })}
                    </div>
                  </div>

                  {/* Launcher Controls Row */}
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <div className="flex items-center gap-2 font-semibold text-slate-700">
                        <Target className="w-4 h-4 text-rose-500 shrink-0" />
                        <span>
                          Ready to launch:{' '}
                          <strong className="text-indigo-700">
                            {getTierLabel(builderTier)} Questions in {activeChapter.name}
                          </strong>{' '}
                          <span className="text-slate-500 font-normal">
                            ({builderAvailableCount} available)
                          </span>
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                      <div className="flex flex-wrap items-center gap-4">
                        {/* Count Selector */}
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-bold text-slate-500 mr-0.5">Count:</span>
                          {([15, 25, 50, 'ALL'] as CountChoice[]).map(val => {
                            const active = countChoice === val
                            return (
                              <button
                                key={String(val)}
                                onClick={() => setCountChoice(val)}
                                className={`px-2.5 py-1.5 rounded-lg text-xs font-bold border transition-all ${
                                  active
                                    ? 'bg-slate-900 text-white border-slate-900'
                                    : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400'
                                }`}
                              >
                                {val === 'ALL' ? 'All' : `${val} Qs`}
                              </button>
                            )
                          })}
                        </div>

                        {/* Order Selector */}
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-bold text-slate-500 mr-0.5">Order:</span>
                          {(
                            [
                              { k: 'SHUFFLED' as OrderChoice, label: 'Shuffled' },
                              { k: 'TOPIC' as OrderChoice, label: 'Topic Order' },
                            ] as const
                          ).map(opt => {
                            const active = orderChoice === opt.k
                            return (
                              <button
                                key={opt.k}
                                onClick={() => setOrderChoice(opt.k)}
                                className={`px-2.5 py-1.5 rounded-lg text-xs font-bold border transition-all ${
                                  active
                                    ? 'bg-slate-900 text-white border-slate-900'
                                    : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400'
                                }`}
                              >
                                {opt.label}
                              </button>
                            )
                          })}
                        </div>

                        {/* Progress Status Filter */}
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-bold text-slate-500 mr-0.5">Filter:</span>
                          {(
                            [
                              { k: 'ALL' as StatusChoice, label: 'All' },
                              { k: 'UNATTEMPTED' as StatusChoice, label: 'Unattempted' },
                              { k: 'INCORRECT' as StatusChoice, label: 'Incorrect' },
                            ] as const
                          ).map(opt => {
                            const active = statusChoice === opt.k
                            return (
                              <button
                                key={opt.k}
                                onClick={() => setStatusChoice(opt.k)}
                                className={`px-2.5 py-1.5 rounded-lg text-xs font-bold border transition-all ${
                                  active
                                    ? 'bg-indigo-600 text-white border-indigo-600'
                                    : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400'
                                }`}
                              >
                                {opt.label}
                              </button>
                            )
                          })}
                        </div>
                      </div>

                      {/* Launch Buttons */}
                      <div className="flex items-center gap-2">
                        <button
                          disabled={launching || builderAvailableCount === 0}
                          onClick={() =>
                            launchQuiz({
                              tier: builderTier,
                              mode: 'PRACTICE',
                              count: countChoice,
                              order: orderChoice,
                              status: statusChoice,
                              label: `${activeChapter.name} · ${getTierLabel(builderTier)}`,
                            })
                          }
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs sm:text-sm font-bold shadow-xs transition-colors"
                        >
                          <Play className="w-3.5 h-3.5 fill-white" /> Practice Mode
                        </button>
                        <button
                          disabled={launching || builderAvailableCount === 0}
                          onClick={() =>
                            launchQuiz({
                              tier: builderTier,
                              mode: 'TIMED',
                              count: countChoice,
                              order: orderChoice,
                              status: statusChoice,
                              label: `${activeChapter.name} · ${getTierLabel(builderTier)}`,
                            })
                          }
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white hover:bg-indigo-50 disabled:opacity-50 border border-indigo-300 text-indigo-700 text-xs sm:text-sm font-bold transition-colors"
                        >
                          <Zap className="w-3.5 h-3.5" /> Timed Exam
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Subtopic Modules Accordion List (Matches Screenshot #3) */}
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-base font-black text-slate-900 flex items-center gap-2">
                        <Layers className="w-4 h-4 text-indigo-600" />
                        <span>Subtopic Modules & Priority Quizzes</span>
                      </h2>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Click any subtopic to practice its Must Do, High Yield, or Optional questions.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={expandAllSubtopics}
                        className="text-xs font-bold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 px-3 py-1.5 rounded-lg"
                      >
                        Expand All
                      </button>
                      <button
                        onClick={collapseAllSubtopics}
                        className="text-xs font-bold text-slate-600 bg-white hover:bg-slate-100 border border-slate-200 px-3 py-1.5 rounded-lg"
                      >
                        Collapse All
                      </button>
                    </div>
                  </div>

                  <div className="space-y-2.5">
                    {activeChapter.subtopics.map((sub, idx) => {
                      const isOpen = Boolean(expandedSubtopics[sub.subtopic])
                      return (
                        <div
                          key={sub.subtopic}
                          className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-2xs transition-shadow hover:shadow-xs"
                        >
                          <button
                            onClick={() => toggleSubtopic(sub.subtopic)}
                            className="w-full px-5 py-4 flex items-center justify-between gap-4 text-left"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <span className="w-7 h-7 rounded-lg bg-indigo-50 text-indigo-700 border border-indigo-100 flex items-center justify-center text-xs font-black shrink-0">
                                {idx + 1}
                              </span>
                              <div className="min-w-0">
                                <div className="text-sm sm:text-[15px] font-bold text-slate-900 truncate">
                                  {sub.subtopic}
                                </div>
                                <div className="text-[11px] text-slate-500 mt-0.5">
                                  {sub.MUST_DO + sub.HIGH_YIELD} holistic core Qs
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              <div className="hidden sm:flex items-center gap-1.5">
                                <span
                                  title="Must Do"
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 text-[11px] font-bold"
                                >
                                  <span className="w-2 h-2 rounded-full bg-rose-500" />
                                  {sub.MUST_DO}
                                </span>
                                <span
                                  title="High Yield"
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[11px] font-bold"
                                >
                                  <span className="w-2 h-2 rounded-full bg-amber-500" />
                                  {sub.HIGH_YIELD}
                                </span>
                                <span
                                  title="Optional"
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200 text-[11px] font-bold"
                                >
                                  <span className="w-2 h-2 rounded-full bg-slate-400" />
                                  {sub.OPTIONAL}
                                </span>
                              </div>
                              <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 text-xs font-bold whitespace-nowrap">
                                {sub.total} Qs
                              </span>
                              <ChevronDown
                                className={`w-4 h-4 text-slate-400 transition-transform ${
                                  isOpen ? 'rotate-180' : ''
                                }`}
                              />
                            </div>
                          </button>

                          {isOpen && (
                            <div className="px-5 pb-4 pt-1 border-t border-slate-100 bg-slate-50/50 space-y-2">
                              {(
                                [
                                  {
                                    key: 'MUST_DO' as TierKey,
                                    name: 'Must Do',
                                    desc: 'Highest-probability PYQ facts & Evergreen basics',
                                    count: sub.MUST_DO,
                                    dot: 'bg-rose-500',
                                    border: 'border-rose-200',
                                  },
                                  {
                                    key: 'HIGH_YIELD' as TierKey,
                                    name: 'High Yield',
                                    desc: 'Proximity matches & important variations',
                                    count: sub.HIGH_YIELD,
                                    dot: 'bg-amber-500',
                                    border: 'border-amber-200',
                                  },
                                  {
                                    key: 'OPTIONAL' as TierKey,
                                    name: 'Optional',
                                    desc: 'Extra practice if time allows',
                                    count: sub.OPTIONAL,
                                    dot: 'bg-slate-400',
                                    border: 'border-slate-200',
                                  },
                                ] as const
                              ).map(row => (
                                <div
                                  key={row.key}
                                  className={`bg-white border ${row.border} rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3`}
                                >
                                  <div className="flex items-center gap-2.5 min-w-0">
                                    <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${row.dot}`} />
                                    <div>
                                      <div className="text-sm font-bold text-slate-900">
                                        {row.name}{' '}
                                        <span className="text-slate-400 font-semibold">
                                          ({row.count} Qs)
                                        </span>
                                      </div>
                                      <div className="text-[11px] text-slate-500">{row.desc}</div>
                                    </div>
                                  </div>

                                  <div className="flex items-center gap-2 shrink-0">
                                    <button
                                      disabled={row.count === 0 || launching}
                                      onClick={() =>
                                        launchQuiz({
                                          tier: row.key,
                                          subtopic: sub.subtopic,
                                          mode: 'PRACTICE',
                                          count: 'ALL',
                                          order: orderChoice,
                                          label: `${sub.subtopic} · ${row.name}`,
                                        })
                                      }
                                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40 text-xs font-bold text-slate-800"
                                    >
                                      <BookOpen className="w-3.5 h-3.5" /> Practice
                                    </button>
                                    <button
                                      disabled={row.count === 0 || launching}
                                      onClick={() =>
                                        launchQuiz({
                                          tier: row.key,
                                          subtopic: sub.subtopic,
                                          mode: 'TIMED',
                                          count: 'ALL',
                                          order: orderChoice,
                                          label: `${sub.subtopic} · ${row.name}`,
                                        })
                                      }
                                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-xs font-bold text-white"
                                    >
                                      <Zap className="w-3.5 h-3.5" /> Timed Exam
                                    </button>
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                </div>

                {/* STRICTLY ADMIN-ONLY Content Gap Note */}
                {isAdmin && activeChapter.gaps && activeChapter.gaps.length > 0 && (
                  <div className="bg-amber-50/70 border border-amber-200 rounded-2xl p-4">
                    <button
                      onClick={() => setShowGaps(prev => !prev)}
                      className="w-full flex items-center justify-between gap-2 text-left"
                    >
                      <div className="flex items-center gap-2 text-sm font-bold text-amber-900">
                        <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                        <span>
                          Admin Only — Coverage Gaps: {activeChapter.gaps.length} PYQ subtopic
                          {activeChapter.gaps.length === 1 ? '' : 's'} thin or missing
                        </span>
                      </div>
                      <span className="text-xs font-bold text-amber-700">
                        {showGaps ? 'Hide' : 'View'}
                      </span>
                    </button>
                    {showGaps && (
                      <div className="mt-3 overflow-x-auto">
                        <table className="w-full text-left text-xs border-collapse bg-white rounded-xl overflow-hidden border border-amber-200">
                          <thead className="bg-amber-100/70 text-amber-950">
                            <tr>
                              <th className="px-3 py-2 font-bold">Subtopic</th>
                              <th className="px-3 py-2 font-bold">PYQ Hits</th>
                              <th className="px-3 py-2 font-bold">Years</th>
                              <th className="px-3 py-2 font-bold">Ardshala Qs</th>
                              <th className="px-3 py-2 font-bold">Status</th>
                            </tr>
                          </thead>
                          <tbody>
                            {activeChapter.gaps.map((g, i) => (
                              <tr key={i} className="border-t border-amber-100">
                                <td className="px-3 py-2 font-semibold text-stone-800">
                                  {g.subtopic}
                                </td>
                                <td className="px-3 py-2">{g.pyqHits}</td>
                                <td className="px-3 py-2">{g.pyqYears?.join(', ')}</td>
                                <td className="px-3 py-2">{g.ardshalaTotal}</td>
                                <td className="px-3 py-2 font-bold text-rose-700">{g.status}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
