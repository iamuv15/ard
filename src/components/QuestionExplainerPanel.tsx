'use client'

import React from 'react'
import { BookOpen, HelpCircle } from 'lucide-react'
import { FormattedExplanation } from '@/components/FormattedExplanation'
import { OptionExplanationsTable } from '@/components/OptionExplanationsTable'
import { SimplifyExplanationButton } from '@/components/SimplifyExplanationButton'
import { AdminReEnrichButton } from '@/components/admin/AdminReEnrichButton'

export type ConceptTag = {
  id: number
  term: string
  slug: string
  category: string
}

export interface ExplainerOption {
  key: string
  value: string
  explanation?: string | null
}

interface QuestionExplainerPanelProps {
  questionId: number
  correctAnswer: string
  selectedOption: string | null
  explanation?: string | null
  simpleExplanation?: string | null
  options: ExplainerOption[]
  concepts?: ConceptTag[]
  onSelectConcept?: (slug: string) => void
  onOptionExplanationsGenerated?: (exps: Record<string, string | null>) => void
  onEnriched?: (newExplanation: string, newConcepts?: ConceptTag[]) => void
  /** Optional subtle priority context note rendered cleanly at the bottom */
  priorityNote?: {
    tierLabel: string
    reason: string
    years?: number[]
  } | null
}

/**
 * Shared Rationale / Explanation panel matching Full Syllabus Practice Mode 1:1.
 * No internal max-height scroll trap — flows naturally with sticky top-20.
 */
export function QuestionExplainerPanel({
  questionId,
  correctAnswer,
  selectedOption,
  explanation,
  simpleExplanation,
  options,
  concepts,
  onSelectConcept,
  onOptionExplanationsGenerated,
  onEnriched,
  priorityNote,
}: QuestionExplainerPanelProps) {
  const correctKey = (correctAnswer || '').toUpperCase().trim()
  const isCorrect = selectedOption?.toUpperCase().trim() === correctKey

  return (
    <div className="bg-white rounded-2xl shadow-sm border border-gray-200 p-6 sticky top-20 animate-in slide-in-from-right-4 fade-in duration-300">
      <div className="flex items-center gap-2 mb-4">
        <div
          className={`w-2 h-6 rounded-full ${isCorrect ? 'bg-green-500' : 'bg-red-500'}`}
        />
        <h3 className="text-lg font-black text-gray-900">
          {isCorrect ? 'Correct!' : 'Incorrect'}
        </h3>
      </div>

      <div className="text-sm text-gray-600 leading-relaxed mb-6">
        {isCorrect
          ? 'Great job! You got the right answer.'
          : `The correct answer was Option ${correctKey}.`}
      </div>

      {explanation && (
        <div className="bg-slate-50/70 rounded-2xl p-4.5 border border-slate-200">
          <div className="flex items-center justify-between mb-2.5 pb-2 border-b border-slate-200/80">
            <h4 className="text-xs font-black text-blue-900 uppercase tracking-wider flex items-center gap-1.5">
              <HelpCircle className="w-3.5 h-3.5 text-blue-600" /> Rationale
            </h4>
            <AdminReEnrichButton
              questionId={questionId}
              onEnriched={(newExp, newConcepts) => {
                onEnriched?.(newExp, newConcepts as ConceptTag[] | undefined)
              }}
            />
          </div>

          <FormattedExplanation
            text={explanation}
            className="text-[13px] text-slate-800 leading-relaxed"
          />

          <OptionExplanationsTable
            key={`opts-${questionId}`}
            questionId={questionId}
            options={options}
            correctAnswer={correctAnswer}
            selectedOption={selectedOption}
            onGenerated={exps => {
              onOptionExplanationsGenerated?.(exps)
            }}
          />

          <SimplifyExplanationButton
            key={questionId}
            questionId={questionId}
            initialSimpleExplanation={simpleExplanation}
          />

          {concepts && concepts.length > 0 && (
            <div className="mt-3 pt-3 border-t border-slate-200/80">
              <div className="text-[11px] font-black text-emerald-800 uppercase tracking-wider mb-2 flex items-center gap-1.5">
                <BookOpen className="w-3.5 h-3.5 text-emerald-600" />
                <span>Tested Concepts in this Question:</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {concepts.map(c => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => onSelectConcept?.(c.slug)}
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

      {priorityNote?.reason && (
        <div className="mt-4 text-[11px] text-amber-950 bg-amber-50/70 border border-amber-200/80 rounded-xl px-3.5 py-2.5 leading-relaxed">
          <strong>Why it’s in {priorityNote.tierLabel}:</strong> {priorityNote.reason}
          {priorityNote.years && priorityNote.years.length > 0 && (
            <span className="ml-1 text-amber-800 font-semibold">
              (PYQ: {priorityNote.years.join(', ')})
            </span>
          )}
        </div>
      )}
    </div>
  )
}
