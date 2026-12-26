'use client'

import React, { useEffect, useState } from 'react'
import { EyeOff, RotateCcw, X, Loader2 } from 'lucide-react'

interface HideUndoToastProps {
  questionId: number | null
  onUndo: (questionId: number) => void
  onDismiss: () => void
  durationMs?: number
}

export function HideUndoToast({
  questionId,
  onUndo,
  onDismiss,
  durationMs = 5000,
}: HideUndoToastProps) {
  const [undoing, setUndoing] = useState(false)

  useEffect(() => {
    if (questionId === null) return
    setUndoing(false)
    const timer = setTimeout(() => {
      onDismiss()
    }, durationMs)
    return () => clearTimeout(timer)
  }, [questionId, durationMs, onDismiss])

  if (questionId === null) return null

  const handleUndo = async () => {
    setUndoing(true)
    try {
      const res = await fetch(`/ard/api/questions/${questionId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isHidden: false }),
      })
      const data = await res.json()
      if (res.ok && data.success) {
        onUndo(questionId)
      } else {
        alert(data.error || 'Failed to restore question.')
      }
    } catch (err) {
      console.error('Error undoing hide:', err)
      alert('Network error while attempting to restore question.')
    } finally {
      setUndoing(false)
    }
  }

  return (
    <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 flex items-center gap-3 px-4 py-3 rounded-2xl bg-slate-900 text-white shadow-2xl border border-slate-700 animate-in slide-in-from-bottom-4 fade-in duration-200">
      <div className="flex items-center gap-2 text-xs font-semibold">
        <EyeOff className="w-4 h-4 text-amber-400 shrink-0" />
        <span>Question #{questionId} hidden for everyone</span>
      </div>
      <button
        type="button"
        onClick={handleUndo}
        disabled={undoing}
        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-bold transition-colors disabled:opacity-60 cursor-pointer"
      >
        {undoing ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
        ) : (
          <RotateCcw className="w-3.5 h-3.5" />
        )}
        <span>Undo</span>
      </button>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss"
        className="p-1 text-slate-400 hover:text-white transition-colors cursor-pointer"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  )
}
