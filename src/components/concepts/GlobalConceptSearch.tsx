'use client'

import React, { useState, useEffect, useRef } from 'react'
import {
  Search,
  X,
  Loader2,
  ExternalLink,
  Headphones,
  Sparkles,
  BookOpen,
  ArrowRight,
} from 'lucide-react'
import { ConceptDossierModal } from '@/components/concepts/ConceptDossierModal'

type SearchMatch = {
  id: number
  term: string
  slug: string
  category: string
  subCategory: string | null
  definition: string
  aliases: string[]
  hasAudio: boolean
  chapterId: number
  chapterName: string
}

type RelatedSuggestion = {
  id: number
  term: string
  slug: string
  chapterId: number
  chapterName: string
}

export function GlobalConceptSearch() {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(false)
  const [matches, setMatches] = useState<SearchMatch[]>([])
  const [related, setRelated] = useState<RelatedSuggestion[]>([])
  const [googleUrl, setGoogleUrl] = useState<string | null>(null)
  const [activeConcept, setActiveConcept] = useState<{ slug: string; chapterId?: number } | null>(null)

  const inputRef = useRef<HTMLInputElement | null>(null)

  // Listen for Ctrl+K / Cmd+K and custom 'ard-open-search' events
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setOpen(true)
      }
      if (e.key === 'Escape' && open && !activeConcept) {
        setOpen(false)
      }
    }

    const handleCustomOpen = (e: Event) => {
      const customEvent = e as CustomEvent<{ query?: string }>
      const preset = customEvent.detail?.query?.trim() || ''
      if (preset) setQuery(preset)
      setOpen(true)
    }

    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('ard-open-search', handleCustomOpen)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('ard-open-search', handleCustomOpen)
    }
  }, [open, activeConcept])

  // Focus input when opened
  useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 40)
    }
  }, [open])

  // Debounced search query
  useEffect(() => {
    if (!open) return
    const trimmed = query.trim()
    if (!trimmed) {
      setMatches([])
      setRelated([])
      setGoogleUrl(null)
      setLoading(false)
      return
    }

    setLoading(true)
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/ard/api/concepts/search?q=${encodeURIComponent(trimmed)}`)
        const data = await res.json()
        setMatches(data.matches || [])
        setRelated(data.relatedSuggestions || [])
        setGoogleUrl(data.googleSearchUrl || null)
      } catch {
        setMatches([])
        setRelated([])
      } finally {
        setLoading(false)
      }
    }, 180)

    return () => clearTimeout(timer)
  }, [query, open])

  const openConceptPopup = (slug: string, chapterId?: number) => {
    setActiveConcept({ slug, chapterId })
  }

  return (
    <>
      {open && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center pt-16 sm:pt-24 px-4 bg-slate-950/60 backdrop-blur-xs"
          onClick={() => setOpen(false)}
        >
          <div
            className="w-full max-w-2xl bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden animate-in fade-in zoom-in-95 duration-150"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Search Input Header */}
            <div className="flex items-center gap-3 px-4 py-3.5 border-b border-slate-200 bg-slate-50/70">
              <Search className="w-5 h-5 text-indigo-600 shrink-0" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search any keyword or abbreviation (e.g. EC, Pedology, dokuchav, FMD)..."
                className="flex-1 bg-transparent text-sm sm:text-base text-slate-900 placeholder:text-slate-400 outline-none font-medium"
              />
              {loading && <Loader2 className="w-4 h-4 animate-spin text-indigo-500 shrink-0" />}
              {query && !loading && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  className="p-1 text-slate-400 hover:text-slate-700 rounded-md cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="text-[11px] font-bold text-slate-500 bg-white border border-slate-200 px-2 py-1 rounded-md hover:bg-slate-100 cursor-pointer"
              >
                ESC
              </button>
            </div>

            {/* Body */}
            <div className="max-h-[65vh] overflow-y-auto p-4 space-y-4">
              {!query.trim() ? (
                <div className="py-8 text-center space-y-3">
                  <div className="w-11 h-11 rounded-2xl bg-indigo-50 border border-indigo-100 text-indigo-600 flex items-center justify-center mx-auto">
                    <Sparkles className="w-5 h-5" />
                  </div>
                  <div className="space-y-1">
                    <p className="text-sm font-bold text-slate-800">
                      Instant Keyword, Abbreviation &amp; Typo-Tolerant Search
                    </p>
                    <p className="text-xs text-slate-500 max-w-md mx-auto">
                      Type full terms, popular abbreviations (<code className="bg-slate-100 px-1 rounded">EC</code>, <code className="bg-slate-100 px-1 rounded">SAR</code>, <code className="bg-slate-100 px-1 rounded">FMD</code>), or even misspelled terms.
                    </p>
                  </div>
                </div>
              ) : loading && matches.length === 0 ? (
                <div className="py-10 flex items-center justify-center gap-2 text-sm text-slate-500">
                  <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />
                  <span>Searching library...</span>
                </div>
              ) : (
                <>
                  {/* Local Library Matches */}
                  {matches.length > 0 ? (
                    <div className="space-y-2">
                      <div className="text-[10px] font-black uppercase tracking-widest text-slate-400 px-1">
                        Keyword Library Matches ({matches.length})
                      </div>
                      {matches.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => openConceptPopup(m.slug, m.chapterId)}
                          className="w-full text-left p-3.5 rounded-xl border border-slate-200 hover:border-indigo-400 hover:bg-indigo-50/40 transition-all group cursor-pointer flex items-start justify-between gap-3"
                        >
                          <div className="space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-black text-sm text-slate-900 group-hover:text-indigo-700">
                                {m.term}
                              </span>
                              {m.aliases?.length > 0 && (
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800">
                                  {m.aliases.join(', ')}
                                </span>
                              )}
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
                                {m.chapterName}
                              </span>
                              {m.hasAudio && (
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-purple-100 text-purple-700">
                                  <Headphones className="w-3 h-3" /> Audio
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-slate-600 line-clamp-2 leading-relaxed">
                              {m.definition}
                            </p>
                          </div>
                          <ArrowRight className="w-4 h-4 text-slate-300 group-hover:text-indigo-600 shrink-0 mt-1" />
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-5 text-center space-y-3">
                      <div className="text-sm font-bold text-slate-800">
                        &ldquo;{query.trim()}&rdquo; is not in our local keyword bank yet.
                      </div>
                      <p className="text-xs text-slate-600">
                        You can search for this concept directly on Google in a new tab:
                      </p>
                      {googleUrl && (
                        <a
                          href={googleUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition-colors shadow-xs"
                        >
                          <span>Search &ldquo;{query.trim()}&rdquo; on Google</span>
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      )}
                    </div>
                  )}

                  {/* Related Terms Suggestions */}
                  {related.length > 0 && (
                    <div className="pt-2 border-t border-slate-100 space-y-2">
                      <div className="text-[10px] font-black uppercase tracking-widest text-slate-400 px-1 flex items-center gap-1">
                        <BookOpen className="w-3 h-3" />
                        <span>Related Terms You Might Like</span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {related.map((r) => (
                          <button
                            key={r.id}
                            type="button"
                            onClick={() => openConceptPopup(r.slug, r.chapterId)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-indigo-100 text-slate-700 hover:text-indigo-800 text-xs font-semibold transition-colors cursor-pointer"
                          >
                            <span>{r.term}</span>
                            <span className="text-[10px] text-slate-400">({r.chapterName})</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Always offer Google Search footer option even when local matches exist */}
                  {matches.length > 0 && googleUrl && (
                    <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
                      <span>Looking for broader context?</span>
                      <a
                        href={googleUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 font-bold text-indigo-600 hover:text-indigo-800 hover:underline"
                      >
                        <span>Search &ldquo;{query.trim()}&rdquo; on Google</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Concept Dossier Modal (renders on top when a keyword is selected) */}
      <ConceptDossierModal
        slug={activeConcept?.slug || null}
        chapterId={activeConcept?.chapterId}
        onClose={() => setActiveConcept(null)}
        onSelectRelatedTerm={(termSlug) =>
          setActiveConcept({ slug: termSlug, chapterId: activeConcept?.chapterId })
        }
      />
    </>
  )
}

export function triggerGlobalSearch(initialQuery = '') {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('ard-open-search', { detail: { query: initialQuery } })
    )
  }
}
