'use client'

import { useEffect, useId, useState } from 'react'
import { ZoomIn, ZoomOut, RotateCcw, AlertCircle } from 'lucide-react'

/**
 * Sanitizes common unquoted special characters (parentheses, colons, % signs, commas)
 * inside Mermaid node labels like A[Soil pH (6.5)] -> A["Soil pH (6.5)"] so Mermaid v11
 * parses AI-generated flowcharts reliably without syntax errors.
 */
export function sanitizeMermaidCode(raw: string): string {
  let code = (raw || '').trim()
  // Strip accidental markdown fences if present
  code = code.replace(/^```(?:mermaid)?\s*/i, '').replace(/\s*```$/i, '').trim()
  if (!code) return ''

  // Quote unquoted square-bracket node labels: ID[Some label (with parens)] -> ID["Some label (with parens)"]
  // Avoid matching already-quoted ["..."] or double-bracket [["..."]] or shape tokens [(...)]
  code = code.replace(/([A-Za-z0-9_-]+)\[([^"\[\]{}]+)\]/g, (_m, id, label) => {
    // Skip Mermaid stadium/cylinder/subroutine inner markers if label starts with (, [, / or \
    const trimmed = label.trim()
    if (/^[(\[/\\]/.test(trimmed)) return `${id}[${label}]`
    const safeLabel = trimmed.replace(/"/g, "'")
    return `${id}["${safeLabel}"]`
  })

  // Quote unquoted curly diamond labels: ID{Is pH > 8.5?} -> ID{"Is pH > 8.5?"}
  code = code.replace(/([A-Za-z0-9_-]+)\{([^"{}]+)\}/g, (_m, id, label) => {
    if (label.trim().startsWith('{')) return `${id}{${label}}`
    const safeLabel = label.trim().replace(/"/g, "'")
    return `${id}{"${safeLabel}"}`
  })

  return code
}

export function MermaidDiagram({ code }: { code: string }) {
  const reactId = useId().replace(/:/g, '_')
  const [svg, setSvg] = useState<string>('')
  const [error, setError] = useState<string | null>(null)
  const [zoom, setZoom] = useState<number>(1)

  useEffect(() => {
    let cancelled = false
    const cleaned = sanitizeMermaidCode(code)

    if (!cleaned) {
      setSvg('')
      setError('No Mermaid diagram code provided.')
      return
    }

    async function renderDiagram() {
      try {
        const mermaid = (await import('mermaid')).default
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'loose',
          theme: 'base',
          flowchart: {
            useMaxWidth: true,
            htmlLabels: true,
            curve: 'basis',
            padding: 16,
          },
          themeVariables: {
            primaryColor: '#ECFDF5',
            primaryTextColor: '#064E3B',
            primaryBorderColor: '#10B981',
            lineColor: '#64748B',
            secondaryColor: '#EFF6FF',
            secondaryBorderColor: '#3B82F6',
            tertiaryColor: '#FFFBEB',
            tertiaryBorderColor: '#F59E0B',
            fontFamily: 'ui-sans-serif, system-ui, -apple-system, sans-serif',
            fontSize: '14px',
          },
        })

        const renderId = `mmd_${reactId}_${Date.now()}`
        const result = await mermaid.render(renderId, cleaned)
        if (!cancelled) {
          setSvg(result.svg)
          setError(null)
        }
      } catch (err: unknown) {
        if (!cancelled) {
          const msg = err instanceof Error ? err.message : 'Unable to parse flowchart syntax'
          setError(msg)
          setSvg('')
        }
      }
    }

    renderDiagram()
    return () => {
      cancelled = true
    }
  }, [code, reactId])

  if (error) {
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 space-y-2">
        <div className="flex items-center gap-2 text-xs font-bold text-amber-800">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>Flowchart syntax preview error: {error}</span>
        </div>
        <pre className="text-[11px] font-mono text-slate-700 bg-white p-3 rounded-lg border border-amber-200/80 overflow-x-auto whitespace-pre-wrap">
          {code}
        </pre>
      </div>
    )
  }

  return (
    <div className="relative rounded-xl border border-slate-200/80 bg-slate-50/40 overflow-hidden">
      {/* Zoom controls */}
      <div className="flex items-center justify-end gap-1 px-3 py-2 border-b border-slate-200/70 bg-white/80">
        <span className="text-[11px] font-semibold text-slate-400 mr-auto">
          Interactive Flowchart
        </span>
        <button
          type="button"
          onClick={() => setZoom(z => Math.max(0.65, Number((z - 0.15).toFixed(2))))}
          className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition-colors cursor-pointer"
          title="Zoom Out"
        >
          <ZoomOut className="w-3.5 h-3.5" />
        </button>
        <span className="text-[11px] font-bold text-slate-600 w-10 text-center tabular-nums">
          {Math.round(zoom * 100)}%
        </span>
        <button
          type="button"
          onClick={() => setZoom(z => Math.min(1.6, Number((z + 0.15).toFixed(2))))}
          className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition-colors cursor-pointer"
          title="Zoom In"
        >
          <ZoomIn className="w-3.5 h-3.5" />
        </button>
        {zoom !== 1 && (
          <button
            type="button"
            onClick={() => setZoom(1)}
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition-colors cursor-pointer"
            title="Reset Zoom"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Scrollable Diagram Canvas */}
      <div className="p-4 sm:p-6 overflow-x-auto flex justify-center">
        {svg ? (
          <div
            className="transition-transform origin-top duration-150 [&_svg]:max-w-full [&_svg]:h-auto"
            style={{ transform: `scale(${zoom})`, transformOrigin: 'top center' }}
            dangerouslySetInnerHTML={{ __html: svg }}
          />
        ) : (
          <div className="py-10 text-xs font-semibold text-slate-400">
            Rendering flowchart...
          </div>
        )}
      </div>
    </div>
  )
}
