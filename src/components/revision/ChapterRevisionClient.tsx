'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import {
  ArrowLeft,
  Search,
  Table2,
  GitBranch,
  Layers,
  Sparkles,
  Play,
  Settings,
  MousePointerClick,
} from 'lucide-react'
import { RevisionAssetCard, type RevisionAssetItem } from './RevisionAssetCard'
import { triggerGlobalSearch } from '@/components/concepts/GlobalConceptSearch'

export function ChapterRevisionClient({
  chapter,
  assets,
  isAdmin = false,
}: {
  chapter: { id: number; name: string; emoji: string }
  assets: RevisionAssetItem[]
  isAdmin?: boolean
}) {
  const [selectedTopic, setSelectedTopic] = useState<string>('ALL')
  const [typeFilter, setTypeFilter] = useState<'ALL' | 'TABLES' | 'FLOWCHARTS'>('ALL')

  const topics = useMemo(() => {
    const list = Array.from(new Set(assets.map(a => a.topic.trim()).filter(Boolean)))
    return list
  }, [assets])

  const filteredAssets = useMemo(() => {
    return assets.filter(a => {
      if (selectedTopic !== 'ALL' && a.topic.trim() !== selectedTopic) return false
      if (typeFilter === 'TABLES' && !['TABLE', 'COMPARISON', 'MATRIX'].includes(a.assetType)) {
        return false
      }
      if (typeFilter === 'FLOWCHARTS' && !['FLOWCHART', 'DIAGRAM'].includes(a.assetType)) {
        return false
      }
      return true
    })
  }, [assets, selectedTopic, typeFilter])

  const groupedByTopic = useMemo(() => {
    const map = new Map<string, RevisionAssetItem[]>()
    for (const asset of filteredAssets) {
      const key = asset.topic.trim() || 'General Overview'
      const group = map.get(key) || []
      group.push(asset)
      map.set(key, group)
    }
    return Array.from(map.entries())
  }, [filteredAssets])

  return (
    <div className="min-h-screen bg-[#FAFAF8] text-slate-900">
      {/* Sticky Top Header */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200/80 shadow-2xs">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Link
              href={`/?chapterId=${chapter.id}`}
              className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-bold text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200/80 px-3 py-1.5 rounded-xl transition-colors shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Chapter Quizzes</span>
            </Link>

            <div className="hidden sm:flex items-center gap-2 min-w-0 pl-1">
              <span className="text-lg shrink-0">{chapter.emoji}</span>
              <h1 className="text-sm sm:text-base font-extrabold text-slate-900 truncate">
                {chapter.name}
              </h1>
              <span className="px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase tracking-wider bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                Quick Revision
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => triggerGlobalSearch('')}
              className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200/80 border border-slate-200 px-3 py-1.5 rounded-xl transition-colors cursor-pointer"
              title="Search Keywords & Abbreviations (Ctrl+K)"
            >
              <Search className="w-3.5 h-3.5 text-slate-500" />
              <span className="hidden sm:inline">Search Keyword</span>
              <kbd className="hidden md:inline-block px-1.5 py-0.5 text-[10px] font-mono bg-white border border-slate-200 rounded text-slate-500">
                Ctrl K
              </kbd>
            </button>

            {isAdmin && (
              <Link
                href={`/admin/chapter/${chapter.id}/revision`}
                className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 px-3 py-1.5 rounded-xl transition-colors"
                title="Open Admin AI Revision Studio"
              >
                <Settings className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Studio</span>
              </Link>
            )}

            <Link
              href={`/?chapterId=${chapter.id}`}
              className="inline-flex items-center gap-1.5 text-xs font-extrabold text-white bg-indigo-600 hover:bg-indigo-700 px-3.5 py-1.5 rounded-xl shadow-2xs transition-colors"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Practice MCQs</span>
            </Link>
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        {/* Compact Intro + Highlight-to-Search Tip */}
        <div className="bg-white rounded-2xl border border-slate-200/90 p-5 sm:p-6 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="text-2xl">{chapter.emoji}</span>
              <h2 className="text-xl sm:text-2xl font-extrabold text-slate-900 tracking-tight">
                {chapter.name} — Quick Revision Sheets
              </h2>
            </div>
            <p className="text-xs sm:text-sm text-slate-500 font-medium">
              Skimmable comparison tables and visual flowcharts — no walls of text. Toggle{' '}
              <strong className="text-slate-700">Blur Answers</strong> to test recall before practicing MCQs.
            </p>
          </div>

          <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200/80 text-xs text-slate-600 shrink-0">
            <MousePointerClick className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>
              <strong>Tip:</strong> Highlight any term to look it up or Google it
            </span>
          </div>
        </div>

        {/* Filter Controls */}
        {assets.length > 0 && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            {/* Topic Jump Pills */}
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setSelectedTopic('ALL')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                  selectedTopic === 'ALL'
                    ? 'bg-slate-900 text-white shadow-2xs'
                    : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
                }`}
              >
                All Topics ({assets.length})
              </button>
              {topics.map(t => (
                <button
                  type="button"
                  key={t}
                  onClick={() => setSelectedTopic(t)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                    selectedTopic === t
                      ? 'bg-emerald-600 text-white shadow-2xs'
                      : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>

            {/* Format Filter */}
            <div className="inline-flex items-center bg-white border border-slate-200 rounded-xl p-1 shrink-0 self-start">
              <button
                type="button"
                onClick={() => setTypeFilter('ALL')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  typeFilter === 'ALL' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Layers className="w-3 h-3" />
                <span>All</span>
              </button>
              <button
                type="button"
                onClick={() => setTypeFilter('TABLES')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  typeFilter === 'TABLES' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Table2 className="w-3 h-3" />
                <span>Tables</span>
              </button>
              <button
                type="button"
                onClick={() => setTypeFilter('FLOWCHARTS')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  typeFilter === 'FLOWCHARTS' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <GitBranch className="w-3 h-3" />
                <span>Flowcharts</span>
              </button>
            </div>
          </div>
        )}

        {/* Asset Cards */}
        {groupedByTopic.length > 0 ? (
          <div className="space-y-8">
            {groupedByTopic.map(([topicName, items]) => (
              <section key={topicName} className="space-y-4">
                <div className="flex items-center gap-2 border-b border-slate-200/80 pb-2">
                  <Sparkles className="w-4 h-4 text-emerald-600" />
                  <h3 className="text-sm font-extrabold uppercase tracking-wider text-slate-700">
                    {topicName}
                  </h3>
                  <span className="text-xs font-bold text-slate-400">
                    ({items.length})
                  </span>
                </div>
                <div className="space-y-5">
                  {items.map(asset => (
                    <RevisionAssetCard
                      key={asset.id}
                      asset={asset}
                      chapterId={chapter.id}
                    />
                  ))}
                </div>
              </section>
            ))}
          </div>
        ) : (
          <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center space-y-4 shadow-xs">
            <div className="w-12 h-12 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-600 flex items-center justify-center mx-auto">
              <Table2 className="w-6 h-6" />
            </div>
            <div className="max-w-md mx-auto space-y-1.5">
              <h3 className="text-lg font-extrabold text-slate-900">
                {assets.length === 0
                  ? 'Quick Revision Sheets Coming Soon'
                  : 'No sheets match this filter'}
              </h3>
              <p className="text-sm text-slate-500">
                {assets.length === 0
                  ? `Visual comparison tables and flowcharts for ${chapter.name} are being curated. You can still search any keyword globally or practice chapter MCQs.`
                  : 'Try switching back to All Topics or All Formats above.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => triggerGlobalSearch('')}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-slate-900 text-white hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <Search className="w-3.5 h-3.5" />
                <span>Search Keywords</span>
              </button>
              <Link
                href={`/?chapterId=${chapter.id}`}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 text-white hover:bg-emerald-700 transition-colors"
              >
                <Play className="w-3.5 h-3.5" />
                <span>Go to Chapter Quizzes</span>
              </Link>
              {isAdmin && (
                <Link
                  href={`/admin/chapter/${chapter.id}/revision`}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-indigo-50 text-indigo-700 border border-indigo-200 hover:bg-indigo-100 transition-colors"
                >
                  <Settings className="w-3.5 h-3.5" />
                  <span>Create in Admin Studio</span>
                </Link>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  )
}
