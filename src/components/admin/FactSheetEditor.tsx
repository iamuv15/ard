'use client'

import React, { useState, useEffect, useRef, useCallback } from 'react'
import Link from 'next/link'
import {
  ArrowLeft,
  Sparkles,
  Image as ImageIcon,
  PlayCircle,
  Printer,
  Upload,
  Plus,
  Trash2,
  X,
  Check,
  Loader2,
  Table2,
  List,
  Pencil,
  AlertTriangle,
} from 'lucide-react'
import {
  buildYouTubeSearchUrl,
  makeFactSheetId,
  type FactSheetBlock,
  type FactSheetItem,
  type FactSheetRecord,
} from '@/lib/factSheetTypes'

interface Props {
  initialSheet: FactSheetRecord
  chapters: Array<{ id: number; name: string }>
}

/** Renders inline **bold** segments cleanly without extra paragraph margins. */
function RichInline({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*]+\*\*)/g)
  return (
    <>
      {parts.map((part, i) => {
        if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
          return (
            <strong key={i} className="font-semibold text-gray-900 dark:text-white print:text-black">
              {part.slice(2, -2)}
            </strong>
          )
        }
        return <React.Fragment key={i}>{part}</React.Fragment>
      })}
    </>
  )
}

/** Extract an image URL or base64 data URI from a drag event (supports Google Images). */
function extractImageUrlFromDrop(dt: DataTransfer): string | null {
  const html = dt.getData('text/html')
  if (html) {
    const match = html.match(/<img[^>]+src=["']([^"']+)["']/i)
    if (match?.[1]) {
      return match[1].replace(/&amp;/g, '&')
    }
  }
  const uriList = dt.getData('text/uri-list')
  if (uriList) {
    const first = uriList
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith('#'))
    if (first && (first.startsWith('http://') || first.startsWith('https://') || first.startsWith('data:image/'))) {
      return first
    }
  }
  const plain = dt.getData('text/plain')?.trim()
  if (plain && (plain.startsWith('http://') || plain.startsWith('https://') || plain.startsWith('data:image/'))) {
    return plain
  }
  return null
}

function fileToBase64(file: File): Promise<{ mimeType: string; imageBase64: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = String(reader.result || '')
      resolve({ mimeType: file.type || 'image/jpeg', imageBase64: result })
    }
    reader.onerror = () => reject(new Error('Failed to read image file'))
    reader.readAsDataURL(file)
  })
}

