'use client'

import React from 'react'
import { sanitizeQuestionText } from '@/lib/sanitizeQuestion'
import {
  coerceQuestionLayout,
  parseMatchPairs,
  parseQuestionLayout,
  type QuestionLayout,
} from '@/lib/questionLayout'

interface FormattedQuestionProps {
  text: string
  /** Optional AI-extracted layout stored in DB (`question.questionLayout`). */
  layout?: QuestionLayout | unknown | null
  /** Optional correct answer option text (e.g. "A-4, B-2, C-3, D-1") to show matched pairs in review mode. */
  correctAnswerText?: string | null
  showMatchSummary?: boolean
  className?: string
  compact?: boolean
}

export function FormattedQuestion({
  text,
  layout,
  correctAnswerText,
  showMatchSummary = false,
  className = '',
  compact = false,
}: FormattedQuestionProps) {
  const sanitized = sanitizeQuestionText(text)
  if (!sanitized) return null

  // 3-tier waterfall:
  //   1. Deterministic parser (works immediately on clean text, zero AI cost)
  //   2. Verified AI-extracted layout stored in DB (fallback for messy formatting)
  //   3. Plain sanitized text
  const resolvedLayout =
    parseQuestionLayout(sanitized) || coerceQuestionLayout(layout)

  if (!resolvedLayout) {
    return <span className={className}>{sanitized}</span>
  }

  if (resolvedLayout.type === 'case_study') {
    return (
      <div className={`space-y-4 ${className}`}>
        <div className="rounded-xl border border-slate-200 bg-slate-50/90 border-l-4 border-l-indigo-500 p-4 space-y-2.5">
          {resolvedLayout.title && (
            <div className="inline-flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wider text-indigo-700 bg-indigo-50 border border-indigo-200/80 px-2.5 py-0.5 rounded-full">
              {resolvedLayout.title}
            </div>
          )}
          <div className="space-y-2.5 font-normal text-slate-700 text-[14px] sm:text-[15px] leading-relaxed">
            {resolvedLayout.paragraphs.map((para, idx) => (
              <p key={idx} className="leading-[1.7]">
                {para}
              </p>
            ))}
          </div>
        </div>
        {resolvedLayout.question && (
          <p className="font-bold text-slate-900 text-[15px] sm:text-[17px] leading-relaxed pt-0.5">
            {resolvedLayout.question}
          </p>
        )}
      </div>
    )
  }

  if (resolvedLayout.type === 'statement_list') {
    return (
      <div className={`space-y-3 ${className}`}>
        {resolvedLayout.intro && (
          <p className="leading-relaxed">{resolvedLayout.intro}</p>
        )}
        <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3">
          {resolvedLayout.items.map((item, idx) => (
            <div
              key={`${item.key}-${idx}`}
              className={`flex items-start gap-2 rounded-lg bg-white border border-slate-200/80 ${
                compact ? 'px-2.5 py-1.5 text-xs sm:text-sm' : 'px-3.5 py-2.5 text-sm sm:text-[15px]'
              }`}
            >
              {item.key && (
                <span className="font-bold text-indigo-700 shrink-0">
                  {item.key}.
                </span>
              )}
              <span className="text-slate-800 font-normal leading-snug">
                {item.text}
              </span>
            </div>
          ))}
        </div>
        {resolvedLayout.footer && (
          <p className="leading-relaxed font-medium text-slate-700">
            {resolvedLayout.footer}
          </p>
        )}
      </div>
    )
  }

  // match_table layout
  const rowCount = Math.max(resolvedLayout.left.length, resolvedLayout.right.length)
  const pairs = showMatchSummary ? parseMatchPairs(correctAnswerText) : []

  return (
    <div className={`space-y-3 ${className}`}>
      {resolvedLayout.intro && (
        <p className="leading-relaxed">{resolvedLayout.intro}</p>
      )}

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-xs">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="bg-slate-100/90 border-b border-slate-200">
              <th
                className={`w-1/2 font-bold uppercase tracking-wider text-slate-700 border-r border-slate-200 ${
                  compact ? 'px-2.5 py-2 text-[11px]' : 'px-4 py-2.5 text-xs'
                }`}
              >
                {resolvedLayout.headers[0]}
              </th>
              <th
                className={`w-1/2 font-bold uppercase tracking-wider text-slate-700 ${
                  compact ? 'px-2.5 py-2 text-[11px]' : 'px-4 py-2.5 text-xs'
                }`}
              >
                {resolvedLayout.headers[1]}
              </th>
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: rowCount }).map((_, idx) => {
              const leftItem = resolvedLayout.left[idx]
              const rightItem = resolvedLayout.right[idx]
              return (
                <tr
                  key={idx}
                  className={`${
                    idx % 2 === 1 ? 'bg-slate-50/60' : 'bg-white'
                  } border-t border-slate-200/80`}
                >
                  <td
                    className={`align-top border-r border-slate-200/80 text-slate-800 font-normal ${
                      compact
                        ? 'px-2.5 py-1.5 text-xs sm:text-sm'
                        : 'px-4 py-2.5 text-sm sm:text-[15px]'
                    }`}
                  >
                    {leftItem ? (
                      <div className="flex items-start gap-1.5">
                        {leftItem.key && (
                          <span className="font-bold text-slate-900 shrink-0">
                            {leftItem.key}.
                          </span>
                        )}
                        <span className="leading-snug">{leftItem.text}</span>
                      </div>
                    ) : null}
                  </td>
                  <td
                    className={`align-top text-slate-800 font-normal ${
                      compact
                        ? 'px-2.5 py-1.5 text-xs sm:text-sm'
                        : 'px-4 py-2.5 text-sm sm:text-[15px]'
                    }`}
                  >
                    {rightItem ? (
                      <div className="flex items-start gap-1.5">
                        {rightItem.key && (
                          <span className="font-bold text-slate-900 shrink-0">
                            {rightItem.key}.
                          </span>
                        )}
                        <span className="leading-snug">{rightItem.text}</span>
                      </div>
                    ) : null}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {resolvedLayout.footer && (
        <p className="leading-relaxed font-medium text-slate-700">
          {resolvedLayout.footer}
        </p>
      )}

      {showMatchSummary && pairs.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 mr-1">
            Correct Matches:
          </span>
          {pairs.map((p, i) => {
            const leftObj = resolvedLayout.left.find(
              item => item.key.toUpperCase() === p.left.toUpperCase()
            )
            const rightObj = resolvedLayout.right.find(
              item => item.key.toLowerCase() === p.right.toLowerCase()
            )
            return (
              <span
                key={i}
                title={
                  leftObj && rightObj
                    ? `${leftObj.text} → ${rightObj.text}`
                    : `${p.left} → ${p.right}`
                }
                className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-800"
              >
                <span>{p.left}</span>
                <span className="text-emerald-500">→</span>
                <span>{p.right}</span>
              </span>
            )
          })}
        </div>
      )}
    </div>
  )
}
