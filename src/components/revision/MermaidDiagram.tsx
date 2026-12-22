'use client'

import { useEffect, useId, useRef, useState } from 'react'
import {
  ZoomIn,
  ZoomOut,
  RotateCcw,
  AlertCircle,
  Maximize2,
  Minimize2,
  Move,
} from 'lucide-react'

/**
 * Splits Mermaid statements that were collapsed onto a single line (e.g. when newlines
 * were stripped into spaces) while preserving quoted labels and edge text intact.
 */
function splitCollapsedMermaidStatements(input: string): string {
  let out = ''
  let inQuote = false
  let bracketDepth = 0
  const arrowStartRe = /^(?:-->|-.->|==>|---|--x|--o|<-->|~~~|--|==|-\.|&|:::|;)/
  const directiveRe = /^(?:style|classDef|class|linkStyle|subgraph|direction|click)\s+/
  const bareTargetToNextEdgeRe =
    /^(?:-->|-.->|==>|---|--x|--o|<-->|~~~)(?:\s*\|[^|]*\|)?\s+[A-Za-z0-9_-]+([ \t]+)(?=[A-Za-z0-9_-]+[ \t]*(?:-->|-.->|==>|---|--x|--o|<-->|~~~))/

  for (let i = 0; i < input.length; i++) {
    const ch = input[i]
    if (ch === '"') {
      inQuote = !inQuote
      out += ch
      continue
    }

    if (!inQuote) {
      if (ch === '[' || ch === '(' || ch === '{') {
        bracketDepth++
        out += ch
        continue
      }

      if ((ch === ']' || ch === ')' || ch === '}') && bracketDepth > 0) {
        bracketDepth--
        out += ch
        if (bracketDepth === 0) {
          const rest = input.slice(i + 1)
          const wsMatch = rest.match(/^[ \t]+/)
          if (wsMatch) {
            const afterWs = rest.slice(wsMatch[0].length)
            if (
              afterWs &&
              !afterWs.startsWith('\n') &&
              !afterWs.startsWith('\r') &&
              !arrowStartRe.test(afterWs)
            ) {
              out += '\n'
              i += wsMatch[0].length
            }
          }
        }
        continue
      }

      if (bracketDepth === 0) {
        if ((ch === ' ' || ch === '\t') && out.length > 0 && !out.endsWith('\n')) {
          const rest = input.slice(i + 1)
          if (directiveRe.test(rest)) {
            out += '\n'
            continue
          }
        }

        if (ch === '-' || ch === '=' || ch === '<' || ch === '~') {
          const rest = input.slice(i)
          const m = rest.match(bareTargetToNextEdgeRe)
          if (m) {
            const fullPrefixLen = m[0].length - m[1].length
            out += rest.slice(0, fullPrefixLen) + '\n'
            i += m[0].length - 1
            continue
          }
        }
      }
    }

    out += ch
  }

  return out
}

/**
 * Sanitizes common unquoted special characters (parentheses, colons, % signs, commas)
 * inside Mermaid node labels like A[Soil pH (6.5)] -> A["Soil pH (6.5)"] so Mermaid v11
 * parses AI-generated flowcharts reliably without syntax errors.
 */
