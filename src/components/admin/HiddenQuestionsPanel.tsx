'use client'

import React, { useState, useEffect, useMemo } from 'react'
import { Eye, EyeOff, Loader2, Search, RotateCcw, ChevronDown, ChevronUp } from 'lucide-react'
import { sanitizeQuestionText } from '@/lib/sanitizeQuestion'

interface HiddenQuestion {
  id: number
  questionText: string
  optionA: string
  optionB: string
  optionC: string
  optionD: string
  optionE?: string | null
  correctAnswer: string
  topic?: string | null
  difficulty?: string | null
  hiddenAt?: string | null
  quiz: {
    id: number
    name: string
    chapter: {
      id: number
      name: string
    }
  }
}

export function HiddenQuestionsPanel() {
  const [questions, setQuestions] = useState<HiddenQuestion[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [restoringId, setRestoringId] = useState<number | null>(null)
  const [isOpen, setIsOpen] = useState(false)

  const fetchHidden = async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch('/ard/api/admin/questions/hidden')
      const data = await res.json()
      if (res.ok && data.success) {
        setQuestions(data.questions || [])
      } else {
        setError(data.error || 'Failed to load hidden questions.')
      }
    } catch {
      setError('Network error while loading hidden questions.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchHidden()
  }, [])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return questions
    return questions.filter(
      item =>
        item.questionText.toLowerCase().includes(q) ||
        item.quiz.name.toLowerCase().includes(q) ||
        item.quiz.chapter.name.toLowerCase().includes(q) ||
        String(item.id).includes(q)
    )
  }, [questions, search])

  const handleUnhide = async (id: number) => {
    setRestoringId(id)
    try {
      const res = await fetch(`/ard/api/questions/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isHidden: false }),
      })
      const data = await res.json()
      if (res.ok && data.success) {
        setQuestions(prev => prev.filter(q => q.id !== id))
      } else {
        alert(data.error || 'Failed to unhide question.')
      }
    } catch {
      alert('Network error while attempting to unhide question.')
    } finally {
      setRestoringId(null)
    }
  }

  return (
    <div className="bg-white dark:bg-gray-800 p-6 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-700">
      <button
        type="button"
        onClick={() => setIsOpen(prev => !prev)}
        className="w-full flex items-center justify-between gap-4 text-left cursor-pointer"
      >
        <div>
          <h2 className="text-xl font-bold flex items-center gap-2.5">
            <EyeOff className="w-5 h-5 text-amber-600" />
            <span>Hidden Questions</span>
            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
              {loading ? '...' : questions.length}
            </span>
          </h2>
          <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">
            Questions hidden from practice, mock tests, bookmarks, mistakes, concept quizzes, and daily quizzes for everyone. Restore any question here.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {isOpen ? (
            <ChevronUp className="w-5 h-5 text-gray-400" />
          ) : (
            <ChevronDown className="w-5 h-5 text-gray-400" />
          )}
        </div>
      </button>

      {isOpen && (
        <div className="mt-5 space-y-4">
          <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="Search by ID, question text, chapter, or quiz..."
                className="w-full pl-9 pr-3 py-2 text-sm rounded-xl border border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-900 text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-amber-400"
              />
            </div>
            <button
              type="button"
              onClick={fetchHidden}
              disabled={loading}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border border-gray-200 dark:border-gray-600 hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors cursor-pointer"
            >
              <RotateCcw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>

          {error && (
            <div className="p-3 rounded-xl bg-red-50 text-red-700 text-sm border border-red-200">
              {error}
            </div>
          )}

          {loading ? (
            <div className="flex items-center justify-center py-8 text-gray-500 text-sm gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Loading hidden questions...</span>
            </div>
          ) : filtered.length === 0 ? (
            <div className="text-center py-8 rounded-xl bg-gray-50 dark:bg-gray-900/50 border border-dashed border-gray-200 dark:border-gray-700 text-sm text-gray-500">
              {questions.length === 0
                ? 'No hidden questions right now. Use "Hide (Admin)" inside Practice or Test mode to hide low-priority questions.'
                : 'No hidden questions match your search.'}
            </div>
          ) : (
            <div className="space-y-3 max-h-[520px] overflow-y-auto pr-1">
              {filtered.map(q => (
                <div
                  key={q.id}
                  className="p-4 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50/70 dark:bg-gray-900/50 flex flex-col sm:flex-row sm:items-start justify-between gap-4"
                >
                  <div className="space-y-1.5 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold">
                      <span className="px-2 py-0.5 rounded bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-200">
                        #{q.id}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/40 text-emerald-800 dark:text-emerald-300">
                        {q.quiz.chapter.name}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-blue-100 dark:bg-blue-900/40 text-blue-800 dark:text-blue-300">
                        {q.quiz.name}
                      </span>
                      {q.hiddenAt && (
                        <span className="text-gray-400 font-medium">
                          Hidden {new Date(q.hiddenAt).toLocaleString()}
                        </span>
                      )}
                    </div>
                    <p className="text-sm font-medium text-gray-900 dark:text-gray-100 leading-snug">
                      {sanitizeQuestionText(q.questionText)}
                    </p>
                    <p className="text-xs text-gray-500 dark:text-gray-400">
                      Answer: <span className="font-bold text-emerald-700 dark:text-emerald-400">{q.correctAnswer}</span>
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleUnhide(q.id)}
                    disabled={restoringId === q.id}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 transition-colors disabled:opacity-50 shrink-0 cursor-pointer"
                  >
                    {restoringId === q.id ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Eye className="w-3.5 h-3.5" />
                    )}
                    <span>{restoringId === q.id ? 'Restoring...' : 'Unhide'}</span>
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
