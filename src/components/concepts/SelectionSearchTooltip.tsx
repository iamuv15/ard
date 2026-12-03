'use client'

import React, { useEffect, useState } from 'react'
import { Search, ExternalLink } from 'lucide-react'
import { triggerGlobalSearch } from '@/components/concepts/GlobalConceptSearch'

export function SelectionSearchTooltip() {
  const [selectedText, setSelectedText] = useState('')
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(null)

  useEffect(() => {
    const updateSelection = () => {
      const sel = window.getSelection()
      const text = sel ? sel.toString().trim() : ''

      // Only trigger for crisp keyword/phrase highlights (2..60 chars, single-ish selection)
      if (!sel || sel.isCollapsed || text.length < 2 || text.length > 60 || text.includes('\n')) {
        setCoords(null)
        setSelectedText('')
        return
      }

      // Avoid popping up while typing inside an input/textarea
      const activeTag = document.activeElement?.tagName?.toLowerCase()
      if (activeTag === 'input' || activeTag === 'textarea') {
        return
      }

      try {
        const range = sel.getRangeAt(0)
        const rect = range.getBoundingClientRect()
        if (rect.width === 0 && rect.height === 0) return

        setSelectedText(text)
        setCoords({
          top: Math.max(12, rect.top - 42),
          left: Math.min(window.innerWidth - 180, Math.max(16, rect.left + rect.width / 2)),
        })
      } catch {
        setCoords(null)
      }
    }

    const handleMouseUp = () => {
      setTimeout(updateSelection, 20)
    }

    const handleScrollOrKey = () => {
      const sel = window.getSelection()
      if (!sel || sel.isCollapsed) {
        setCoords(null)
      }
    }

    document.addEventListener('mouseup', handleMouseUp)
    document.addEventListener('touchend', handleMouseUp)
    window.addEventListener('scroll', handleScrollOrKey, true)
    document.addEventListener('keyup', handleScrollOrKey)

    return () => {
      document.removeEventListener('mouseup', handleMouseUp)
      document.removeEventListener('touchend', handleMouseUp)
      window.removeEventListener('scroll', handleScrollOrKey, true)
      document.removeEventListener('keyup', handleScrollOrKey)
    }
  }, [])

  if (!coords || !selectedText) return null

  return (
    <div
      style={{
        position: 'fixed',
        top: `${coords.top}px`,
        left: `${coords.left}px`,
        transform: 'translateX(-50%)',
      }}
      className="z-50 inline-flex items-center rounded-full bg-slate-900 text-white text-xs font-bold shadow-xl border border-slate-700 overflow-hidden animate-in fade-in zoom-in-95 duration-100"
    >
      <button
        type="button"
        onMouseDown={(e) => {
          e.preventDefault()
          e.stopPropagation()
          const term = selectedText
          window.getSelection()?.removeAllRanges()
          setCoords(null)
          triggerGlobalSearch(term)
        }}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 hover:bg-indigo-700 transition-colors cursor-pointer"
        title="Search in ARDShala keyword bank"
      >
        <Search className="w-3.5 h-3.5 text-indigo-300" />
        <span className="max-w-[130px] truncate">App: &ldquo;{selectedText}&rdquo;</span>
      </button>

      <div className="w-px h-4 bg-slate-700" />

      <button
        type="button"
        onMouseDown={(e) => {
          e.preventDefault()
          e.stopPropagation()
          const term = selectedText
          window.getSelection()?.removeAllRanges()
          setCoords(null)
          window.open(
            `https://www.google.com/search?q=${encodeURIComponent(`${term} agriculture`)}`,
            '_blank',
            'noopener,noreferrer'
          )
        }}
        className="inline-flex items-center gap-1 px-2.5 py-1.5 hover:bg-emerald-700 text-emerald-300 hover:text-white transition-colors cursor-pointer"
        title="Search on Google in a new tab"
      >
        <span>Google</span>
        <ExternalLink className="w-3 h-3" />
      </button>
    </div>
  )
}