export function sanitizeMermaidCode(raw: string): string {
  let code = (raw || '').trim()
  code = code.replace(/^```(?:mermaid)?\s*/i, '').replace(/\s*```$/i, '').trim()
  if (!code) return ''

  // Convert escaped literal "\n" sequences into real newlines
  code = code.replace(/\\n/g, '\n')
  // Ensure header (e.g. "flowchart TD") is followed by a newline
  code = code.replace(/^(flowchart\s+[A-Z]{2}|graph\s+[A-Z]{2})[ \t]+/i, '$1\n')
  // Restore line breaks if statements were collapsed onto a single line
  code = splitCollapsedMermaidStatements(code)

  code = code.replace(/([A-Za-z0-9_-]+)\[([^"\[\]{}]+)\]/g, (_m, id, label) => {
    const trimmed = label.trim()
    if (/^[(\[/\\]/.test(trimmed)) return `${id}[${label}]`
    const safeLabel = trimmed.replace(/"/g, "'")
    return `${id}["${safeLabel}"]`
  })

  code = code.replace(/([A-Za-z0-9_-]+)\{([^"{}]+)\}/g, (_m, id, label) => {
    if (label.trim().startsWith('{')) return `${id}{${label}}`
    const safeLabel = label.trim().replace(/"/g, "'")
    return `${id}{"${safeLabel}"}`
  })

  return code
}

function parseSvgNaturalSize(svgHtml: string): { width: number; height: number } {
  if (!svgHtml) return { width: 900, height: 500 }
  const viewBoxMatch = svgHtml.match(/viewBox=["'][\d.-]+\s+[\d.-]+\s+([\d.]+)\s+([\d.]+)["']/i)
  if (viewBoxMatch) {
    const w = parseFloat(viewBoxMatch[1])
    const h = parseFloat(viewBoxMatch[2])
    if (w > 0 && h > 0) return { width: w, height: h }
  }
  const wMatch = svgHtml.match(/\bwidth=["']([\d.]+)(?:px)?["']/i)
  const hMatch = svgHtml.match(/\bheight=["']([\d.]+)(?:px)?["']/i)
  const w = wMatch ? parseFloat(wMatch[1]) : 900
  const h = hMatch ? parseFloat(hMatch[1]) : 500
  return { width: w > 0 ? w : 900, height: h > 0 ? h : 500 }
}

const MIN_ZOOM = 0.25
const MAX_ZOOM = 50 // 50x (5000%) zooming ability

export function MermaidDiagram({ code }: { code: string }) {
  const reactId = useId().replace(/:/g, '_')
  const viewportRef = useRef<HTMLDivElement>(null)
  const [svg, setSvg] = useState<string>('')
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number }>({
    width: 900,
    height: 500,
  })
  const [error, setError] = useState<string | null>(null)
  const [zoom, setZoom] = useState<number>(1)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [isPanning, setIsPanning] = useState(false)
  const panStartRef = useRef<{ x: number; y: number; scrollLeft: number; scrollTop: number } | null>(
    null
  )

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
            useMaxWidth: false, // Render at true readable natural size
            htmlLabels: true,
            curve: 'basis',
            padding: 18,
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
            fontSize: '15px',
          },
        })

        const renderId = `mmd_${reactId}_${Date.now()}`
        await mermaid.parse(cleaned)
        const result = await mermaid.render(renderId, cleaned)
        if (!cancelled) {
          const dims = parseSvgNaturalSize(result.svg)
          setNaturalSize(dims)
          setSvg(result.svg)
          setError(null)

          // Auto-fit initial zoom if chart is wider than container, keeping readable default
          requestAnimationFrame(() => {
            const vp = viewportRef.current
            if (vp && dims.width > 0) {
              const fitRatio = Math.min(1, Math.max(0.35, (vp.clientWidth - 32) / dims.width))
              setZoom(Number(fitRatio.toFixed(2)))
            }
          })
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

  const clampZoom = (val: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number(val.toFixed(2))))

  const handleFitToScreen = () => {
    const vp = viewportRef.current
    if (!vp || naturalSize.width <= 0) {
      setZoom(1)
      return
    }
    const fitRatio = Math.min(1.5, Math.max(MIN_ZOOM, (vp.clientWidth - 32) / naturalSize.width))
    setZoom(Number(fitRatio.toFixed(2)))
    vp.scrollTo({ left: 0, top: 0 })
  }

  const stepZoom = (factor: number) => {
    setZoom(z => clampZoom(z * factor))
  }

  const handleWheel: React.WheelEventHandler<HTMLDivElement> = e => {
    if (!e.ctrlKey && !e.metaKey) return
    e.preventDefault()
    const factor = e.deltaY < 0 ? 1.25 : 0.8
    setZoom(z => clampZoom(z * factor))
  }

  const handleMouseDown: React.MouseEventHandler<HTMLDivElement> = e => {
    if (e.button !== 0 || !viewportRef.current) return
    setIsPanning(true)
    panStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      scrollLeft: viewportRef.current.scrollLeft,
      scrollTop: viewportRef.current.scrollTop,
    }
  }

  const handleMouseMove: React.MouseEventHandler<HTMLDivElement> = e => {
    if (!isPanning || !panStartRef.current || !viewportRef.current) return
    const dx = e.clientX - panStartRef.current.x
    const dy = e.clientY - panStartRef.current.y
    viewportRef.current.scrollLeft = panStartRef.current.scrollLeft - dx
    viewportRef.current.scrollTop = panStartRef.current.scrollTop - dy
  }

  const stopPanning = () => {
    setIsPanning(false)
    panStartRef.current = null
  }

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

  const scaledWidth = Math.max(120, Math.round(naturalSize.width * zoom))
  const scaledHeight = Math.max(100, Math.round(naturalSize.height * zoom))

  return (
    <div
      className={`${
        isFullscreen
          ? 'fixed inset-4 z-50 bg-white rounded-2xl border border-slate-300 shadow-2xl flex flex-col'
          : 'relative rounded-xl border border-slate-200/80 bg-slate-50/40 overflow-hidden'
      }`}
    >
      {/* Zoom & Pan Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-slate-200/70 bg-white/95 shrink-0">
        <div className="flex items-center gap-2 text-[11px] font-semibold text-slate-500">
          <Move className="w-3.5 h-3.5 text-slate-400" />
          <span>Drag to pan • Ctrl + Scroll to zoom (up to 50×)</span>
        </div>

        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={handleFitToScreen}
            className="px-2 py-1 rounded-lg text-[11px] font-bold text-slate-600 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
            title="Fit entire flowchart inside box"
          >
            Fit
          </button>
          <button
            type="button"
            onClick={() => setZoom(1)}
            className={`px-2 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
              Math.abs(zoom - 1) < 0.05
                ? 'bg-emerald-50 text-emerald-700'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
            title="Native 100% readable font size"
          >
            1×
          </button>
          <button
            type="button"
            onClick={() => setZoom(2.5)}
            className="px-2 py-1 rounded-lg text-[11px] font-bold text-slate-600 hover:bg-slate-100 cursor-pointer"
          >
            2.5×
          </button>
          <button
            type="button"
            onClick={() => setZoom(5)}
            className="px-2 py-1 rounded-lg text-[11px] font-bold text-slate-600 hover:bg-slate-100 cursor-pointer"
          >
            5×
          </button>
          <button
            type="button"
            onClick={() => setZoom(15)}
            className="px-2 py-1 rounded-lg text-[11px] font-bold text-slate-600 hover:bg-slate-100 cursor-pointer"
          >
            15×
          </button>

          <div className="h-4 w-px bg-slate-200 mx-1" />

          <button
            type="button"
            onClick={() => stepZoom(0.75)}
            disabled={zoom <= MIN_ZOOM}
            className="p-1.5 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer disabled:opacity-40"
            title="Zoom Out"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="text-[11px] font-extrabold text-slate-700 min-w-[54px] text-center tabular-nums">
            {zoom >= 10 ? `${zoom.toFixed(0)}×` : `${Math.round(zoom * 100)}%`}
          </span>
          <button
            type="button"
            onClick={() => stepZoom(1.4)}
            disabled={zoom >= MAX_ZOOM}
            className="p-1.5 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer disabled:opacity-40"
            title="Zoom In (up to 50×)"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleFitToScreen}
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition-colors cursor-pointer"
            title="Reset View"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setIsFullscreen(prev => !prev)}
            className="p-1.5 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer"
            title={isFullscreen ? 'Exit Fullscreen' : 'Open Fullscreen'}
          >
            {isFullscreen ? (
              <Minimize2 className="w-3.5 h-3.5" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* Scrollable + Drag-to-Pan Diagram Canvas */}
      <div
        ref={viewportRef}
        onWheel={handleWheel}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={stopPanning}
        onMouseLeave={stopPanning}
        className={`overflow-auto p-4 sm:p-6 bg-slate-50/50 ${
          isFullscreen ? 'flex-1' : 'max-h-[70vh]'
        } ${isPanning ? 'cursor-grabbing select-none' : 'cursor-grab'}`}
      >
        {svg ? (
          <div
            style={{ width: `${scaledWidth}px`, height: `${scaledHeight}px` }}
            className="mx-auto [&_svg]:w-full [&_svg]:h-full [&_svg]:max-w-none"
            dangerouslySetInnerHTML={{ __html: svg }}
          />
        ) : (
          <div className="py-10 text-center text-xs font-semibold text-slate-400">
            Rendering flowchart...
          </div>
        )}
      </div>
    </div>
  )
}
