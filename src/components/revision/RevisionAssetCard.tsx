'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Eye, EyeOff, Zap, Loader2, GitBranch, Table2, Sparkles, AlertCircle } from 'lucide-react'
import { MermaidDiagram } from './MermaidDiagram'

export type TableRevisionContent = {
  columns: string[]
  rows: string[][]
  notes?: string
  keyTakeaway?: string
}

export type FlowchartRevisionContent = {
  mermaidCode: string
  legend?: string
  keyTakeaway?: string
}

export type RevisionAssetItem = {
  id: number
  chapterId: number
  topic: string
  title: string
  subtitle?: string | null
  assetType: 'TABLE' | 'FLOWCHART' | 'COMPARISON' | 'MATRIX' | 'DIAGRAM' | string
  content: TableRevisionContent | FlowchartRevisionContent | Record<string, unknown>
  keywords: string[]
  sortOrder: number
  isPublished?: boolean
  aiGenerated?: boolean
}

function isTableAsset(asset: RevisionAssetItem): asset is RevisionAssetItem & { content: TableRevisionContent } {
  const c = asset.content as Record<string, unknown>
  return (
    ['TABLE', 'COMPARISON', 'MATRIX'].includes(asset.assetType) ||
    (Array.isArray(c?.columns) && Array.isArray(c?.rows))
  )
}

/**
 * Renders **bold** or <b>...</b> segments as highlighted important callouts
 * so high-priority terms & figures from bold source text stand out visually.
 */
function renderHighlightedText(text: string) {
  if (!text) return text
  const parts = text.split(/(\*\*[^*]+\*\*|<b>.*?<\/b>|<strong>.*?<\/strong>)/gi)
  if (parts.length === 1) return text

  return parts.map((part, idx) => {
    const boldMatch =
      part.match(/^\*\*(.+)\*\*$/) ||
      part.match(/^<b>(.*?)<\/b>$/i) ||
      part.match(/^<strong>(.*?)<\/strong>$/i)
    if (boldMatch) {
      return (
        <mark
          key={idx}
          className="bg-amber-100/90 text-amber-950 font-extrabold px-1 py-0.5 rounded border-b-2 border-amber-400/80"
        >
          {boldMatch[1]}
        </mark>
      )
    }
    return <span key={idx}>{part}</span>
  })
}

function ExpandableCellContent({
  text,
  shouldBlur,
}: {
  text: string
  shouldBlur: boolean
}) {
  const [expanded, setExpanded] = useState(false)
  const [isOverflowing, setIsOverflowing] = useState(false)
  const contentRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = contentRef.current
    if (!el || expanded) return
    const check = () => {
      setIsOverflowing(el.scrollHeight > el.clientHeight + 8)
    }
    check()
    const observer = new ResizeObserver(check)
    observer.observe(el)
    return () => observer.disconnect()
  }, [text, expanded])

  return (
    <div className="space-y-1">
      <div
        ref={contentRef}
        className={`transition-all duration-150 ${
          expanded ? 'block' : 'line-clamp-3'
        } ${
          shouldBlur
            ? 'blur-[6px] opacity-60 group-hover:blur-none group-hover:opacity-100 bg-slate-200/70 rounded px-1'
            : ''
        }`}
      >
        {text.includes(';') || text.includes('•') ? (
          text
            .split(/\s*[;•]\s*/)
            .map(s => s.trim())
            .filter(Boolean)
            .map((part, idx) => (
              <div key={idx} className={idx > 0 ? 'mt-0.5' : ''}>
                {idx > 0 ? '• ' : ''}
                {renderHighlightedText(part)}
              </div>
            ))
        ) : (
          renderHighlightedText(text)
        )}
      </div>
      {!shouldBlur && (isOverflowing || expanded) && (
        <button
          type="button"
          onClick={e => {
            e.stopPropagation()
            setExpanded(prev => !prev)
          }}
          className="text-[11px] font-bold text-indigo-600 hover:text-indigo-800 hover:underline cursor-pointer"
        >
          {expanded ? 'Show less' : 'Show more'}
        </button>
      )}
    </div>
  )
}

