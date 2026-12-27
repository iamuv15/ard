'use client'

import React, { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Flame,
  Layers,
  Loader2,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Target,
  Timer,
  XCircle,
} from 'lucide-react'
import { FormattedQuestion } from '@/components/FormattedQuestion'
import { FormattedExplanation } from '@/components/FormattedExplanation'
import { sanitizeQuestionText } from '@/lib/sanitizeQuestion'

type TierKey = 'MUST_DO' | 'HIGH_YIELD' | 'CORE' | 'OPTIONAL'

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
  total: number
  counts: {
    MUST_DO: number
    HIGH_YIELD: number
    OPTIONAL: number
  }
  evergreenCount: number
  subtopics: SubtopicStat[]
  gaps: GapRow[]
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
  correctAnswer: string
  explanation?: string | null
  simpleExplanation?: string | null
  topic?: string | null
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

const SET_SIZE = 25

function getTierBadge(tier: 'MUST_DO' | 'HIGH_YIELD' | 'OPTIONAL') {
  if (tier === 'MUST_DO') {
    return {
      label: 'Must Do',
      cls: 'bg-rose-50 text-rose-700 border-rose-200',
    }
  }
  if (tier === 'HIGH_YIELD') {
    return {
      label: 'High Yield',
      cls: 'bg-amber-50 text-amber-800 border-amber-200',
    }
  }
  return {
    label: 'Optional',
    cls: 'bg-slate-100 text-slate-700 border-slate-200',
  }
}

