'use client'

import { useState } from 'react'
import Link from 'next/link'
import {
  ArrowLeft,
  Sparkles,
  Loader2,
  Plus,
  Trash2,
  Edit3,
  Eye,
  EyeOff,
  CheckCircle2,
  AlertCircle,
  Globe,
  Table2,
  GitBranch,
  ArrowUp,
  ArrowDown,
  Save,
  ExternalLink,
  X,
  GripVertical,
  GripHorizontal,
} from 'lucide-react'
import {
  RevisionAssetCard,
  type RevisionAssetItem,
  type TableRevisionContent,
  type FlowchartRevisionContent,
} from '@/components/revision/RevisionAssetCard'

type GapRecommendation = {
  title: string
  topic: string
  assetType: 'TABLE' | 'COMPARISON' | 'MATRIX' | 'FLOWCHART'
  priority: 'HIGH' | 'MEDIUM'
  whyHighYield: string
  draftPrompt: string
}

type DraftAsset = {
  id?: number
  topic: string
  title: string
  subtitle: string
  assetType: 'TABLE' | 'COMPARISON' | 'MATRIX' | 'FLOWCHART'
  keywordsText: string
  content: TableRevisionContent | FlowchartRevisionContent
  sourcePrompt?: string
  aiGenerated?: boolean
}

function emptyTableDraft(defaultTopic: string): DraftAsset {
  return {
    topic: defaultTopic,
    title: '',
    subtitle: '',
    assetType: 'TABLE',
    keywordsText: '',
    content: {
      columns: ['Parameter / Entity', 'Characteristic 1', 'Characteristic 2'],
      rows: [
        ['Item 1', '', ''],
        ['Item 2', '', ''],
      ],
      keyTakeaway: '',
      notes: '',
    },
    aiGenerated: false,
  }
}

function emptyFlowchartDraft(defaultTopic: string): DraftAsset {
  return {
    topic: defaultTopic,
    title: '',
    subtitle: '',
    assetType: 'FLOWCHART',
    keywordsText: '',
    content: {
      mermaidCode: `flowchart TD\n  A["Start Concept"] --> B["Condition A"]\n  A --> C["Condition B"]`,
      keyTakeaway: '',
      legend: '',
    },
    aiGenerated: false,
  }
}