export function RevisionAssetCard({
  asset,
  chapterId,
  showDraftBadge = false,
  isAdminPreview = false,
}: {
  asset: RevisionAssetItem
  chapterId: number
  showDraftBadge?: boolean
  isAdminPreview?: boolean
}) {
  const router = useRouter()
  const [blurRecall, setBlurRecall] = useState(false)
  const [revealedCells, setRevealedCells] = useState<Set<string>>(() => new Set())
  const [drilling, setDrilling] = useState(false)
  const [drillCount, setDrillCount] = useState<number>(10)
  const [drillError, setDrillError] = useState<string | null>(null)

  const tableMode = isTableAsset(asset)
  const tableContent = tableMode ? (asset.content as TableRevisionContent) : null
  const flowContent = !tableMode ? (asset.content as FlowchartRevisionContent) : null

  const toggleRevealCell = (key: string) => {
    if (!blurRecall) return
    setRevealedCells(prev => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const toggleBlurMode = () => {
    setBlurRecall(prev => !prev)
    setRevealedCells(new Set())
  }

  const handleDrillMcqs = async () => {
    if (drilling) return
    setDrilling(true)
    setDrillError(null)
    try {
      const res = await fetch(`/ard/api/chapters/${chapterId}/revision/drill`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          assetId: asset.id,
          count: drillCount,
          title: asset.title,
          topic: asset.topic,
          keywords: asset.keywords || [],
        }),
      })
      const data = await res.json()

      if (!res.ok || !Array.isArray(data.matchedIds) || data.matchedIds.length === 0) {
        setDrillError(data.error || 'No matching MCQs found in this chapter yet for this asset.')
        return
      }

      const key = `rev_${asset.id}_${Date.now()}`
      const payload = {
        ids: data.matchedIds,
        title: data.title || `Drill (${data.matchedIds.length}Q): ${asset.title}`,
        limit: String(data.matchedIds.length),
        order: 'shuffle',
      }
      localStorage.setItem(`custom_quiz_${key}`, JSON.stringify(payload))
      router.push(`/chapter/${chapterId}/practice?customKey=${key}`)
    } catch {
      setDrillError('Could not launch drill right now.')
    } finally {
      setDrilling(false)
    }
  }

  const badgeLabel =
    asset.assetType === 'COMPARISON'
      ? 'Comparison Matrix'
      : asset.assetType === 'MATRIX'
      ? 'Quick Matrix'
      : asset.assetType === 'FLOWCHART' || asset.assetType === 'DIAGRAM'
      ? 'Visual Flowchart'
      : 'Quick Table'

  return (
    <article className="bg-white rounded-2xl border border-slate-200/90 shadow-xs overflow-hidden">
      {/* Header Bar */}
      <div className="px-5 py-4 border-b border-slate-100 bg-slate-50/50 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2 mb-1.5">
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase tracking-wider bg-indigo-50 text-indigo-700 border border-indigo-200/70">
              {tableMode ? <Table2 className="w-3 h-3" /> : <GitBranch className="w-3 h-3" />}
              {badgeLabel}
            </span>
            <span className="text-[11px] font-bold text-slate-400">
              {asset.topic}
            </span>
            {showDraftBadge && asset.isPublished === false && (
              <span className="px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase tracking-wider bg-amber-100 text-amber-800 border border-amber-200">
                Draft (Unpublished)
              </span>
            )}
          </div>
          <h3 className="text-base sm:text-lg font-extrabold text-slate-900 tracking-tight">
            {asset.title}
          </h3>
          {asset.subtitle && (
            <p className="text-xs sm:text-sm text-slate-500 mt-0.5 font-medium">
              {asset.subtitle}
            </p>
          )}
        </div>

        {/* Action Controls */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {tableMode && (
            <button
              type="button"
              onClick={toggleBlurMode}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                blurRecall
                  ? 'bg-amber-50 text-amber-800 border-amber-300 shadow-2xs'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
              title="Blur answer columns to test active recall (hover or tap cells to reveal)"
            >
              {blurRecall ? <Eye className="w-3.5 h-3.5 text-amber-600" /> : <EyeOff className="w-3.5 h-3.5 text-slate-500" />}
              <span>{blurRecall ? 'Exit Recall Mode' : 'Blur Answers'}</span>
            </button>
          )}

          {!isAdminPreview && (
            <div className="inline-flex items-center rounded-xl bg-emerald-600 shadow-2xs overflow-hidden">
              <select
                value={drillCount}
                onChange={e => setDrillCount(Number(e.target.value))}
                disabled={drilling}
                className="bg-emerald-700/90 text-white text-xs font-extrabold pl-2.5 pr-1.5 py-1.5 border-r border-emerald-500/60 focus:outline-none cursor-pointer"
                title="Choose how many mixed non-repeating MCQs to drill"
              >
                <option value={10}>10Q</option>
                <option value={20}>20Q</option>
                <option value={30}>30Q</option>
                <option value={40}>40Q</option>
                <option value={50}>50Q</option>
              </select>
              <button
                type="button"
                onClick={handleDrillMcqs}
                disabled={drilling}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-extrabold text-white hover:bg-emerald-700 transition-colors cursor-pointer disabled:opacity-60"
                title="Practice mixed non-repeating MCQs with spaced repetition for wrong answers"
              >
                {drilling ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Zap className="w-3.5 h-3.5" />}
                <span>Drill {drillCount} MCQs</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Recall mode hint banner */}
      {tableMode && blurRecall && (
        <div className="px-5 py-2 bg-amber-50/80 border-b border-amber-200/70 text-[11px] font-bold text-amber-800 flex items-center justify-between gap-2">
          <span>Active Recall Mode ON — Hover or tap any blurred cell to check your memory.</span>
          {revealedCells.size > 0 && (
            <button
              type="button"
              onClick={() => setRevealedCells(new Set())}
              className="underline hover:text-amber-950 cursor-pointer shrink-0"
            >
              Hide all
            </button>
          )}
        </div>
      )}

      {/* Drill error notice */}
      {drillError && (
        <div className="px-5 py-2.5 bg-rose-50 border-b border-rose-200 text-xs font-semibold text-rose-700 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{drillError}</span>
        </div>
      )}

      {/* Main Content Area (No inline links, no text walls, no Exam Traps) */}
      <div className="p-4 sm:p-5 space-y-4">
        {tableMode && tableContent && (
          <div className="max-h-[70vh] overflow-auto rounded-xl border border-slate-200/80 relative bg-white">
            <table className="w-full text-left border-separate border-spacing-0 text-xs sm:text-[13px]">
              <thead>
                <tr>
                  {(tableContent.columns || []).map((col, cIdx) => (
                    <th
                      key={cIdx}
                      className={`px-3 py-2.5 font-extrabold text-slate-800 uppercase tracking-wider text-[11px] border-b border-slate-200 ${
                        cIdx === 0
                          ? 'bg-[#E2E8F0] sticky top-0 left-0 z-40 min-w-[150px] max-w-[220px] border-r border-slate-300/80'
                          : 'bg-[#F1F5F9] sticky top-0 z-30 min-w-[220px] sm:min-w-[250px] max-w-[340px]'
                      }`}
                    >
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(tableContent.rows || []).map((row, rIdx) => (
                  <tr key={rIdx} className="group/row">
                    {row.map((cell, cIdx) => {
                      const cellKey = `${rIdx}-${cIdx}`
                      const shouldBlur = blurRecall && cIdx > 0 && !revealedCells.has(cellKey)
                      return (
                        <td
                          key={cIdx}
                          onClick={() => cIdx > 0 && toggleRevealCell(cellKey)}
                          className={`px-3 py-2 align-top leading-snug border-b border-slate-100 ${
                            cIdx === 0
                              ? 'font-bold text-slate-900 bg-[#F8FAFC] sticky left-0 z-20 min-w-[150px] max-w-[220px] border-r border-slate-200'
                              : 'relative z-0 bg-white group-hover/row:bg-[#F8FAFC] text-slate-700 font-medium min-w-[220px] sm:min-w-[250px] max-w-[340px]'
                          } ${blurRecall && cIdx > 0 ? 'cursor-pointer select-none group' : ''}`}
                        >
                          <ExpandableCellContent text={cell} shouldBlur={shouldBlur} />
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {!tableMode && flowContent && (
          <MermaidDiagram code={flowContent.mermaidCode || ''} />
        )}

        {/* Optional concise legend / note / takeaway (no wall of text) */}
        {(tableContent?.notes || flowContent?.legend || tableContent?.keyTakeaway || flowContent?.keyTakeaway) && (
          <div className="rounded-xl bg-emerald-50/50 border border-emerald-200/60 px-4 py-3 text-xs text-slate-700 space-y-1">
            {(tableContent?.keyTakeaway || flowContent?.keyTakeaway) && (
              <div className="flex items-start gap-2 font-bold text-emerald-900">
                <Sparkles className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                <span>{renderHighlightedText(tableContent?.keyTakeaway || flowContent?.keyTakeaway || '')}</span>
              </div>
            )}
            {(tableContent?.notes || flowContent?.legend) && (
              <p className="text-slate-600 leading-relaxed pl-5">
                {renderHighlightedText(tableContent?.notes || flowContent?.legend || '')}
              </p>
            )}
          </div>
        )}
      </div>
    </article>
  )
}
