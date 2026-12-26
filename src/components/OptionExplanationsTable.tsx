'use client'

import React, { useState } from 'react'
import { Table2, Loader2 } from 'lucide-react'

interface OptionItem {
  key: string
  value: string
  explanation?: string | null
}

interface OptionExplanationsTableProps {
  questionId: number
  options: OptionItem[]
  correctAnswer: string
  selectedOption: string | null
  onGenerated?: (explanations: Record<string, string | null>) => void
}

export function OptionExplanationsTable({
  questionId,
  options,
  correctAnswer,
  selectedOption,
  onGenerated,
}: OptionExplanationsTableProps) {
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const correctKey = (correctAnswer || '').toUpperCase().trim()

  const missingOptions = options.filter(
    opt => opt.key !== correctKey && (!opt.explanation || opt.explanation.trim().length === 0)
  )
  const explainedOptions = options.filter(
    opt => opt.explanation && opt.explanation.trim().length > 0
  )

  const handleGenerate = async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch('/ard/api/questions/option-explanations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ questionId }),
      })
      const data = await res.json()
      if (res.ok && data.success && data.explanations) {
        onGenerated?.(data.explanations)
      } else {
        setError(data.error || 'Failed to generate option explanations.')
      }
    } catch {
      setError('Network error. Please try again.')
    } finally {
      setLoading(false)
    }
  }

  if (explainedOptions.length === 0 && missingOptions.length === 0) {
    return null
  }

  return (
    <div className="mt-4 pt-3 border-t border-slate-200/80 space-y-2.5">
      {explainedOptions.length > 0 && (
        <div>
          <div className="flex items-center gap-1.5 mb-2">
            <Table2 className="w-3.5 h-3.5 text-slate-600" />
            <h5 className="text-[11px] font-black text-slate-700 uppercase tracking-wider">
              Option Breakdown
            </h5>
          </div>
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-100/90 text-slate-700 border-b border-slate-200">
                <tr>
                  <th className="px-3 py-2 font-bold uppercase tracking-wider text-[10px] w-[38%] border-r border-slate-200">
                    Option
                  </th>
                  <th className="px-3 py-2 font-bold uppercase tracking-wider text-[10px]">
                    Explanation
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {explainedOptions.map(opt => {
                  const isCorrect = opt.key === correctKey
                  const isWrongPick = opt.key === selectedOption && !isCorrect
                  const rowBg = isCorrect
                    ? 'bg-emerald-50/50'
                    : isWrongPick
                    ? 'bg-rose-50/40'
                    : 'bg-white'
                  const badgeCls = isCorrect
                    ? 'bg-emerald-600 text-white'
                    : isWrongPick
                    ? 'bg-rose-500 text-white'
                    : 'bg-slate-200 text-slate-700'

                  return (
                    <tr key={opt.key} className={rowBg}>
                      <td className="px-3 py-2.5 align-top border-r border-slate-200">
                        <div className="flex items-start gap-2">
                          <span
                            className={`inline-flex items-center justify-center w-5 h-5 rounded-md text-[10px] font-bold shrink-0 mt-0.5 ${badgeCls}`}
                          >
                            {opt.key}
                          </span>
                          <span className="font-semibold text-slate-900 leading-snug">
                            {opt.value}
                          </span>
                        </div>
                      </td>
                      <td className="px-3 py-2.5 align-top text-slate-700 leading-relaxed">
                        {opt.explanation}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {missingOptions.length > 0 && (
        <div className="space-y-1.5">
          <button
            type="button"
            onClick={handleGenerate}
            disabled={loading}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 hover:text-slate-900 transition-all py-1.5 px-3 rounded-lg bg-white border border-slate-200 shadow-2xs hover:bg-slate-50 disabled:opacity-60 cursor-pointer"
          >
            {loading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-600" />
            ) : (
              <Table2 className="w-3.5 h-3.5 text-slate-600" />
            )}
            <span>
              {loading
                ? 'Explaining options...'
                : explainedOptions.length > 0
                ? 'Explain remaining options'
                : 'Explain options'}
            </span>
          </button>
          {error && (
            <p className="text-[11px] font-medium text-red-600">{error}</p>
          )}
        </div>
      )}
    </div>
  )
}