function formatClock(sec: number) {
  const s = Math.max(0, sec)
  const m = Math.floor(s / 60)
  const rem = s % 60
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`
}

export default function LastMinuteClient() {
  const [chapters, setChapters] = useState<ChapterSummary[]>([])
  const [loadingChapters, setLoadingChapters] = useState(true)
  const [selectedChapterId, setSelectedChapterId] = useState<number | null>(null)
  const [selectedTier, setSelectedTier] = useState<TierKey>('MUST_DO')
  const [selectedSubtopic, setSelectedSubtopic] = useState<string>('ALL')
  const [showGaps, setShowGaps] = useState(false)

  // Loaded question pool for active chapter/tier/subtopic
  const [pool, setPool] = useState<PriorityQuestion[]>([])
  const [loadingPool, setLoadingPool] = useState(false)

  // Active session state (null = browsing sets)
  const [session, setSession] = useState<{
    mode: 'PRACTICE' | 'TIMED'
    label: string
    questions: PriorityQuestion[]
    currentIndex: number
    answers: Record<number, string>
    submitted: boolean
    timeLeftSec: number
  } | null>(null)

  useEffect(() => {
    let active = true
    setLoadingChapters(true)
    fetch('/api/last-minute')
      .then(r => r.json())
      .then(data => {
        if (!active) return
        const list: ChapterSummary[] = Array.isArray(data?.chapters) ? data.chapters : []
        setChapters(list)
        if (list.length > 0) setSelectedChapterId(list[0].id)
      })
      .catch(err => console.error(err))
      .finally(() => {
        if (active) setLoadingChapters(false)
      })
    return () => {
      active = false
    }
  }, [])

  const activeChapter = useMemo(
    () => chapters.find(c => c.id === selectedChapterId) || null,
    [chapters, selectedChapterId]
  )

  useEffect(() => {
    if (!selectedChapterId) return
    let active = true
    setLoadingPool(true)
    const params = new URLSearchParams({
      tier: selectedTier,
      subtopic: selectedSubtopic,
    })
    fetch(`/api/last-minute/${selectedChapterId}?${params.toString()}`)
      .then(r => r.json())
      .then(data => {
        if (!active) return
        setPool(Array.isArray(data?.questions) ? data.questions : [])
      })
      .catch(err => console.error(err))
      .finally(() => {
        if (active) setLoadingPool(false)
      })
    return () => {
      active = false
    }
  }, [selectedChapterId, selectedTier, selectedSubtopic])

  // Countdown timer for TIMED mode
  useEffect(() => {
    if (!session || session.mode !== 'TIMED' || session.submitted) return
    const timer = setInterval(() => {
      setSession(prev => {
        if (!prev || prev.mode !== 'TIMED' || prev.submitted) return prev
        if (prev.timeLeftSec <= 1) {
          return { ...prev, timeLeftSec: 0, submitted: true }
        }
        return { ...prev, timeLeftSec: prev.timeLeftSec - 1 }
      })
    }, 1000)
    return () => clearInterval(timer)
  }, [session?.mode, session?.submitted])

  const sets = useMemo(() => {
    const out: Array<{ index: number; start: number; end: number; questions: PriorityQuestion[] }> = []
    for (let i = 0; i < pool.length; i += SET_SIZE) {
      const slice = pool.slice(i, i + SET_SIZE)
      out.push({
        index: out.length + 1,
        start: i + 1,
        end: i + slice.length,
        questions: slice,
      })
    }
    return out
  }, [pool])

  function startSession(
    questions: PriorityQuestion[],
    mode: 'PRACTICE' | 'TIMED',
    label: string
  ) {
    if (questions.length === 0) return
    setSession({
      mode,
      label,
      questions,
      currentIndex: 0,
      answers: {},
      submitted: false,
      timeLeftSec: questions.length * 60, // 1 min per question
    })
  }

  function handleSelectOption(optKey: string) {
    setSession(prev => {
      if (!prev || prev.submitted) return prev
      // In PRACTICE mode lock the choice after picking to give instant feedback
      if (prev.mode === 'PRACTICE' && prev.answers[prev.currentIndex]) return prev
      return {
        ...prev,
        answers: { ...prev.answers, [prev.currentIndex]: optKey },
      }
    })
  }

  // ===== ACTIVE QUIZ / PRACTICE SESSION VIEW =====
  if (session) {
    const totalQ = session.questions.length
    const answeredCount = Object.keys(session.answers).length
    const score = session.questions.reduce(
      (acc, q, idx) => acc + (session.answers[idx] === q.correctAnswer ? 1 : 0),
      0
    )

    if (session.submitted) {
      const pct = totalQ > 0 ? Math.round((score / totalQ) * 100) : 0
      return (
        <div className="min-h-screen bg-[#FBF9F5] text-stone-900">
          <header className="sticky top-0 z-20 bg-white/95 backdrop-blur border-b border-stone-200 px-4 py-3">
            <div className="max-w-4xl mx-auto flex items-center justify-between gap-3">
              <button
                onClick={() => setSession(null)}
                className="inline-flex items-center gap-1.5 text-sm font-semibold text-stone-700 hover:text-stone-900"
              >
                <ArrowLeft className="w-4 h-4" /> Back to Sets
              </button>
              <div className="text-sm font-bold text-stone-900 truncate">{session.label}</div>
              <button
                onClick={() => startSession(session.questions, session.mode, session.label)}
                className="inline-flex items-center gap-1.5 text-xs font-bold bg-stone-900 text-white px-3 py-1.5 rounded-lg hover:bg-stone-800"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Retry
              </button>
            </div>
          </header>

          <main className="max-w-4xl mx-auto px-4 py-6 space-y-6">
            <div className="bg-white border border-stone-200 rounded-2xl p-6 shadow-xs flex flex-wrap items-center justify-between gap-4">
              <div>
                <div className="text-xs font-bold uppercase tracking-wider text-stone-500">
                  {session.mode === 'TIMED' ? 'Timed Quiz Complete' : 'Practice Complete'}
                </div>
                <h2 className="text-2xl font-black text-stone-900 mt-1">
                  {score} / {totalQ} Correct ({pct}%)
                </h2>
                <p className="text-sm text-stone-600 mt-0.5">
                  Attempted {answeredCount} of {totalQ} questions
                </p>
              </div>
              <button
                onClick={() => setSession(null)}
                className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white font-bold text-sm"
              >
                Choose Another Set
              </button>
            </div>

            <div className="space-y-4">
              {session.questions.map((q, idx) => {
                const picked = session.answers[idx]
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
                    className="bg-white border border-stone-200 rounded-2xl p-5 space-y-4 shadow-2xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-black text-stone-500">Q{idx + 1}</span>
                        <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full border ${badge.cls}`}>
                          {badge.label}
                        </span>
                        {q.priority.isEvergreen && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                            <ShieldCheck className="w-3 h-3" /> Evergreen Core
                          </span>
                        )}
                        <span className="text-[11px] font-semibold text-stone-500">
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

                    <div className="text-[15px] font-semibold text-stone-900 leading-relaxed">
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
                        let cls = 'border-stone-200 bg-stone-50/70 text-stone-700'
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
                      <div className="text-xs text-stone-600 bg-stone-50 border border-stone-200/80 rounded-lg px-3 py-2">
                        <strong className="text-stone-800">Why prioritized:</strong>{' '}
                        {q.priority.reason}
                        {q.priority.matchedPyqYears.length > 0 && (
                          <span className="ml-1 text-stone-500">
                            (PYQ: {q.priority.matchedPyqYears.join(', ')})
                          </span>
                        )}
                      </div>
                    )}

                    {q.explanation && (
                      <div className="pt-2 border-t border-stone-100">
                        <FormattedExplanation text={q.explanation} />
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </main>
        </div>
      )
    }

    const q = session.questions[session.currentIndex]
    const picked = session.answers[session.currentIndex]
    const showInstant = session.mode === 'PRACTICE' && Boolean(picked)
    const badge = getTierBadge(q.priority.tier)
    const opts = [
      { k: 'A', v: q.optionA },
      { k: 'B', v: q.optionB },
      { k: 'C', v: q.optionC },
      { k: 'D', v: q.optionD },
      ...(q.optionE ? [{ k: 'E', v: q.optionE }] : []),
    ]

    return (
      <div className="min-h-screen bg-[#FBF9F5] text-stone-900 flex flex-col">
        <header className="sticky top-0 z-20 bg-white/95 backdrop-blur border-b border-stone-200 px-4 py-3">
          <div className="max-w-5xl mx-auto flex items-center justify-between gap-3">
            <button
              onClick={() => setSession(null)}
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-stone-700 hover:text-stone-900"
            >
              <ArrowLeft className="w-4 h-4" /> Exit
            </button>
            <div className="text-xs sm:text-sm font-bold text-stone-900 truncate">
              {session.label} · Q{session.currentIndex + 1}/{totalQ}
            </div>
            <div className="flex items-center gap-2">
              {session.mode === 'TIMED' && (
                <span
                  className={`inline-flex items-center gap-1 text-xs font-black px-2.5 py-1.5 rounded-lg border ${
                    session.timeLeftSec < 60
                      ? 'bg-rose-50 text-rose-700 border-rose-200'
                      : 'bg-stone-100 text-stone-800 border-stone-200'
                  }`}
                >
                  <Clock className="w-3.5 h-3.5" /> {formatClock(session.timeLeftSec)}
                </span>
              )}
              <button
                onClick={() => setSession(prev => (prev ? { ...prev, submitted: true } : prev))}
                className="text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 rounded-lg"
              >
                Finish ({answeredCount}/{totalQ})
              </button>
            </div>
          </div>
        </header>

        <main className="max-w-3xl w-full mx-auto px-4 py-6 flex-1 space-y-5">
          <div className="bg-white border border-stone-200 rounded-2xl p-5 sm:p-6 shadow-xs space-y-5">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${badge.cls}`}>
                {badge.label}
              </span>
              {q.priority.isEvergreen && (
                <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                  <ShieldCheck className="w-3 h-3" /> Evergreen Core
                </span>
              )}
              <span className="text-xs font-semibold text-stone-500">{q.priority.subtopic}</span>
              {q.priority.matchedPyqYears.length > 0 && (
                <span className="ml-auto text-[11px] font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded-full">
                  PYQ: {q.priority.matchedPyqYears.join(', ')}
                </span>
              )}
            </div>

            <div className="text-base sm:text-lg font-semibold text-stone-900 leading-relaxed">
              <FormattedQuestion
                text={q.questionText}
                layout={q.questionLayout}
                correctAnswerText={showInstant ? opts.find(o => o.k === q.correctAnswer)?.v || '' : ''}
                showMatchSummary={showInstant}
              />
            </div>

            <div className="space-y-2.5">
              {opts.map(opt => {
                const isPicked = picked === opt.k
                const isAns = q.correctAnswer === opt.k
                let cls = 'border-stone-200 bg-white hover:border-stone-400 hover:bg-stone-50 text-stone-800'
                if (showInstant) {
                  if (isAns) cls = 'border-emerald-500 bg-emerald-50 text-emerald-950 font-semibold'
                  else if (isPicked) cls = 'border-rose-400 bg-rose-50 text-rose-900'
                  else cls = 'border-stone-200 bg-stone-50/50 text-stone-500'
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

            {showInstant && (
              <div className="space-y-3 pt-4 border-t border-stone-200">
                {q.priority.reason && (
                  <div className="text-xs text-stone-700 bg-amber-50/70 border border-amber-200 rounded-xl px-3.5 py-2.5">
                    <strong>Why it’s in {badge.label}:</strong> {q.priority.reason}
                  </div>
                )}
                {q.explanation && <FormattedExplanation text={q.explanation} />}
              </div>
            )}
          </div>

          {/* Navigation Footer */}
          <div className="flex items-center justify-between gap-3">
            <button
              disabled={session.currentIndex === 0}
              onClick={() =>
                setSession(prev =>
                  prev ? { ...prev, currentIndex: Math.max(0, prev.currentIndex - 1) } : prev
                )
              }
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-stone-300 bg-white text-sm font-bold text-stone-700 disabled:opacity-40"
            >
              <ChevronLeft className="w-4 h-4" /> Previous
            </button>

            <div className="flex flex-wrap justify-center gap-1 max-w-md">
              {session.questions.map((item, idx) => {
                const isCur = idx === session.currentIndex
                const ans = session.answers[idx]
                let dotCls = 'bg-stone-200 text-stone-600'
                if (session.mode === 'PRACTICE' && ans) {
                  dotCls =
                    ans === item.correctAnswer
                      ? 'bg-emerald-500 text-white'
                      : 'bg-rose-500 text-white'
                } else if (ans) {
                  dotCls = 'bg-indigo-500 text-white'
                }
                if (isCur) dotCls += ' ring-2 ring-stone-900 ring-offset-1'
                return (
                  <button
                    key={item.id}
                    onClick={() => setSession(prev => (prev ? { ...prev, currentIndex: idx } : prev))}
                    className={`w-6 h-6 rounded-md text-[10px] font-bold ${dotCls}`}
                  >
                    {idx + 1}
                  </button>
                )
              })}
            </div>

            {session.currentIndex < totalQ - 1 ? (
              <button
                onClick={() =>
                  setSession(prev =>
                    prev
                      ? { ...prev, currentIndex: Math.min(totalQ - 1, prev.currentIndex + 1) }
                      : prev
                  )
                }
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-stone-900 hover:bg-stone-800 text-sm font-bold text-white"
              >
                Next <ChevronRight className="w-4 h-4" />
              </button>
            ) : (
              <button
                onClick={() => setSession(prev => (prev ? { ...prev, submitted: true } : prev))}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-sm font-bold text-white"
              >
                Submit
              </button>
            )}
          </div>
        </main>
      </div>
    )
  }

  // ===== BROWSER / PICKER VIEW =====
  return (
    <div className="min-h-screen bg-[#FBF9F5] text-stone-900">
      <header className="sticky top-0 z-20 bg-white/95 backdrop-blur border-b border-stone-200 px-4 py-3">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-stone-600 hover:text-stone-900"
            >
              <ArrowLeft className="w-4 h-4" /> Dashboard
            </Link>
            <div className="h-5 w-px bg-stone-200" />
            <div className="flex items-center gap-2">
              <Flame className="w-5 h-5 text-amber-500" />
              <h1 className="text-base sm:text-lg font-black tracking-tight">
                Last Minute Practice
              </h1>
            </div>
          </div>
          <span className="hidden sm:inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-full">
            <Sparkles className="w-3.5 h-3.5" /> 5-Yr NABARD PYQ + Evergreen Basics
          </span>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 py-6 space-y-6">
        <div className="bg-white border border-stone-200 rounded-2xl p-5 shadow-2xs">
          <p className="text-sm text-stone-700 leading-relaxed">
            Your regular chapters and quizzes stay completely unchanged. Use{' '}
            <strong>Last Minute Practice</strong> to revise highest-probability questions first:{' '}
            <strong>Must Do + High Yield</strong> together give holistic chapter coverage, while{' '}
            <strong>Optional</strong> holds everything else if time allows.
          </p>
        </div>

        {loadingChapters ? (
          <div className="flex items-center justify-center py-20 text-stone-500 gap-2">
            <Loader2 className="w-5 h-5 animate-spin" /> Loading priority chapters...
          </div>
        ) : chapters.length === 0 ? (
          <div className="bg-white border border-stone-200 rounded-2xl p-10 text-center text-stone-600">
            No chapters have been prioritized yet.
          </div>
        ) : (
          <>
            {/* Chapter Pills */}
            <div className="flex flex-wrap gap-2">
              {chapters.map(ch => {
                const active = ch.id === selectedChapterId
                return (
                  <button
                    key={ch.id}
                    onClick={() => {
                      setSelectedChapterId(ch.id)
                      setSelectedSubtopic('ALL')
                    }}
                    className={`px-4 py-2 rounded-xl text-sm font-bold border transition-all ${
                      active
                        ? 'bg-stone-900 text-white border-stone-900 shadow-xs'
                        : 'bg-white text-stone-700 border-stone-200 hover:border-stone-400'
                    }`}
                  >
                    {ch.name}{' '}
                    <span className={active ? 'text-stone-300' : 'text-stone-400'}>
                      ({ch.total})
                    </span>
                  </button>
                )
              })}
            </div>

            {activeChapter && (
              <>
                {/* Tier Cards */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  {[
                    {
                      key: 'MUST_DO' as TierKey,
                      title: 'Must Do',
                      subtitle: 'Most important • Unique core + evergreen',
                      count: activeChapter.counts.MUST_DO,
                      accent: 'border-rose-300 bg-rose-50/70 text-rose-900',
                      activeRing: 'ring-2 ring-rose-500',
                    },
                    {
                      key: 'HIGH_YIELD' as TierKey,
                      title: 'High Yield',
                      subtitle: 'Proximity matches & key variations',
                      count: activeChapter.counts.HIGH_YIELD,
                      accent: 'border-amber-300 bg-amber-50/70 text-amber-900',
                      activeRing: 'ring-2 ring-amber-500',
                    },
                    {
                      key: 'CORE' as TierKey,
                      title: 'Must Do + High Yield',
                      subtitle: 'Holistic chapter coverage',
                      count: activeChapter.counts.MUST_DO + activeChapter.counts.HIGH_YIELD,
                      accent: 'border-emerald-300 bg-emerald-50/70 text-emerald-900',
                      activeRing: 'ring-2 ring-emerald-500',
                    },
                    {
                      key: 'OPTIONAL' as TierKey,
                      title: 'Optional',
                      subtitle: 'Worth doing if time allows',
                      count: activeChapter.counts.OPTIONAL,
                      accent: 'border-stone-200 bg-white text-stone-800',
                      activeRing: 'ring-2 ring-stone-700',
                    },
                  ].map(card => {
                    const isSelected = selectedTier === card.key
                    return (
                      <button
                        key={card.key}
                        onClick={() => {
                          setSelectedTier(card.key)
                          setSelectedSubtopic('ALL')
                        }}
                        className={`text-left p-4 rounded-2xl border transition-all ${card.accent} ${
                          isSelected ? `${card.activeRing} shadow-xs` : 'hover:shadow-2xs opacity-85 hover:opacity-100'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-black uppercase tracking-wider">
                            {card.title}
                          </span>
                          <Target className="w-4 h-4 opacity-60" />
                        </div>
                        <div className="text-2xl font-black mt-2">{card.count} Qs</div>
                        <div className="text-[11px] opacity-80 mt-1 leading-snug">
                          {card.subtitle}
                        </div>
                      </button>
                    )
                  })}
                </div>

                {/* Subtopic Filter Chips */}
                <div className="bg-white border border-stone-200 rounded-2xl p-4 space-y-2.5">
                  <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-stone-500">
                    <Layers className="w-3.5 h-3.5" /> Filter by Subtopic
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      onClick={() => setSelectedSubtopic('ALL')}
                      className={`px-3 py-1.5 rounded-full text-xs font-bold border transition-all ${
                        selectedSubtopic === 'ALL'
                          ? 'bg-stone-900 text-white border-stone-900'
                          : 'bg-stone-50 text-stone-700 border-stone-200 hover:border-stone-400'
                      }`}
                    >
                      All Subtopics
                    </button>
                    {activeChapter.subtopics.map(sub => {
                      const subCount =
                        selectedTier === 'CORE'
                          ? sub.MUST_DO + sub.HIGH_YIELD
                          : sub[selectedTier]
                      if (subCount === 0) return null
                      const isActive = selectedSubtopic === sub.subtopic
                      return (
                        <button
                          key={sub.subtopic}
                          onClick={() => setSelectedSubtopic(sub.subtopic)}
                          className={`px-3 py-1.5 rounded-full text-xs font-bold border transition-all ${
                            isActive
                              ? 'bg-indigo-600 text-white border-indigo-600'
                              : 'bg-stone-50 text-stone-700 border-stone-200 hover:border-stone-400'
                          }`}
                        >
                          {sub.subtopic}{' '}
                          <span className={isActive ? 'text-indigo-200' : 'text-stone-400'}>
                            ({subCount})
                          </span>
                        </button>
                      )
                    })}
                  </div>
                </div>

                {/* Sets of 25 */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-black uppercase tracking-wider text-stone-700">
                      Practice Sets (25 Questions per Set)
                    </h2>
                    <span className="text-xs font-semibold text-stone-500">
                      {pool.length} question{pool.length === 1 ? '' : 's'} matched
                    </span>
                  </div>

                  {loadingPool ? (
                    <div className="flex items-center justify-center py-12 text-stone-500 gap-2 bg-white border border-stone-200 rounded-2xl">
                      <Loader2 className="w-4 h-4 animate-spin" /> Loading sets...
                    </div>
                  ) : sets.length === 0 ? (
                    <div className="bg-white border border-stone-200 rounded-2xl p-8 text-center text-sm text-stone-500">
                      No questions in this filter combination.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {sets.map(s => {
                        const label = `${activeChapter.name} · ${
                          selectedTier === 'CORE'
                            ? 'Must Do + High Yield'
                            : selectedTier === 'MUST_DO'
                              ? 'Must Do'
                              : selectedTier === 'HIGH_YIELD'
                                ? 'High Yield'
                                : 'Optional'
                        }${selectedSubtopic !== 'ALL' ? ` · ${selectedSubtopic}` : ''} · Set ${s.index}`
                        return (
                          <div
                            key={s.index}
                            className="bg-white border border-stone-200 rounded-2xl p-4 flex items-center justify-between gap-3 shadow-2xs hover:border-stone-300 transition-colors"
                          >
                            <div>
                              <div className="text-sm font-black text-stone-900">
                                Set {s.index}{' '}
                                <span className="text-stone-400 font-semibold">
                                  (Q{s.start}–{s.end})
                                </span>
                              </div>
                              <div className="text-xs text-stone-500 mt-0.5">
                                {s.questions.length} Qs · ~{s.questions.length} min timed
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                onClick={() => startSession(s.questions, 'PRACTICE', label)}
                                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-stone-300 bg-white hover:bg-stone-50 text-xs font-bold text-stone-800"
                              >
                                <BookOpen className="w-3.5 h-3.5" /> Practice
                              </button>
                              <button
                                onClick={() => startSession(s.questions, 'TIMED', label)}
                                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-stone-900 hover:bg-stone-800 text-xs font-bold text-white"
                              >
                                <Timer className="w-3.5 h-3.5" /> Timed Quiz
                              </button>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>

                {/* Collapsible Content Gap Callout */}
                {activeChapter.gaps && activeChapter.gaps.length > 0 && (
                  <div className="bg-amber-50/60 border border-amber-200 rounded-2xl p-4">
                    <button
                      onClick={() => setShowGaps(prev => !prev)}
                      className="w-full flex items-center justify-between gap-2 text-left"
                    >
                      <div className="flex items-center gap-2 text-sm font-bold text-amber-900">
                        <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                        <span>
                          Admin Coverage Note: {activeChapter.gaps.length} PYQ subtopic
                          {activeChapter.gaps.length === 1 ? '' : 's'} thin or missing on Ardshala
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
          </>
        )}
      </main>
    </div>
  )
}