export function AdminRevisionStudio({
  chapter,
  topics,
  initialAssets,
}: {
  chapter: { id: number; name: string; emoji: string }
  topics: string[]
  initialAssets: RevisionAssetItem[]
}) {
  const defaultTopic = topics[0] || chapter.name
  const [assets, setAssets] = useState<RevisionAssetItem[]>(initialAssets)

  // Recommender state
  const [recommending, setRecommending] = useState(false)
  const [recommendError, setRecommendError] = useState<string | null>(null)
  const [gapSummary, setGapSummary] = useState<string | null>(null)
  const [webGrounded, setWebGrounded] = useState(false)
  const [recommendations, setRecommendations] = useState<GapRecommendation[]>([])

  // Generator state
  const [prompt, setPrompt] = useState('')
  const [genType, setGenType] = useState<'AUTO' | 'TABLE' | 'COMPARISON' | 'MATRIX' | 'FLOWCHART'>('AUTO')
  const [genTopic, setGenTopic] = useState<string>(defaultTopic)
  const [generating, setGenerating] = useState(false)
  const [genError, setGenError] = useState<string | null>(null)

  // Draft Editor state
  const [draft, setDraft] = useState<DraftAsset | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveMessage, setSaveMessage] = useState<string | null>(null)
  const [dragColIdx, setDragColIdx] = useState<number | null>(null)
  const [dropColIdx, setDropColIdx] = useState<number | null>(null)
  const [dragRowIdx, setDragRowIdx] = useState<number | null>(null)
  const [dropRowIdx, setDropRowIdx] = useState<number | null>(null)

  const reorderTableColumn = (fromIdx: number, toIdx: number) => {
    if (!draft || draft.assetType === 'FLOWCHART' || fromIdx === toIdx) return
    const tbl = draft.content as TableRevisionContent
    const cols = [...(tbl.columns || [])]
    if (fromIdx < 0 || toIdx < 0 || fromIdx >= cols.length || toIdx >= cols.length) return

    const [movedCol] = cols.splice(fromIdx, 1)
    cols.splice(toIdx, 0, movedCol)

    const nextRows = (tbl.rows || []).map(r => {
      const padded = Array.from({ length: cols.length }, (_, i) => r[i] ?? '')
      const [movedCell] = padded.splice(fromIdx, 1)
      padded.splice(toIdx, 0, movedCell)
      return padded
    })

    setDraft({
      ...draft,
      content: { ...tbl, columns: cols, rows: nextRows },
    })
  }

  const reorderTableRow = (fromIdx: number, toIdx: number) => {
    if (!draft || draft.assetType === 'FLOWCHART' || fromIdx === toIdx) return
    const tbl = draft.content as TableRevisionContent
    const nextRows = (tbl.rows || []).map(r => [...r])
    if (fromIdx < 0 || toIdx < 0 || fromIdx >= nextRows.length || toIdx >= nextRows.length) return

    const [movedRow] = nextRows.splice(fromIdx, 1)
    nextRows.splice(toIdx, 0, movedRow)

    setDraft({
      ...draft,
      content: { ...tbl, rows: nextRows },
    })
  }

  const refreshAssets = async () => {
    const res = await fetch(`/ard/api/chapters/${chapter.id}/revision?includeDrafts=true`)
    if (res.ok) {
      const data = await res.json()
      if (Array.isArray(data.assets)) setAssets(data.assets)
    }
  }

  const handleRecommend = async () => {
    setRecommending(true)
    setRecommendError(null)
    try {
      const res = await fetch(`/ard/api/admin/chapters/${chapter.id}/revision/recommend`, {
        method: 'POST',
      })
      const data = await res.json()
      if (!res.ok) {
        setRecommendError(data.error || 'Failed to analyze chapter gaps')
        return
      }
      setGapSummary(data.chapterGapSummary || null)
      setWebGrounded(Boolean(data.webGrounded))
      setRecommendations(Array.isArray(data.recommendations) ? data.recommendations : [])
    } catch {
      setRecommendError('Network error while running Exam-Gap Recommender')
    } finally {
      setRecommending(false)
    }
  }

  const handleGenerate = async (overridePrompt?: string, overrideType?: string, overrideTopic?: string) => {
    const usePrompt = (overridePrompt ?? prompt).trim()
    const useType = (overrideType ?? genType).toUpperCase()
    const useTopic = (overrideTopic ?? genTopic).trim()
    if (usePrompt.length < 4) {
      setGenError('Please enter a prompt describing the table or flowchart you want.')
      return
    }

    setGenerating(true)
    setGenError(null)
    setSaveMessage(null)
    try {
      const res = await fetch(`/ard/api/admin/chapters/${chapter.id}/revision/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: usePrompt,
          assetType: useType,
          topic: useTopic,
        }),
      })
      const data = await res.json()
      if (!res.ok || !data.draft) {
        setGenError(data.error || 'AI generation failed')
        return
      }

      const d = data.draft
      const assetType = (['TABLE', 'COMPARISON', 'MATRIX', 'FLOWCHART'].includes(
        String(d.assetType || '').toUpperCase()
      )
        ? String(d.assetType).toUpperCase()
        : 'TABLE') as DraftAsset['assetType']

      setDraft({
        topic: String(d.topic || useTopic || defaultTopic),
        title: String(d.title || 'Untitled Revision Sheet'),
        subtitle: String(d.subtitle || ''),
        assetType,
        keywordsText: Array.isArray(d.keywords) ? d.keywords.join(', ') : '',
        content: d.content || (assetType === 'FLOWCHART' ? emptyFlowchartDraft(defaultTopic).content : emptyTableDraft(defaultTopic).content),
        sourcePrompt: usePrompt,
        aiGenerated: true,
      })
    } catch {
      setGenError('Network error during AI generation')
    } finally {
      setGenerating(false)
    }
  }

  const handleSaveDraft = async (publish: boolean) => {
    if (!draft) return
    if (!draft.title.trim()) {
      setGenError('Title is required before saving.')
      return
    }

    setSaving(true)
    setGenError(null)
    try {
      const keywords = draft.keywordsText
        .split(',')
        .map(k => k.trim())
        .filter(Boolean)

      const isUpdate = typeof draft.id === 'number'
      const res = await fetch(`/ard/api/chapters/${chapter.id}/revision`, {
        method: isUpdate ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(isUpdate ? { id: draft.id } : {}),
          topic: draft.topic.trim() || defaultTopic,
          title: draft.title.trim(),
          subtitle: draft.subtitle.trim() || null,
          assetType: draft.assetType,
          content: draft.content,
          keywords,
          sourcePrompt: draft.sourcePrompt || null,
          aiGenerated: Boolean(draft.aiGenerated),
          isPublished: publish,
        }),
      })

      if (!res.ok) {
        const data = await res.json()
        setGenError(data.error || 'Failed to save asset')
        return
      }

      await refreshAssets()
      setSaveMessage(publish ? 'Saved & published to Quick Revision!' : 'Saved as draft.')
      setDraft(null)
    } catch {
      setGenError('Failed to save revision asset')
    } finally {
      setSaving(false)
    }
  }

  const startEditAsset = (asset: RevisionAssetItem) => {
    const assetType = (['TABLE', 'COMPARISON', 'MATRIX', 'FLOWCHART'].includes(asset.assetType)
      ? asset.assetType
      : 'TABLE') as DraftAsset['assetType']

    setDraft({
      id: asset.id,
      topic: asset.topic,
      title: asset.title,
      subtitle: asset.subtitle || '',
      assetType,
      keywordsText: (asset.keywords || []).join(', '),
      content: JSON.parse(JSON.stringify(asset.content)),
      aiGenerated: asset.aiGenerated,
    })
    window.scrollTo({ top: 320, behavior: 'smooth' })
  }

  const togglePublish = async (asset: RevisionAssetItem) => {
    await fetch(`/ard/api/chapters/${chapter.id}/revision`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: asset.id, isPublished: !asset.isPublished }),
    })
    await refreshAssets()
  }

  const deleteAsset = async (assetId: number) => {
    if (!confirm('Delete this quick revision sheet permanently?')) return
    await fetch(`/ard/api/chapters/${chapter.id}/revision?assetId=${assetId}`, {
      method: 'DELETE',
    })
    await refreshAssets()
  }

  const moveAsset = async (index: number, direction: -1 | 1) => {
    const targetIdx = index + direction
    if (targetIdx < 0 || targetIdx >= assets.length) return
    const current = assets[index]
    const swap = assets[targetIdx]

    await Promise.all([
      fetch(`/ard/api/chapters/${chapter.id}/revision`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: current.id, sortOrder: swap.sortOrder }),
      }),
      fetch(`/ard/api/chapters/${chapter.id}/revision`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: swap.id, sortOrder: current.sortOrder }),
      }),
    ])
    await refreshAssets()
  }

  const isDraftTable = draft && draft.assetType !== 'FLOWCHART'
  const draftTableContent = isDraftTable ? (draft.content as TableRevisionContent) : null
  const draftFlowContent = draft && !isDraftTable ? (draft.content as FlowchartRevisionContent) : null

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 pb-16">
      {/* Sticky Header */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200 px-6 h-16 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <Link
            href="/admin"
            className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 px-3 py-1.5 rounded-xl transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Admin</span>
          </Link>
          <span className="text-xl">{chapter.emoji}</span>
          <div className="min-w-0">
            <h1 className="text-base font-extrabold text-slate-900 truncate">
              {chapter.name} — AI Revision Studio
            </h1>
            <p className="text-[11px] font-semibold text-slate-500">
              {assets.length} revision sheets • Prompt-to-Table & Mermaid Flowchart Builder
            </p>
          </div>
        </div>

        <Link
          href={`/chapter/${chapter.id}/revision`}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold shadow-2xs transition-colors shrink-0"
        >
          <span>Student Preview</span>
          <ExternalLink className="w-3.5 h-3.5" />
        </Link>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 pt-6 space-y-6">
        {/* 1. AI Exam-Gap Recommender */}
        <section className="bg-white rounded-2xl border border-indigo-200/80 shadow-xs p-5 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider bg-indigo-50 text-indigo-700 border border-indigo-200">
                <Globe className="w-3 h-3" />
                <span>MCQ Bank + Web Research</span>
              </div>
              <h2 className="text-lg font-extrabold text-slate-900">
                AI Exam-Gap Recommender
              </h2>
              <p className="text-xs sm:text-sm text-slate-500">
                Audits your uploaded {chapter.name} MCQs and searches NABARD/ICAR PYQ trends to suggest high-yield tables & flowcharts to create next.
              </p>
            </div>

            <button
              type="button"
              onClick={handleRecommend}
              disabled={recommending}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold shadow-xs transition-colors cursor-pointer disabled:opacity-60 shrink-0"
            >
              {recommending ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Analyzing MCQs + Web...</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  <span>Analyze Exam Gaps</span>
                </>
              )}
            </button>
          </div>

          {recommendError && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-700 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{recommendError}</span>
            </div>
          )}

          {gapSummary && (
            <div className="p-4 rounded-xl bg-indigo-50/60 border border-indigo-200/70 text-xs sm:text-sm text-indigo-950 font-medium space-y-1">
              <div className="flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-wider text-indigo-700">
                <span>{webGrounded ? '🌐 Web-Grounded Gap Audit' : '📊 Portal MCQ Gap Audit'}</span>
              </div>
              <p>{gapSummary}</p>
            </div>
          )}

          {recommendations.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
              {recommendations.map((rec, i) => (
                <div
                  key={i}
                  className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 hover:border-indigo-300 transition-colors flex flex-col justify-between gap-3"
                >
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-extrabold uppercase ${
                          rec.priority === 'HIGH'
                            ? 'bg-rose-100 text-rose-800'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {rec.priority}
                      </span>
                      <span className="px-2 py-0.5 rounded text-[10px] font-extrabold uppercase bg-indigo-100 text-indigo-800">
                        {rec.assetType}
                      </span>
                      <span className="text-[11px] font-bold text-slate-500">
                        {rec.topic}
                      </span>
                    </div>
                    <h3 className="font-extrabold text-sm text-slate-900">{rec.title}</h3>
                    <p className="text-xs text-slate-600 leading-relaxed">{rec.whyHighYield}</p>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setPrompt(rec.draftPrompt)
                      setGenType(rec.assetType)
                      setGenTopic(rec.topic)
                      handleGenerate(rec.draftPrompt, rec.assetType, rec.topic)
                    }}
                    disabled={generating}
                    className="self-start inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition-colors cursor-pointer disabled:opacity-60"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                    <span>Generate This Sheet</span>
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* 2. Prompt-to-Visual Generator */}
        <section className="bg-white rounded-2xl border border-slate-200 shadow-xs p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-extrabold text-slate-900">
                Create Table or Flowchart with AI
              </h2>
              <p className="text-xs text-slate-500">
                Describe what you want (e.g., &ldquo;Comparative matrix of Saline, Alkali &amp; Saline-Alkali soils with EC, pH, ESP and gypsum requirement&rdquo;).
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setDraft(emptyTableDraft(genTopic || defaultTopic))}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-bold border border-slate-200 hover:bg-slate-50 text-slate-700 cursor-pointer"
              >
                <Table2 className="w-3.5 h-3.5" />
                <span>+ Blank Table</span>
              </button>
              <button
                type="button"
                onClick={() => setDraft(emptyFlowchartDraft(genTopic || defaultTopic))}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-bold border border-slate-200 hover:bg-slate-50 text-slate-700 cursor-pointer"
              >
                <GitBranch className="w-3.5 h-3.5" />
                <span>+ Blank Flowchart</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="md:col-span-2">
              <textarea
                rows={3}
                value={prompt}
                onChange={e => setPrompt(e.target.value)}
                placeholder="Describe the table, comparison chart, threshold matrix, or step-by-step Mermaid flowchart to build..."
                className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
              />
            </div>
            <div className="space-y-2.5">
              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                  Format
                </label>
                <select
                  value={genType}
                  onChange={e => setGenType(e.target.value as typeof genType)}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold bg-white"
                >
                  <option value="AUTO">Auto-Pick Best Format</option>
                  <option value="TABLE">Quick Table</option>
                  <option value="COMPARISON">Comparison Matrix</option>
                  <option value="MATRIX">Threshold / Lookup Matrix</option>
                  <option value="FLOWCHART">Mermaid Flowchart</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                  Chapter Topic
                </label>
                <input
                  list="canonical-chapter-topics"
                  value={genTopic}
                  onChange={e => setGenTopic(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold"
                  placeholder="Topic name..."
                />
                <datalist id="canonical-chapter-topics">
                  {topics.map(t => (
                    <option key={t} value={t} />
                  ))}
                </datalist>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => handleGenerate()}
              disabled={generating}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold shadow-xs transition-colors cursor-pointer disabled:opacity-60"
            >
              {generating ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Drafting Visual Asset...</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  <span>Generate Draft</span>
                </>
              )}
            </button>

            {saveMessage && (
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-1.5 rounded-xl">
                <CheckCircle2 className="w-4 h-4" />
                {saveMessage}
              </span>
            )}
          </div>

          {genError && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-700 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{genError}</span>
            </div>
          )}
        </section>

        {/* 3. Live Draft Editor + Preview */}
        {draft && (
          <section className="bg-white rounded-2xl border-2 border-emerald-400 shadow-sm p-5 sm:p-6 space-y-5">
            <div className="flex items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <span className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-700">
                  {draft.id ? `Editing Sheet #${draft.id}` : 'New Draft Preview & Editor'}
                </span>
                <h2 className="text-lg font-extrabold text-slate-900">
                  Review, Tweak & Publish
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setDraft(null)}
                className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                title="Discard draft"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <div className="md:col-span-2">
                <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                  Title
                </label>
                <input
                  value={draft.title}
                  onChange={e => setDraft({ ...draft, title: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-bold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                  Topic
                </label>
                <input
                  value={draft.topic}
                  onChange={e => setDraft({ ...draft, topic: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                  Type
                </label>
                <select
                  value={draft.assetType}
                  onChange={e => {
                    const nextType = e.target.value as DraftAsset['assetType']
                    if (nextType === 'FLOWCHART' && draft.assetType !== 'FLOWCHART') {
                      setDraft({
                        ...draft,
                        assetType: 'FLOWCHART',
                        content: emptyFlowchartDraft(draft.topic).content,
                      })
                    } else if (nextType !== 'FLOWCHART' && draft.assetType === 'FLOWCHART') {
                      setDraft({
                        ...draft,
                        assetType: nextType,
                        content: emptyTableDraft(draft.topic).content,
                      })
                    } else {
                      setDraft({ ...draft, assetType: nextType })
                    }
                  }}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-bold bg-white"
                >
                  <option value="TABLE">TABLE</option>
                  <option value="COMPARISON">COMPARISON</option>
                  <option value="MATRIX">MATRIX</option>
                  <option value="FLOWCHART">FLOWCHART</option>
                </select>
              </div>
              <div className="md:col-span-2">
                <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                  Subtitle (1 concise line)
                </label>
                <input
                  value={draft.subtitle}
                  onChange={e => setDraft({ ...draft, subtitle: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                  Keywords (used for ⚡ Drill 10 MCQs)
                </label>
                <input
                  value={draft.keywordsText}
                  onChange={e => setDraft({ ...draft, keywordsText: e.target.value })}
                  placeholder="EC, SAR, ESP, Gypsum..."
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                />
              </div>
            </div>

            {/* Structured Table Grid Editor */}
            {isDraftTable && draftTableContent && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-extrabold uppercase tracking-wider text-slate-600">
                      Table Cells Editor
                    </span>
                    <span className="text-[11px] font-medium text-slate-400">
                      Drag grip handles to reorder rows &amp; columns
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setDraft({
                          ...draft,
                          content: {
                            ...draftTableContent,
                            columns: [
                              ...(draftTableContent.columns || []),
                              `Col ${(draftTableContent.columns?.length || 0) + 1}`,
                            ],
                            rows: (draftTableContent.rows || []).map(r => [...r, '']),
                          },
                        })
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-bold cursor-pointer"
                    >
                      <Plus className="w-3 h-3" /> Column
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setDraft({
                          ...draft,
                          content: {
                            ...draftTableContent,
                            rows: [
                              ...(draftTableContent.rows || []),
                              Array((draftTableContent.columns || []).length).fill(''),
                            ],
                          },
                        })
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-bold cursor-pointer"
                    >
                      <Plus className="w-3 h-3" /> Row
                    </button>
                  </div>
                </div>

                <div className="overflow-x-auto border border-slate-200 rounded-xl">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-100">
                      <tr>
                        <th className="w-8 px-1.5 text-center text-[10px] font-bold uppercase text-slate-400">
                          Move
                        </th>
                        {(draftTableContent.columns || []).map((col, cIdx) => {
                          const isColDragging = dragColIdx === cIdx
                          const isColDropTarget = dropColIdx === cIdx && dragColIdx !== null && dragColIdx !== cIdx
                          return (
                            <th
                              key={cIdx}
                              onDragOver={e => {
                                if (dragColIdx === null) return
                                e.preventDefault()
                                e.dataTransfer.dropEffect = 'move'
                                if (dropColIdx !== cIdx) setDropColIdx(cIdx)
                              }}
                              onDrop={e => {
                                if (dragColIdx === null) return
                                e.preventDefault()
                                reorderTableColumn(dragColIdx, cIdx)
                                setDragColIdx(null)
                                setDropColIdx(null)
                              }}
                              className={`p-1.5 min-w-[140px] transition-colors ${
                                isColDragging ? 'opacity-40' : ''
                              } ${isColDropTarget ? 'bg-emerald-100/80 ring-2 ring-inset ring-emerald-500' : ''}`}
                            >
                              <div className="flex items-center justify-between gap-1 mb-1">
                                <div
                                  draggable
                                  onDragStart={e => {
                                    setDragRowIdx(null)
                                    setDropRowIdx(null)
                                    setDragColIdx(cIdx)
                                    e.dataTransfer.effectAllowed = 'move'
                                    e.dataTransfer.setData('text/plain', `col:${cIdx}`)
                                  }}
                                  onDragEnd={() => {
                                    setDragColIdx(null)
                                    setDropColIdx(null)
                                  }}
                                  className="flex-1 flex items-center justify-center py-0.5 rounded bg-slate-200/70 hover:bg-emerald-100 text-slate-500 hover:text-emerald-700 cursor-grab active:cursor-grabbing select-none"
                                  title="Drag to reorder column"
                                >
                                  <GripHorizontal className="w-3.5 h-3.5" />
                                </div>
                                {(draftTableContent.columns || []).length > 1 && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const nextCols = (draftTableContent.columns || []).filter(
                                        (_, idx) => idx !== cIdx
                                      )
                                      const nextRows = (draftTableContent.rows || []).map(r =>
                                        r.filter((_, idx) => idx !== cIdx)
                                      )
                                      setDraft({
                                        ...draft,
                                        content: {
                                          ...draftTableContent,
                                          columns: nextCols,
                                          rows: nextRows,
                                        },
                                      })
                                    }}
                                    className="p-0.5 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                                    title="Delete column"
                                  >
                                    <X className="w-3 h-3" />
                                  </button>
                                )}
                              </div>
                              <input
                                value={col}
                                onChange={e => {
                                  const nextCols = [...(draftTableContent.columns || [])]
                                  nextCols[cIdx] = e.target.value
                                  setDraft({
                                    ...draft,
                                    content: { ...draftTableContent, columns: nextCols },
                                  })
                                }}
                                className="w-full px-2 py-1 rounded border border-slate-300 bg-white font-bold"
                              />
                            </th>
                          )
                        })}
                        <th className="w-8" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(draftTableContent.rows || []).map((row, rIdx) => {
                        const isRowDragging = dragRowIdx === rIdx
                        const isRowDropTarget = dropRowIdx === rIdx && dragRowIdx !== null && dragRowIdx !== rIdx
                        return (
                          <tr
                            key={rIdx}
                            onDragOver={e => {
                              if (dragRowIdx === null) return
                              e.preventDefault()
                              e.dataTransfer.dropEffect = 'move'
                              if (dropRowIdx !== rIdx) setDropRowIdx(rIdx)
                            }}
                            onDrop={e => {
                              if (dragRowIdx === null) return
                              e.preventDefault()
                              reorderTableRow(dragRowIdx, rIdx)
                              setDragRowIdx(null)
                              setDropRowIdx(null)
                            }}
                            className={`transition-colors ${
                              isRowDragging ? 'opacity-40 bg-slate-50' : ''
                            } ${isRowDropTarget ? 'bg-emerald-50 ring-2 ring-inset ring-emerald-500' : ''}`}
                          >
                            <td className="p-1 text-center">
                              <div
                                draggable
                                onDragStart={e => {
                                  setDragColIdx(null)
                                  setDropColIdx(null)
                                  setDragRowIdx(rIdx)
                                  e.dataTransfer.effectAllowed = 'move'
                                  e.dataTransfer.setData('text/plain', `row:${rIdx}`)
                                }}
                                onDragEnd={() => {
                                  setDragRowIdx(null)
                                  setDropRowIdx(null)
                                }}
                                className="inline-flex items-center justify-center p-1 rounded text-slate-400 hover:text-emerald-700 hover:bg-emerald-50 cursor-grab active:cursor-grabbing select-none"
                                title="Drag to reorder row"
                              >
                                <GripVertical className="w-4 h-4" />
                              </div>
                            </td>
                            {row.map((cell, cIdx) => {
                              const isColHighlight =
                                dropColIdx === cIdx && dragColIdx !== null && dragColIdx !== cIdx
                              return (
                                <td
                                  key={cIdx}
                                  onDragOver={e => {
                                    if (dragColIdx === null) return
                                    e.preventDefault()
                                    e.dataTransfer.dropEffect = 'move'
                                    if (dropColIdx !== cIdx) setDropColIdx(cIdx)
                                  }}
                                  onDrop={e => {
                                    if (dragColIdx === null) return
                                    e.preventDefault()
                                    reorderTableColumn(dragColIdx, cIdx)
                                    setDragColIdx(null)
                                    setDropColIdx(null)
                                  }}
                                  className={`p-1.5 min-w-[140px] ${
                                    isColHighlight ? 'bg-emerald-50/70' : ''
                                  }`}
                                >
                                  <input
                                    value={cell}
                                    onChange={e => {
                                      const nextRows = (draftTableContent.rows || []).map(r => [...r])
                                      nextRows[rIdx][cIdx] = e.target.value
                                      setDraft({
                                        ...draft,
                                        content: { ...draftTableContent, rows: nextRows },
                                      })
                                    }}
                                    className="w-full px-2 py-1 rounded border border-slate-200"
                                  />
                                </td>
                              )
                            })}
                            <td className="p-1 text-center">
                              <button
                                type="button"
                                onClick={() => {
                                  const nextRows = (draftTableContent.rows || []).filter(
                                    (_, idx) => idx !== rIdx
                                  )
                                  setDraft({
                                    ...draft,
                                    content: { ...draftTableContent, rows: nextRows },
                                  })
                                }}
                                className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                                title="Delete row"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                      Key Takeaway (Optional)
                    </label>
                    <input
                      value={draftTableContent.keyTakeaway || ''}
                      onChange={e =>
                        setDraft({
                          ...draft,
                          content: { ...draftTableContent, keyTakeaway: e.target.value },
                        })
                      }
                      className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                      Brief Footnote / Units (Optional)
                    </label>
                    <input
                      value={draftTableContent.notes || ''}
                      onChange={e =>
                        setDraft({
                          ...draft,
                          content: { ...draftTableContent, notes: e.target.value },
                        })
                      }
                      className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Mermaid Flowchart Editor */}
            {!isDraftTable && draftFlowContent && (
              <div className="space-y-3">
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                    Mermaid Diagram Syntax
                  </label>
                  <textarea
                    rows={8}
                    value={draftFlowContent.mermaidCode || ''}
                    onChange={e =>
                      setDraft({
                        ...draft,
                        content: { ...draftFlowContent, mermaidCode: e.target.value },
                      })
                    }
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs font-mono bg-slate-50 focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
                  />
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                      Key Takeaway (Optional)
                    </label>
                    <input
                      value={draftFlowContent.keyTakeaway || ''}
                      onChange={e =>
                        setDraft({
                          ...draft,
                          content: { ...draftFlowContent, keyTakeaway: e.target.value },
                        })
                      }
                      className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                      Legend / Abbreviations (Optional)
                    </label>
                    <input
                      value={draftFlowContent.legend || ''}
                      onChange={e =>
                        setDraft({
                          ...draft,
                          content: { ...draftFlowContent, legend: e.target.value },
                        })
                      }
                      className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Live Student Preview */}
            <div className="space-y-2 pt-2">
              <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                Live Student View (test Blur Answers &amp; Mermaid zoom here)
              </div>
              <RevisionAssetCard
                asset={{
                  id: draft.id || 0,
                  chapterId: chapter.id,
                  topic: draft.topic || defaultTopic,
                  title: draft.title || 'Untitled Sheet',
                  subtitle: draft.subtitle || null,
                  assetType: draft.assetType,
                  content: draft.content,
                  keywords: draft.keywordsText
                    .split(',')
                    .map(k => k.trim())
                    .filter(Boolean),
                  sortOrder: 0,
                }}
                chapterId={chapter.id}
                isAdminPreview={true}
              />
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => handleSaveDraft(false)}
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer disabled:opacity-60"
              >
                <Save className="w-3.5 h-3.5" />
                <span>Save as Draft</span>
              </button>
              <button
                type="button"
                onClick={() => handleSaveDraft(true)}
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold shadow-xs cursor-pointer disabled:opacity-60"
              >
                {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                <span>Save &amp; Publish</span>
              </button>
            </div>
          </section>
        )}

        {/* 4. Existing Chapter Assets List */}
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-extrabold text-slate-900">
              Chapter Quick Revision Sheets ({assets.length})
            </h2>
          </div>

          {assets.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-sm text-slate-500">
              No quick revision tables or flowcharts yet. Use the AI Recommender or Prompt builder above!
            </div>
          ) : (
            <div className="space-y-5">
              {assets.map((asset, idx) => (
                <div key={asset.id} className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 px-2">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => moveAsset(idx, -1)}
                        disabled={idx === 0}
                        className="p-1.5 rounded-lg bg-white border border-slate-200 text-slate-600 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                        title="Move Up"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => moveAsset(idx, 1)}
                        disabled={idx === assets.length - 1}
                        className="p-1.5 rounded-lg bg-white border border-slate-200 text-slate-600 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                        title="Move Down"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => togglePublish(asset)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold border cursor-pointer ${
                          asset.isPublished
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-amber-50 text-amber-800 border-amber-200'
                        }`}
                      >
                        {asset.isPublished ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                        <span>{asset.isPublished ? 'Published' : 'Draft'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => startEditAsset(asset)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>Edit</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteAsset(asset.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold bg-white border border-rose-200 text-rose-600 hover:bg-rose-50 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete</span>
                      </button>
                    </div>
                  </div>

                  <RevisionAssetCard
                    asset={asset}
                    chapterId={chapter.id}
                    showDraftBadge={true}
                    isAdminPreview={true}
                  />
                </div>
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  )
}
