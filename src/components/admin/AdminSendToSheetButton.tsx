'use client'

import { useEffect, useState } from 'react'
import { Table2, Loader2, X, Sparkles, CheckCircle2, AlertCircle } from 'lucide-react'
import { RevisionAssetCard, type RevisionAssetItem } from '@/components/revision/RevisionAssetCard'

export function AdminSendToSheetButton({ questionId }: { questionId: number }) {
  const [isAdmin, setIsAdmin] = useState(false)
  const [open, setOpen] = useState(false)
  const [loadingContext, setLoadingContext] = useState(false)

  const [chapterId, setChapterId] = useState<number | null>(null)
  const [chapterName, setChapterName] = useState('')
  const [sheets, setSheets] = useState<RevisionAssetItem[]>([])
  const [selectedSheetId, setSelectedSheetId] = useState<string>('NEW')
  const [noteInput, setNoteInput] = useState('')

  const [merging, setMerging] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [changeSummary, setChangeSummary] = useState<string | null>(null)
  const [previewDraft, setPreviewDraft] = useState<RevisionAssetItem | null>(null)
  const [savedOk, setSavedOk] = useState(false)

  useEffect(() => {
    fetch('/ard/api/auth/me')
      .then(res => res.json())
      .then(data => {
        if (data?.isAdmin) setIsAdmin(true)
      })
      .catch(() => {})
  }, [])

  if (!isAdmin) return null

  const openModal = async () => {
    setOpen(true)
    setLoadingContext(true)
    setError(null)
    setPreviewDraft(null)
    setChangeSummary(null)
    setSavedOk(false)

    try {
      const res = await fetch(`/ard/api/admin/questions/${questionId}/revision-context`)
      const data = await res.json()
      if (!res.ok) {
        setError(data.error || 'Could not load chapter sheets.')
        return
      }
      setChapterId(data.chapterId)
      setChapterName(data.chapterName || '')
      const loadedSheets: RevisionAssetItem[] = Array.isArray(data.sheets) ? data.sheets : []
      setSheets(loadedSheets)
      if (loadedSheets.length > 0) {
        setSelectedSheetId(String(loadedSheets[0].id))
      } else {
        setSelectedSheetId('NEW')
      }

      const prefill = [
        `Fact from Q#${questionId}: ${data.questionText}`,
        `Correct Answer: ${data.correctOptionText}`,
        data.explanation ? `Key Detail: ${String(data.explanation).slice(0, 350)}` : '',
      ]
        .filter(Boolean)
        .join('\n')
      setNoteInput(prefill)
    } catch {
      setError('Failed to load question revision context.')
    } finally {
      setLoadingContext(false)
    }
  }

  const handlePreviewMerge = async () => {
    if (!chapterId || !noteInput.trim()) return
    setMerging(true)
    setError(null)
    setSavedOk(false)
    setPreviewDraft(null)

    try {
      if (selectedSheetId === 'NEW') {
        const res = await fetch(`/ard/api/admin/chapters/${chapterId}/revision/generate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            prompt: `Create a crisp Quick Revision sheet incorporating this key exam fact:\n${noteInput.trim()}`,
            assetType: 'AUTO',
          }),
        })
        const data = await res.json()
        if (!res.ok || !data.draft) {
          setError(data.error || 'Failed to draft new sheet.')
          return
        }
        setPreviewDraft({
          id: 0,
          chapterId,
          topic: data.draft.topic || 'General',
          title: data.draft.title || 'New Revision Sheet',
          subtitle: data.draft.subtitle || null,
          assetType: data.draft.assetType || 'TABLE',
          content: data.draft.content || {},
          keywords: Array.isArray(data.draft.keywords) ? data.draft.keywords : [],
          sortOrder: sheets.length,
          isPublished: true,
        })
        setChangeSummary('Generated new summary sheet preview.')
      } else {
        const target = sheets.find(s => String(s.id) === selectedSheetId)
        if (!target) {
          setError('Selected sheet not found.')
          return
        }

        const res = await fetch(`/ard/api/admin/chapters/${chapterId}/revision/refine`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode: 'INSTRUCTION',
            lockStructure: true,
            draft: {
              title: target.title,
              subtitle: target.subtitle,
              topic: target.topic,
              assetType: target.assetType,
              keywords: target.keywords,
              content: target.content,
            },
            instruction: `Insert/update this important quiz fact cleanly into the sheet (highlight critical keywords in **bold**, keeping existing rows/columns intact):\n${noteInput.trim()}`,
          }),
        })
        const data = await res.json()
        if (!res.ok || !data.draft) {
          setError(data.error || 'Failed to merge into sheet.')
          return
        }
        setPreviewDraft({
          ...target,
          title: data.draft.title || target.title,
          subtitle: data.draft.subtitle ?? target.subtitle,
          topic: data.draft.topic || target.topic,
          assetType: data.draft.assetType || target.assetType,
          keywords: Array.isArray(data.draft.keywords) ? data.draft.keywords : target.keywords,
          content: data.draft.content || target.content,
        })
        setChangeSummary(data.changeSummary || 'Merged quiz fact into sheet.')
      }
    } catch {
      setError('Network error during AI merge.')
    } finally {
      setMerging(false)
    }
  }

  const handleConfirmSave = async () => {
    if (!chapterId || !previewDraft) return
    setSaving(true)
    setError(null)
    try {
      const isNew = selectedSheetId === 'NEW' || previewDraft.id === 0
      const res = await fetch(`/ard/api/chapters/${chapterId}/revision`, {
        method: isNew ? 'POST' : 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(isNew ? {} : { id: previewDraft.id }),
          topic: previewDraft.topic,
          title: previewDraft.title,
          subtitle: previewDraft.subtitle,
          assetType: previewDraft.assetType,
          content: previewDraft.content,
          keywords: previewDraft.keywords,
          isPublished: true,
        }),
      })
      if (!res.ok) {
        const data = await res.json()
        setError(data.error || 'Failed to save updated sheet.')
        return
      }
      setSavedOk(true)
    } catch {
      setError('Network error saving sheet.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={openModal}
        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100 transition-colors cursor-pointer"
        title="Admin: Add important info from this question into a Quick Revision Summary Sheet"
      >
        <Table2 className="w-3.5 h-3.5" />
        <span>To Sheet</span>
      </button>

      {open && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-3xl w-full max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
              <div>
                <span className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-700">
                  Admin Quick Update • {chapterName || 'Summary Sheet'}
                </span>
                <h3 className="text-base font-extrabold text-slate-900">
                  Add Question Insight to Summary Sheet
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              {loadingContext ? (
                <div className="py-10 flex items-center justify-center gap-2 text-xs font-bold text-slate-500">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Loading chapter summary sheets...</span>
                </div>
              ) : (
                <>
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                      Target Summary Sheet
                    </label>
                    <select
                      value={selectedSheetId}
                      onChange={e => {
                        setSelectedSheetId(e.target.value)
                        setPreviewDraft(null)
                        setSavedOk(false)
                      }}
                      className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold bg-white"
                    >
                      {sheets.map(s => (
                        <option key={s.id} value={String(s.id)}>
                          [{s.assetType}] {s.title} ({s.topic})
                        </option>
                      ))}
                      <option value="NEW">+ Create New Summary Sheet in {chapterName}</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                      Important Info to Insert / Update (Edit to focus on specific keywords)
                    </label>
                    <textarea
                      rows={4}
                      value={noteInput}
                      onChange={e => setNoteInput(e.target.value)}
                      className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs leading-relaxed focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
                    />
                  </div>

                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={handlePreviewMerge}
                      disabled={merging || !noteInput.trim()}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-extrabold cursor-pointer disabled:opacity-50"
                    >
                      {merging ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>Merging with AI...</span>
                        </>
                      ) : (
                        <>
                          <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                          <span>Preview Merge into Sheet</span>
                        </>
                      )}
                    </button>
                  </div>

                  {error && (
                    <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-700 flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span>{error}</span>
                    </div>
                  )}

                  {changeSummary && (
                    <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800 flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      <span>{changeSummary}</span>
                    </div>
                  )}

                  {previewDraft && chapterId && (
                    <div className="space-y-3 pt-1">
                      <RevisionAssetCard
                        asset={previewDraft}
                        chapterId={chapterId}
                        isAdminPreview={true}
                      />

                      <div className="flex items-center justify-end gap-2">
                        {savedOk ? (
                          <span className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-100 text-emerald-800 text-xs font-extrabold">
                            <CheckCircle2 className="w-4 h-4" />
                            <span>Saved &amp; Published to Summary Sheet!</span>
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={handleConfirmSave}
                            disabled={saving}
                            className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold cursor-pointer disabled:opacity-50"
                          >
                            {saving ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <CheckCircle2 className="w-3.5 h-3.5" />
                            )}
                            <span>Confirm &amp; Save Sheet</span>
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  )
}