export function FactSheetEditor({ initialSheet, chapters }: Props) {
  const [title, setTitle] = useState(initialSheet.title)
  const [chapterId, setChapterId] = useState<number | null>(initialSheet.chapterId)
  const [ytSuffix, setYtSuffix] = useState(initialSheet.ytSuffix || 'agriculture explained')
  const [blocks, setBlocks] = useState<FactSheetBlock[]>(
    Array.isArray(initialSheet.blocksJson) ? initialSheet.blocksJson : []
  )

  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [toast, setToast] = useState<{ type: 'error' | 'warn' | 'ok'; msg: string } | null>(null)

  // OCR modal / panel state
  const [showOcrPanel, setShowOcrPanel] = useState(
    !Array.isArray(initialSheet.blocksJson) || initialSheet.blocksJson.length === 0
  )
  const [ocrFiles, setOcrFiles] = useState<Array<{ id: string; file: File; preview: string }>>([])
  const [ocrText, setOcrText] = useState('')
  const [extracting, setExtracting] = useState(false)
  const ocrInputRef = useRef<HTMLInputElement>(null)

  // Per-item interaction state
  const [armedItemId, setArmedItemId] = useState<string | null>(null) // ready for Ctrl+V image paste
  const [dragOverItemId, setDragOverItemId] = useState<string | null>(null)
  const [uploadingItemId, setUploadingItemId] = useState<string | null>(null)
  const [simplifyingItemId, setSimplifyingItemId] = useState<string | null>(null)
  const [editingItemId, setEditingItemId] = useState<string | null>(null)
  const itemFileInputRef = useRef<HTMLInputElement>(null)
  const fileTargetRef = useRef<{ blockId: string; itemId: string } | null>(null)

  const didMountRef = useRef(false)
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const showToast = useCallback((type: 'error' | 'warn' | 'ok', msg: string) => {
    setToast({ type, msg })
    setTimeout(() => {
      setToast((prev) => (prev?.msg === msg ? null : prev))
    }, 4500)
  }, [])

  // Auto-save debounced
  useEffect(() => {
    if (!didMountRef.current) {
      didMountRef.current = true
      return
    }
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    setSaveState('saving')
    saveTimerRef.current = setTimeout(async () => {
      try {
        const res = await fetch(`/api/admin/fact-sheets/${initialSheet.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title,
            chapterId,
            ytSuffix,
            blocksJson: blocks,
          }),
        })
        if (!res.ok) throw new Error('Save failed')
        setSaveState('saved')
      } catch {
        setSaveState('error')
      }
    }, 700)

    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    }
  }, [title, chapterId, ytSuffix, blocks, initialSheet.id])

  const updateItem = useCallback(
    (blockId: string, itemId: string, patch: Partial<FactSheetItem>) => {
      setBlocks((prev) =>
        prev.map((block) => {
          if (block.id !== blockId || block.type !== 'bullet_list') return block
          return {
            ...block,
            items: block.items.map((item) =>
              item.id === itemId ? { ...item, ...patch } : item
            ),
          }
        })
      )
    },
    []
  )

  const ingestImageForItem = useCallback(
    async (
      blockId: string,
      itemId: string,
      payload: { file?: File; imageUrl?: string }
    ) => {
      setUploadingItemId(itemId)
      try {
        let res: Response
        if (payload.file) {
          const fd = new FormData()
          fd.append('file', payload.file)
          res = await fetch('/api/admin/fact-sheets/upload-image', {
            method: 'POST',
            body: fd,
          })
        } else if (payload.imageUrl) {
          res = await fetch('/api/admin/fact-sheets/upload-image', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ imageUrl: payload.imageUrl }),
          })
        } else {
          return
        }

        const data = await res.json()
        if (!res.ok || !data.url) {
          showToast('error', data.error || 'Could not attach image.')
          return
        }

        updateItem(blockId, itemId, { imageUrl: data.url })
        setArmedItemId(null)
        if (data.isLikelyThumbnail) {
          showToast(
            'warn',
            'Image attached — it looks small/low-res (likely a thumbnail). Click the full image preview and Copy Image → Ctrl+V for sharper quality.'
          )
        } else {
          showToast('ok', 'Image attached & saved.')
        }
      } catch (err) {
        showToast('error', err instanceof Error ? err.message : 'Image upload failed.')
      } finally {
        setUploadingItemId(null)
      }
    },
    [updateItem, showToast]
  )

  // Global Ctrl+V handler:
  // - If an item row is armed → attach pasted image directly to that definition!
  // - Else if OCR panel is open → add pasted screenshot to OCR queue!
  useEffect(() => {
    const handlePaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null
      const isTextInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)

      const items = Array.from(e.clipboardData?.items || [])
      const imageItem = items.find((i) => i.type.startsWith('image/'))

      if (armedItemId && imageItem) {
        e.preventDefault()
        const file = imageItem.getAsFile()
        if (!file) return
        for (const block of blocks) {
          if (block.type === 'bullet_list' && block.items.some((it) => it.id === armedItemId)) {
            void ingestImageForItem(block.id, armedItemId, { file })
            return
          }
        }
      }

      if (showOcrPanel && imageItem && !isTextInput) {
        e.preventDefault()
        const file = imageItem.getAsFile()
        if (!file) return
        setOcrFiles((prev) => [
          ...prev,
          { id: makeFactSheetId('ocr'), file, preview: URL.createObjectURL(file) },
        ])
        showToast('ok', 'Screenshot pasted into OCR queue.')
      }
    }

    window.addEventListener('paste', handlePaste)
    return () => window.removeEventListener('paste', handlePaste)
  }, [armedItemId, showOcrPanel, blocks, ingestImageForItem, showToast])

  const handleOcrFilesAdded = (files: FileList | File[]) => {
    const valid = Array.from(files).filter((f) => f.type.startsWith('image/'))
    if (valid.length === 0) return
    setOcrFiles((prev) => [
      ...prev,
      ...valid.map((file) => ({
        id: makeFactSheetId('ocr'),
        file,
        preview: URL.createObjectURL(file),
      })),
    ])
  }

  const handleExtractOcr = async () => {
    if (ocrFiles.length === 0 && !ocrText.trim()) {
      showToast('error', 'Add at least one screenshot or paste text first.')
      return
    }
    setExtracting(true)
    try {
      const encoded = await Promise.all(ocrFiles.map((f) => fileToBase64(f.file)))
      const res = await fetch('/api/admin/fact-sheets/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          images: encoded,
          rawText: ocrText.trim(),
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        throw new Error(data.error || 'Extraction failed')
      }

      const newBlocks: FactSheetBlock[] = Array.isArray(data.blocks) ? data.blocks : []
      if (newBlocks.length === 0) {
        showToast('warn', 'No definitions detected. Try a clearer screenshot.')
        return
      }

      setBlocks((prev) => [...prev, ...newBlocks])
      if (
        (title === 'Untitled Fact Sheet' || !title.trim()) &&
        typeof data.title === 'string' &&
        data.title.trim()
      ) {
        setTitle(data.title.trim())
      }
      setOcrFiles([])
      setOcrText('')
      setShowOcrPanel(false)
      showToast('ok', `Extracted ${newBlocks.length} block(s) into your fact sheet.`)
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'OCR failed.')
    } finally {
      setExtracting(false)
    }
  }

  const handleSimplifyItem = async (blockId: string, item: FactSheetItem) => {
    setSimplifyingItemId(item.id)
    try {
      const res = await fetch('/api/admin/fact-sheets/simplify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ term: item.term, definition: item.definition }),
      })
      const data = await res.json()
      if (!res.ok || !data.simplified) {
        throw new Error(data.error || 'Failed to simplify')
      }
      updateItem(blockId, item.id, { simplified: data.simplified })
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Simplify failed.')
    } finally {
      setSimplifyingItemId(null)
    }
  }

  const addEmptyListBlock = () => {
    setBlocks((prev) => [
      ...prev,
      {
        id: makeFactSheetId('lst'),
        type: 'bullet_list',
        heading: null,
        items: [
          {
            id: makeFactSheetId('itm'),
            term: 'New term',
            definition: 'Write definition here...',
            examTag: null,
            note: null,
            simplified: null,
            imageUrl: null,
          },
        ],
      },
    ])
  }

  const addEmptyTableBlock = () => {
    setBlocks((prev) => [
      ...prev,
      {
        id: makeFactSheetId('tbl'),
        type: 'table',
        heading: 'Comparison Table',
        headers: ['Term', 'Key Feature', 'Example'],
        rows: [
          ['', '', ''],
          ['', '', ''],
        ],
      },
    ])
  }

  const addRowToList = (blockId: string) => {
    const newId = makeFactSheetId('itm')
    setBlocks((prev) =>
      prev.map((b) =>
        b.id === blockId && b.type === 'bullet_list'
          ? {
              ...b,
              items: [
                ...b.items,
                {
                  id: newId,
                  term: '',
                  definition: '',
                  examTag: null,
                  note: null,
                  simplified: null,
                  imageUrl: null,
                },
              ],
            }
          : b
      )
    )
    setEditingItemId(newId)
  }

  const deleteItem = (blockId: string, itemId: string) => {
    setBlocks((prev) =>
      prev
        .map((b) => {
          if (b.id !== blockId || b.type !== 'bullet_list') return b
          return { ...b, items: b.items.filter((i) => i.id !== itemId) }
        })
        .filter((b) => b.type !== 'bullet_list' || b.items.length > 0)
    )
  }

  const deleteBlock = (blockId: string) => {
    setBlocks((prev) => prev.filter((b) => b.id !== blockId))
  }

  const updateTableHeading = (blockId: string, heading: string) => {
    setBlocks((prev) =>
      prev.map((b) => (b.id === blockId ? { ...b, heading: heading || null } : b))
    )
  }

  const updateTableHeader = (blockId: string, colIdx: number, value: string) => {
    setBlocks((prev) =>
      prev.map((b) => {
        if (b.id !== blockId || b.type !== 'table') return b
        const headers = [...b.headers]
        headers[colIdx] = value
        return { ...b, headers }
      })
    )
  }

  const updateTableCell = (blockId: string, rowIdx: number, colIdx: number, value: string) => {
    setBlocks((prev) =>
      prev.map((b) => {
        if (b.id !== blockId || b.type !== 'table') return b
        const rows = b.rows.map((r, rI) =>
          rI === rowIdx ? r.map((c, cI) => (cI === colIdx ? value : c)) : r
        )
        return { ...b, rows }
      })
    )
  }

  const addTableRow = (blockId: string) => {
    setBlocks((prev) =>
      prev.map((b) => {
        if (b.id !== blockId || b.type !== 'table') return b
        return { ...b, rows: [...b.rows, b.headers.map(() => '')] }
      })
    )
  }

  const deleteTableRow = (blockId: string, rowIdx: number) => {
    setBlocks((prev) =>
      prev.map((b) => {
        if (b.id !== blockId || b.type !== 'table') return b
        return { ...b, rows: b.rows.filter((_, idx) => idx !== rowIdx) }
      })
    )
  }

  const addTableCol = (blockId: string) => {
    setBlocks((prev) =>
      prev.map((b) => {
        if (b.id !== blockId || b.type !== 'table') return b
        return {
          ...b,
          headers: [...b.headers, 'Column'],
          rows: b.rows.map((r) => [...r, '']),
        }
      })
    )
  }

  return (
    <div className="min-h-screen bg-gray-100 dark:bg-gray-950 text-gray-900 dark:text-gray-100 print:bg-white print:text-black">
      {/* Hidden shared file input for attaching an image to any definition row */}
      <input
        ref={itemFileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          const target = fileTargetRef.current
          if (file && target) {
            void ingestImageForItem(target.blockId, target.itemId, { file })
          }
          e.target.value = ''
        }}
      />

      {/* Compact Sticky Top Toolbar (hidden on PDF print) */}
      <header className="sticky top-0 z-30 bg-white/95 dark:bg-gray-900/95 backdrop-blur border-b border-gray-200 dark:border-gray-800 print:hidden">
        <div className="max-w-4xl mx-auto px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <Link
              href="/admin/fact-sheets"
              className="p-1.5 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-500 transition-colors shrink-0"
              title="Back to Fact Sheets"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Fact sheet title..."
              className="font-bold text-sm sm:text-base bg-transparent border-none outline-none focus:ring-1 focus:ring-emerald-500 rounded px-1.5 py-0.5 min-w-0 flex-1 truncate"
            />
            <span className="text-[11px] shrink-0 text-gray-400">
              {saveState === 'saving' && 'Saving…'}
              {saveState === 'saved' && (
                <span className="text-emerald-600 inline-flex items-center gap-0.5">
                  <Check className="w-3 h-3" /> Saved
                </span>
              )}
              {saveState === 'error' && (
                <span className="text-red-500">Save failed</span>
              )}
            </span>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => setShowOcrPanel((v) => !v)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white transition-colors"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Screenshots (OCR)</span>
            </button>
            <button
              type="button"
              onClick={addEmptyListBlock}
              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-medium border border-gray-200 dark:border-gray-700 hover:bg-gray-100 dark:hover:bg-gray-800"
              title="Add bullet list block"
            >
              <List className="w-3.5 h-3.5" /> List
            </button>
            <button
              type="button"
              onClick={addEmptyTableBlock}
              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-medium border border-gray-200 dark:border-gray-700 hover:bg-gray-100 dark:hover:bg-gray-800"
              title="Add comparison table"
            >
              <Table2 className="w-3.5 h-3.5" /> Table
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-gray-900 dark:bg-white text-white dark:text-gray-900 hover:opacity-90 transition-opacity"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Download PDF</span>
            </button>
          </div>
        </div>

        {/* Tiny meta strip: Chapter + YouTube search suffix */}
        <div className="max-w-4xl mx-auto px-4 pb-2 flex flex-wrap items-center gap-3 text-[11px] text-gray-500">
          <label className="inline-flex items-center gap-1.5">
            <span>Chapter:</span>
            <select
              value={chapterId ?? ''}
              onChange={(e) => setChapterId(e.target.value ? Number(e.target.value) : null)}
              className="bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded px-1.5 py-0.5 text-[11px] text-gray-800 dark:text-gray-200"
            >
              <option value="">— Unlinked —</option>
              {chapters.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label className="inline-flex items-center gap-1.5">
            <PlayCircle className="w-3.5 h-3.5 text-red-500" />
            <span>YT query suffix:</span>
            <input
              value={ytSuffix}
              onChange={(e) => setYtSuffix(e.target.value)}
              placeholder="agriculture explained"
              className="bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded px-1.5 py-0.5 text-[11px] text-gray-800 dark:text-gray-200 w-44"
            />
          </label>
          {armedItemId && (
            <span className="ml-auto inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-semibold">
              Press Ctrl+V to paste image onto selected row
              <button type="button" onClick={() => setArmedItemId(null)}>
                <X className="w-3 h-3" />
              </button>
            </span>
          )}
        </div>
      </header>

      {/* Toast */}
      {toast && (
        <div className="fixed bottom-4 right-4 z-50 print:hidden">
          <div
            className={`flex items-center gap-2 px-3.5 py-2 rounded-xl shadow-lg text-xs font-medium max-w-sm ${
              toast.type === 'error'
                ? 'bg-red-600 text-white'
                : toast.type === 'warn'
                ? 'bg-amber-500 text-white'
                : 'bg-emerald-600 text-white'
            }`}
          >
            {toast.type === 'warn' && <AlertTriangle className="w-4 h-4 shrink-0" />}
            <span>{toast.msg}</span>
            <button type="button" onClick={() => setToast(null)} className="ml-1 opacity-80 hover:opacity-100">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Collapsible OCR Upload Panel (hidden on print) */}
      {showOcrPanel && (
        <section className="max-w-4xl mx-auto px-4 pt-4 print:hidden">
          <div className="bg-white dark:bg-gray-900 border border-emerald-200 dark:border-emerald-900 rounded-xl p-4 shadow-sm space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-bold text-gray-900 dark:text-white">
                  Upload Note Screenshots (Vision OCR)
                </h2>
                <p className="text-[11px] text-gray-500">
                  Drag & drop screenshots, click to pick files, or just press <kbd className="px-1 py-0.5 bg-gray-100 dark:bg-gray-800 rounded border border-gray-300 dark:border-gray-700">Ctrl+V</kbd>. Reads highlights, exam tags, and handwritten margin notes cleanly.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowOcrPanel(false)}
                className="p-1 rounded hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-400"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault()
                if (e.dataTransfer.files?.length) {
                  handleOcrFilesAdded(e.dataTransfer.files)
                }
              }}
              onClick={() => ocrInputRef.current?.click()}
              className="border-2 border-dashed border-gray-300 dark:border-gray-700 hover:border-emerald-500 rounded-xl p-5 text-center cursor-pointer transition-colors"
            >
              <input
                ref={ocrInputRef}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={(e) => {
                  if (e.target.files?.length) handleOcrFilesAdded(e.target.files)
                  e.target.value = ''
                }}
              />
              <Upload className="w-5 h-5 mx-auto text-emerald-600 mb-1" />
              <p className="text-xs font-medium text-gray-700 dark:text-gray-300">
                Drop up to 6 note screenshots here, click to browse, or press Ctrl+V
              </p>
            </div>

            {ocrFiles.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {ocrFiles.map((f) => (
                  <div
                    key={f.id}
                    className="relative w-20 h-20 rounded-lg overflow-hidden border border-gray-200 dark:border-gray-700 group"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={f.preview} alt="note screenshot" className="w-full h-full object-cover" />
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        setOcrFiles((prev) => prev.filter((x) => x.id !== f.id))
                      }}
                      className="absolute top-0.5 right-0.5 bg-black/70 text-white rounded-full p-0.5 opacity-0 group-hover:opacity-100 transition-opacity"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <textarea
              value={ocrText}
              onChange={(e) => setOcrText(e.target.value)}
              rows={2}
              placeholder="Optional: also paste raw text notes here..."
              className="w-full text-xs rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 px-3 py-2 outline-none focus:ring-1 focus:ring-emerald-500"
            />

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={extracting || (ocrFiles.length === 0 && !ocrText.trim())}
                onClick={handleExtractOcr}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white transition-colors"
              >
                {extracting ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Extracting definitions…
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3.5 h-3.5" />
                    Extract to Fact Sheet
                  </>
                )}
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Printable Fact Sheet Canvas — tight, clean replica of offline notes */}
      <main className="max-w-4xl mx-auto px-4 py-5 print:max-w-none print:p-0">
        <article className="bg-white dark:bg-gray-900 rounded-xl shadow-sm border border-gray-200 dark:border-gray-800 px-6 py-5 sm:px-8 sm:py-6 print:shadow-none print:border-none print:rounded-none print:px-0 print:py-0">
          {/* Sheet Title (visible nicely on print too) */}
          <h1 className="text-lg font-bold tracking-tight text-gray-900 dark:text-white border-b border-gray-200 dark:border-gray-800 pb-1.5 mb-3 print:text-base print:border-gray-400 print:text-black">
            {title || 'Quick Revision Fact Sheet'}
          </h1>

          {blocks.length === 0 ? (
            <div className="py-12 text-center text-sm text-gray-400 print:hidden">
              No definitions yet. Upload a screenshot above or click <strong>+ List</strong> to start.
            </div>
          ) : (
            <div className="space-y-4 print:space-y-3">
              {blocks.map((block) => {
                if (block.type === 'bullet_list') {
                  return (
                    <section key={block.id} className="group/block">
                      {block.heading && (
                        <div className="flex items-center justify-between mb-1">
                          <h2 className="text-xs font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400 print:text-black">
                            {block.heading}
                          </h2>
                          <button
                            type="button"
                            onClick={() => deleteBlock(block.id)}
                            className="opacity-0 group-hover/block:opacity-100 text-[10px] text-red-500 hover:underline print:hidden"
                          >
                            Remove section
                          </button>
                        </div>
                      )}

                      <ul className="space-y-1.5 print:space-y-1">
                        {block.items.map((item) => {
                          const isArmed = armedItemId === item.id
                          const isDragOver = dragOverItemId === item.id
                          const isEditing = editingItemId === item.id
                          const ytUrl =
                            item.videoUrl?.trim() ||
                            buildYouTubeSearchUrl(item.term || item.definition.slice(0, 40), ytSuffix)

                          return (
                            <li
                              key={item.id}
                              onDragOver={(e) => {
                                e.preventDefault()
                                if (dragOverItemId !== item.id) setDragOverItemId(item.id)
                              }}
                              onDragLeave={() => {
                                if (dragOverItemId === item.id) setDragOverItemId(null)
                              }}
                              onDrop={(e) => {
                                e.preventDefault()
                                setDragOverItemId(null)
                                if (e.dataTransfer.files?.length) {
                                  const imgFile = Array.from(e.dataTransfer.files).find((f) =>
                                    f.type.startsWith('image/')
                                  )
                                  if (imgFile) {
                                    void ingestImageForItem(block.id, item.id, { file: imgFile })
                                    return
                                  }
                                }
                                const droppedUrl = extractImageUrlFromDrop(e.dataTransfer)
                                if (droppedUrl) {
                                  void ingestImageForItem(block.id, item.id, { imageUrl: droppedUrl })
                                } else {
                                  showToast(
                                    'error',
                                    'Could not read image. Try right-click → Copy Image → Ctrl+V.'
                                  )
                                }
                              }}
                              className={`group/row relative rounded-md px-1.5 py-0.5 -mx-1.5 transition-colors text-[13.5px] leading-[1.42] print:text-[11px] print:leading-[1.35] print:px-0 print:mx-0 print:rounded-none break-inside-avoid ${
                                isDragOver
                                  ? 'ring-2 ring-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/40'
                                  : isArmed
                                  ? 'ring-1 ring-amber-400 bg-amber-50/60 dark:bg-amber-950/30'
                                  : 'hover:bg-gray-50 dark:hover:bg-gray-800/40 print:hover:bg-transparent'
                              }`}
                            >
                              {isEditing ? (
                                <div className="space-y-1.5 py-1 print:hidden">
                                  <div className="flex gap-1.5">
                                    <input
                                      value={item.term}
                                      onChange={(e) => updateItem(block.id, item.id, { term: e.target.value })}
                                      placeholder="Term"
                                      className="font-bold text-xs px-2 py-1 rounded border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 w-44"
                                    />
                                    <input
                                      value={item.examTag ?? ''}
                                      onChange={(e) =>
                                        updateItem(block.id, item.id, { examTag: e.target.value || null })
                                      }
                                      placeholder="Exam tag (e.g. NABARD 2021)"
                                      className="text-xs px-2 py-1 rounded border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 w-44"
                                    />
                                    <button
                                      type="button"
                                      onClick={() => setEditingItemId(null)}
                                      className="ml-auto px-2.5 py-1 rounded text-xs font-semibold bg-emerald-600 text-white"
                                    >
                                      Done
                                    </button>
                                  </div>
                                  <textarea
                                    value={item.definition}
                                    onChange={(e) =>
                                      updateItem(block.id, item.id, { definition: e.target.value })
                                    }
                                    rows={2}
                                    placeholder="Definition (use **bold** for key phrases)"
                                    className="w-full text-xs px-2 py-1 rounded border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900"
                                  />
                                  <input
                                    value={item.note ?? ''}
                                    onChange={(e) =>
                                      updateItem(block.id, item.id, { note: e.target.value || null })
                                    }
                                    placeholder="Optional margin note..."
                                    className="w-full text-xs px-2 py-1 rounded border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900"
                                  />
                                </div>
                              ) : (
                                <div className="flex items-start gap-2">
                                  <span className="text-gray-400 select-none mt-[1px] shrink-0 print:text-black">
                                    •
                                  </span>
                                  <div className="min-w-0 flex-1">
                                    {/* Main tight definition line */}
                                    <div className="inline">
                                      {item.term && (
                                        <span className="font-bold text-indigo-800 dark:text-indigo-300 print:text-black">
                                          {item.term}:{' '}
                                        </span>
                                      )}
                                      <span className="text-gray-800 dark:text-gray-200 print:text-black">
                                        <RichInline text={item.definition} />
                                      </span>
                                      {item.examTag && (
                                        <span className="ml-1 font-semibold text-blue-700 dark:text-blue-400 text-[12px] print:text-[10px] print:text-black">
                                          ({item.examTag})
                                        </span>
                                      )}
                                      {/* Always-available subtle clickable YouTube search link (works in PDF too!) */}
                                      <a
                                        href={ytUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        title={`Search YouTube for "${item.term}"`}
                                        className="ml-1.5 inline-flex items-center text-red-600/75 hover:text-red-600 align-baseline text-[11px] font-medium no-underline print:text-red-700 print:text-[9.5px]"
                                      >
                                        <span className="print:hidden">
                                          <PlayCircle className="w-3.5 h-3.5 inline -mt-0.5" />
                                        </span>
                                        <span className="hidden print:inline">[▶ YT]</span>
                                      </a>
                                    </div>

                                    {/* Optional handwritten margin note */}
                                    {item.note && (
                                      <div className="mt-0.5 text-[12px] text-amber-800 dark:text-amber-300 print:text-[10px] print:text-gray-700">
                                        <span className="select-none mr-1">↳</span>
                                        <span className="italic">{item.note}</span>
                                      </div>
                                    )}

                                    {/* Optional 1-line AI simplified explanation */}
                                    {item.simplified && (
                                      <div className="mt-0.5 text-[12px] text-emerald-800 dark:text-emerald-300 bg-emerald-50/70 dark:bg-emerald-950/30 rounded px-1.5 py-0.5 inline-flex items-start gap-1 print:bg-transparent print:px-0 print:py-0 print:text-[10px] print:text-gray-800">
                                        <span className="select-none shrink-0">↳ ✨</span>
                                        <span>{item.simplified}</span>
                                        <button
                                          type="button"
                                          onClick={() => updateItem(block.id, item.id, { simplified: null })}
                                          className="ml-1 text-gray-400 hover:text-red-500 print:hidden shrink-0"
                                          title="Remove simplified line"
                                        >
                                          <X className="w-3 h-3" />
                                        </button>
                                      </div>
                                    )}

                                    {/* Optional compact image thumbnail */}
                                    {uploadingItemId === item.id && (
                                      <div className="mt-1 inline-flex items-center gap-1 text-[11px] text-gray-500">
                                        <Loader2 className="w-3 h-3 animate-spin" /> Saving image…
                                      </div>
                                    )}
                                    {item.imageUrl && (
                                      <div className="mt-1.5 relative inline-block group/img">
                                        {/* eslint-disable-next-line @next/next/no-img-element */}
                                        <img
                                          src={item.imageUrl}
                                          alt={item.term || 'definition visual'}
                                          className="max-h-36 w-auto rounded border border-gray-200 dark:border-gray-700 object-contain bg-white print:max-h-28 print:border-gray-300"
                                        />
                                        <button
                                          type="button"
                                          onClick={() => updateItem(block.id, item.id, { imageUrl: null })}
                                          className="absolute -top-1.5 -right-1.5 bg-red-600 text-white rounded-full p-0.5 opacity-0 group-hover/img:opacity-100 transition-opacity shadow print:hidden"
                                          title="Remove image"
                                        >
                                          <X className="w-3 h-3" />
                                        </button>
                                      </div>
                                    )}
                                  </div>

                                  {/* Hover-only compact action icons (hidden in print) */}
                                  <div className="opacity-0 group-hover/row:opacity-100 focus-within:opacity-100 transition-opacity flex items-center gap-0.5 shrink-0 print:hidden">
                                    <button
                                      type="button"
                                      onClick={() => handleSimplifyItem(block.id, item)}
                                      disabled={simplifyingItemId === item.id}
                                      title="Simplify with AI (1-line plain English)"
                                      className="p-1 rounded hover:bg-emerald-100 dark:hover:bg-emerald-900/50 text-emerald-700 dark:text-emerald-400"
                                    >
                                      {simplifyingItemId === item.id ? (
                                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                      ) : (
                                        <Sparkles className="w-3.5 h-3.5" />
                                      )}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        if (armedItemId === item.id) {
                                          // Second click opens local file picker
                                          fileTargetRef.current = { blockId: block.id, itemId: item.id }
                                          itemFileInputRef.current?.click()
                                        } else {
                                          setArmedItemId(item.id)
                                          showToast(
                                            'ok',
                                            'Now press Ctrl+V to paste an image, drag from Google Images, or click the icon again to browse.'
                                          )
                                        }
                                      }}
                                      title="Attach image (click + Ctrl+V, drag-drop, or click twice to browse)"
                                      className={`p-1 rounded hover:bg-blue-100 dark:hover:bg-blue-900/50 ${
                                        isArmed
                                          ? 'bg-amber-200 text-amber-900'
                                          : 'text-blue-600 dark:text-blue-400'
                                      }`}
                                    >
                                      <ImageIcon className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setEditingItemId(item.id)}
                                      title="Edit row"
                                      className="p-1 rounded hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-500"
                                    >
                                      <Pencil className="w-3 h-3" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => deleteItem(block.id, item.id)}
                                      title="Delete row"
                                      className="p-1 rounded hover:bg-red-100 dark:hover:bg-red-900/40 text-red-500"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                    </button>
                                  </div>
                                </div>
                              )}
                            </li>
                          )
                        })}
                      </ul>

                      <div className="mt-1 flex items-center gap-3 print:hidden">
                        <button
                          type="button"
                          onClick={() => addRowToList(block.id)}
                          className="inline-flex items-center gap-1 text-[11px] text-gray-400 hover:text-emerald-600"
                        >
                          <Plus className="w-3 h-3" /> Add line
                        </button>
                      </div>
                    </section>
                  )
                }

                // Compact Table Block
                return (
                  <section key={block.id} className="group/tbl break-inside-avoid">
                    <div className="flex items-center justify-between mb-1">
                      <input
                        value={block.heading ?? ''}
                        onChange={(e) => updateTableHeading(block.id, e.target.value)}
                        placeholder="Table heading (optional)"
                        className="text-xs font-bold text-gray-800 dark:text-gray-200 bg-transparent outline-none focus:ring-1 focus:ring-emerald-500 rounded px-0.5 print:text-[10.5px] print:text-black"
                      />
                      <div className="opacity-0 group-hover/tbl:opacity-100 flex items-center gap-2 text-[10px] print:hidden">
                        <button
                          type="button"
                          onClick={() => addTableCol(block.id)}
                          className="text-gray-500 hover:text-emerald-600"
                        >
                          + Col
                        </button>
                        <button
                          type="button"
                          onClick={() => addTableRow(block.id)}
                          className="text-gray-500 hover:text-emerald-600"
                        >
                          + Row
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteBlock(block.id)}
                          className="text-red-500 hover:underline"
                        >
                          Delete
                        </button>
                      </div>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse text-[12px] print:text-[10px]">
                        <thead>
                          <tr className="bg-gray-100 dark:bg-gray-800 print:bg-gray-100">
                            {block.headers.map((header, cIdx) => (
                              <th
                                key={cIdx}
                                className="border border-gray-300 dark:border-gray-700 px-2 py-1 text-left font-bold print:border-gray-400"
                              >
                                <input
                                  value={header}
                                  onChange={(e) => updateTableHeader(block.id, cIdx, e.target.value)}
                                  className="w-full bg-transparent outline-none font-bold print:hidden"
                                />
                                <span className="hidden print:inline">{header}</span>
                              </th>
                            ))}
                            <th className="w-6 border-none print:hidden" />
                          </tr>
                        </thead>
                        <tbody>
                          {block.rows.map((row, rIdx) => (
                            <tr key={rIdx} className="group/tr">
                              {block.headers.map((_, cIdx) => {
                                const cellVal = row[cIdx] ?? ''
                                return (
                                  <td
                                    key={cIdx}
                                    className="border border-gray-300 dark:border-gray-700 px-2 py-1 align-top print:border-gray-400"
                                  >
                                    <input
                                      value={cellVal}
                                      onChange={(e) =>
                                        updateTableCell(block.id, rIdx, cIdx, e.target.value)
                                      }
                                      className="w-full bg-transparent outline-none print:hidden"
                                    />
                                    <span className="hidden print:inline">
                                      <RichInline text={cellVal} />
                                    </span>
                                  </td>
                                )
                              })}
                              <td className="px-1 border-none print:hidden">
                                <button
                                  type="button"
                                  onClick={() => deleteTableRow(block.id, rIdx)}
                                  className="opacity-0 group-hover/tr:opacity-100 text-red-400 hover:text-red-600"
                                  title="Delete row"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </section>
                )
              })}
            </div>
          )}
        </article>
      </main>
    </div>
  )
}
