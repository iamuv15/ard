'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Plus, Trash2, FileText, Loader2, ArrowLeft } from 'lucide-react'
import type { FactSheetRecord } from '@/lib/factSheetTypes'

interface Props {
  initialSheets: FactSheetRecord[]
  chapters: Array<{ id: number; name: string }>
}

export function FactSheetHubClient({ initialSheets, chapters }: Props) {
  const router = useRouter()
  const [sheets, setSheets] = useState(initialSheets)
  const [creating, setCreating] = useState(false)
  const [newTitle, setNewTitle] = useState('')
  const [newChapterId, setNewChapterId] = useState<string>('')

  const handleCreate = async () => {
    setCreating(true)
    try {
      const res = await fetch('/api/admin/fact-sheets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: newTitle.trim() || 'Untitled Fact Sheet',
          chapterId: newChapterId ? Number(newChapterId) : null,
        }),
      })
      const data = await res.json()
      if (!res.ok || !data.sheet) throw new Error(data.error || 'Failed to create')
      router.push(`/admin/fact-sheets/${data.sheet.id}`)
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Failed to create fact sheet')
      setCreating(false)
    }
  }

  const handleDelete = async (id: number) => {
    if (!confirm('Delete this fact sheet permanently?')) return
    try {
      const res = await fetch(`/api/admin/fact-sheets/${id}`, { method: 'DELETE' })
      if (!res.ok) throw new Error('Delete failed')
      setSheets((prev) => prev.filter((s) => s.id !== id))
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Failed to delete')
    }
  }

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-900 text-gray-900 dark:text-gray-100 p-6 sm:p-8">
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Link
              href="/admin"
              className="p-2 rounded-lg hover:bg-gray-200 dark:hover:bg-gray-800 text-gray-500 transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <div>
              <h1 className="text-2xl font-bold tracking-tight">Quick Revision Fact Sheets</h1>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                Admin-only • OCR screenshots into compact definition lists + tables, paste images with Ctrl+V, auto YouTube links, export PDF.
              </p>
            </div>
          </div>
        </div>

        {/* Create Bar */}
        <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-4 flex flex-col sm:flex-row gap-2.5">
          <input
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void handleCreate()
            }}
            placeholder="New sheet title (e.g. Farming Systems Definitions)…"
            className="flex-1 text-sm px-3 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900 outline-none focus:ring-1 focus:ring-emerald-500"
          />
          <select
            value={newChapterId}
            onChange={(e) => setNewChapterId(e.target.value)}
            className="text-sm px-3 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900"
          >
            <option value="">No chapter</option>
            {chapters.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={creating}
            onClick={handleCreate}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg text-sm font-semibold bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white whitespace-nowrap"
          >
            {creating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
            New Fact Sheet
          </button>
        </div>

        {/* List */}
        {sheets.length === 0 ? (
          <div className="bg-white dark:bg-gray-800 rounded-xl border border-dashed border-gray-300 dark:border-gray-700 p-10 text-center text-sm text-gray-500">
            No fact sheets yet. Create one above to upload your note screenshots.
          </div>
        ) : (
          <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 divide-y divide-gray-100 dark:divide-gray-700">
            {sheets.map((sheet) => {
              const blockCount = Array.isArray(sheet.blocksJson) ? sheet.blocksJson.length : 0
              const itemCount = Array.isArray(sheet.blocksJson)
                ? sheet.blocksJson.reduce(
                    (acc, b) => acc + (b.type === 'bullet_list' ? b.items.length : 1),
                    0
                  )
                : 0
              return (
                <div
                  key={sheet.id}
                  className="flex items-center justify-between gap-4 px-4 py-3 hover:bg-gray-50 dark:hover:bg-gray-700/30 transition-colors"
                >
                  <Link
                    href={`/admin/fact-sheets/${sheet.id}`}
                    className="flex items-center gap-3 min-w-0 flex-1"
                  >
                    <FileText className="w-4 h-4 text-emerald-600 shrink-0" />
                    <div className="min-w-0">
                      <div className="font-semibold text-sm truncate">{sheet.title}</div>
                      <div className="text-[11px] text-gray-500 flex items-center gap-2">
                        {sheet.chapter?.name && <span>{sheet.chapter.name} •</span>}
                        <span>
                          {itemCount} item{itemCount === 1 ? '' : 's'} ({blockCount} block
                          {blockCount === 1 ? '' : 's'})
                        </span>
                      </div>
                    </div>
                  </Link>
                  <button
                    type="button"
                    onClick={() => handleDelete(sheet.id)}
                    className="p-1.5 rounded hover:bg-red-50 dark:hover:bg-red-900/30 text-gray-400 hover:text-red-500 transition-colors"
                    title="Delete fact sheet"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
