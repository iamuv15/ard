'use client'

import React from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import 'katex/dist/katex.min.css'

interface FormattedExplanationProps {
  text: string
  className?: string
}

/**
 * Normalizes AI-generated LaTeX quirks before remark-math / KaTeX parses it:
 * - Repairs JSON-eaten escape sequences (\t -> tab before ext/imes/heta/au/an/o/op/riangle,
 *   \f -> formfeed before rac/orall/lat, \b -> backspace before eta/ar/egin/old/f/ox/ullet,
 *   \r -> CR before ho/ight/m/equires/ule, \n -> LF before u/eq/ot/i/abla/eg/leq/geq/sim)
 * - Repairs unclosed single-$ math spans like `1.1 to 1.4 $\text{g/cm}^3`
 * - Converts \[...\] -> $$...$$ and \(...\) -> $...$
 * - Repairs mismatched delimiters ($$...$ -> $$...$$, $...$$ -> $$...$$)
 * - Unwraps double-escaped backslashes (\\frac -> \frac, \\text -> \text)
 */
function normalizeLatex(input: string): string {
  let text = input
    // 1. Restore control chars eaten when AI emitted unescaped \t, \r, \f, \b inside JSON strings
    .replace(/\t(ext(?:bf|it|rm|sf|tt)?(?=\{)|imes\b|heta\b|au\b|an\b|riangle\b|o\b|op\b)/g, '\\t$1')
    .replace(/\f(rac(?=\{)|orall\b|lat\b|box\b)/g, '\\f$1')
    .replace(/\x08(eta\b|ar\b|egin\b|old\b|f\b|ox\b|ullet\b|inom\b|ig\b|matrix\b|oldsymbol\b|ot\b)/g, '\\b$1')
    .replace(/\r(ho(?=[^a-zA-Z]|$)|ightleftharpoons\b|ightarrow\b|ight\b|m(?=\{)|ule\b|equires\b|angle\b|ceil\b|floor\b)/g, '\\r$1')
    // 2. Restore `\t`/`\r`/`\f`/`\b` that were already turned into a literal space inside `$ ... $`
    .replace(/\$([ ]+)(ext\{[^}]*\}(?:[_^]\{?[0-9a-zA-Z+-]+\}?)?)/g, (_, _sp, inner) => `$\\t${inner}`)
    .replace(/\$([ ]+)(ho(?:[_^]\{?[a-zA-Z0-9]+\}?)?)(?=\$)/g, (_, _sp, inner) => `$\\r${inner}`)
    .replace(/\$([ ]+)(imes|heta|rac\{|eta)\b/g, (_, _sp, cmd) =>
      cmd === 'rac{' ? `$\\f${cmd}` : cmd === 'eta' ? `$\\b${cmd}` : `$\\t${cmd}`
    )
    // 3. Un-double-escape common LaTeX commands
    .replace(/\\\\(frac|text|times|left|right|sqrt|sum|leq|geq|approx|rightarrow|cdot|div|pm|alpha|beta|gamma|mu|sigma|Delta|circ|mathrm|mathbf|rho|theta|tau|nu|neq|nabla)/g, '\\$1')
    // 4. Close unclosed `$\\text{...}^n` when trailing `$` is missing before space/punctuation/EOL
    .replace(/(\$(?:[^$\n]*?)\\text\{[^}]*\}(?:[_^]\{?[0-9a-zA-Z+-]+\}?)?)(?=\s|$|[.,;:)])/g, (m, g1, offset, full) => {
      // Only close if the opening `$` wasn't already balanced by a closing `$` later on the line
      const after = full.slice(offset + g1.length)
      if (/^[^$\n]*\$/.test(after)) return g1
      return `${g1}$`
    })
    // 5. Bracket / paren delimiters -> dollar delimiters
    .replace(/\\\[([\s\S]*?)\\\]/g, (_, inner) => `\n\n$$\n${inner.trim()}\n$$\n\n`)
    .replace(/\\\(([\s\S]*?)\\\)/g, (_, inner) => `$${inner.trim()}$`)

  // Fix mismatched $$ ... $ (starts with $$ and closes with a single $)
  text = text.replace(/\$\$([^$\n]+)\$(?!\$)/g, (_, inner) => `$$${inner.trim()}$$`)
  // Fix mismatched $ ... $$ (starts with single $ and closes with $$)
  text = text.replace(/(?<!\$)\$([^$\n]+)\$\$/g, (_, inner) => `$$${inner.trim()}$$`)

  // Ensure display math blocks sit on their own lines so remark-math renders them cleanly
  text = text.replace(/\$\$([\s\S]*?)\$\$/g, (_, inner) => `\n\n$$\n${inner.trim()}\n$$\n\n`)

  return text
}

export function FormattedExplanation({ text, className = '' }: FormattedExplanationProps) {
  if (!text) return null

  // Clean any leftover [cite: xx] citation tags from raw text and normalize LaTeX
  const cleanedText = normalizeLatex(text.replace(/\[cite:\s*\d+\]/gi, '').trim())

  return (
    <div className={`max-w-none text-slate-800 leading-relaxed [&_.katex-display]:overflow-x-auto [&_.katex-display]:py-3 [&_.katex-display]:px-4 [&_.katex-display]:my-3 [&_.katex-display]:rounded-xl [&_.katex-display]:bg-slate-50 [&_.katex-display]:border [&_.katex-display]:border-slate-200 ${className}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[rehypeKatex]}
        components={{
          table: ({ children }) => (
            <div className="overflow-x-auto my-3.5 rounded-xl border border-slate-250 bg-white shadow-xs">
              <table className="w-full text-left text-xs md:text-sm border-collapse">
                {children}
              </table>
            </div>
          ),
          thead: ({ children }) => (
            <thead className="bg-slate-100/90 text-slate-900 border-b border-slate-200">
              {children}
            </thead>
          ),
          th: ({ children }) => (
            <th className="px-3.5 py-2.5 font-bold text-xs uppercase tracking-wider text-slate-900 border-r last:border-r-0 border-slate-200">
              {children}
            </th>
          ),
          td: ({ children }) => (
            <td className="px-3.5 py-2.5 border-t border-slate-200 border-r last:border-r-0 border-slate-200 text-slate-800 font-medium">
              {children}
            </td>
          ),
          strong: ({ children }) => (
            <strong className="font-bold text-slate-950">
              {children}
            </strong>
          ),
          em: ({ children }) => (
            <em className="italic text-slate-900 font-serif">
              {children}
            </em>
          ),
          ul: ({ children }) => (
            <ul className="list-disc list-outside ml-4 space-y-1.5 my-2.5 text-slate-850">
              {children}
            </ul>
          ),
          ol: ({ children }) => (
            <ol className="list-decimal list-outside ml-4 space-y-1.5 my-2.5 text-slate-850">
              {children}
            </ol>
          ),
          li: ({ children }) => (
            <li className="leading-relaxed text-slate-800 text-xs md:text-sm">
              {children}
            </li>
          ),
          blockquote: ({ children }) => (
            <blockquote className="border-l-4 border-amber-500 bg-amber-50/90 px-3.5 py-2.5 rounded-r-xl my-3 text-xs md:text-sm text-amber-950 font-medium shadow-2xs">
              {children}
            </blockquote>
          ),
          h3: ({ children }) => {
            const textContent = React.Children.toArray(children)
              .map(c => (typeof c === 'string' ? c : ''))
              .join('')
            const headingId = textContent
              ? textContent
                  .toLowerCase()
                  .replace(/[^a-z0-9]+/g, '-')
                  .replace(/(^-|-$)/g, '')
              : undefined
            return (
              <h3
                id={headingId}
                className="font-black text-sm md:text-base text-slate-900 mt-6 mb-2 flex items-center gap-1.5 tracking-tight border-b border-slate-200/70 pb-1 scroll-mt-24"
              >
                {children}
              </h3>
            )
          },
          h4: ({ children }) => {
            const textContent = React.Children.toArray(children)
              .map(c => (typeof c === 'string' ? c : ''))
              .join('')
            const headingId = textContent
              ? textContent
                  .toLowerCase()
                  .replace(/[^a-z0-9]+/g, '-')
                  .replace(/(^-|-$)/g, '')
              : undefined
            return (
              <h4
                id={headingId}
                className="font-bold text-xs md:text-sm text-slate-900 mt-3 mb-1 scroll-mt-24"
              >
                {children}
              </h4>
            )
          },
          p: ({ children }) => (
            <p className="my-2 leading-relaxed text-xs md:text-sm text-slate-800 font-normal">
              {children}
            </p>
          ),
          code: ({ children }) => (
            <code className="px-1.5 py-0.5 rounded bg-slate-100 font-mono text-xs text-purple-700 font-semibold border border-slate-200">
              {children}
            </code>
          )
        }}
      >
        {cleanedText}
      </ReactMarkdown>
    </div>
  )
}
