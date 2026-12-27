/**
 * Shared parser, heuristic detector, and AI verifier for tabular / list-style
 * exam questions (e.g., "Match the following" with List I / List II).
 *
 * Rendering follows a 3-tier waterfall:
 *   1. Deterministic parser (instant, zero cost, works on existing raw text)
 *   2. AI-extracted structured layout saved in `questionLayout` (fallback for messy OCR/edge cases)
 *   3. Plain sanitized text
 */

export interface MatchItem {
  key: string
  text: string
}

export interface MatchTableLayout {
  type: 'match_table'
  intro: string
  footer?: string
  headers: [string, string]
  left: MatchItem[]
  right: MatchItem[]
}

export interface StatementListLayout {
  type: 'statement_list'
  intro: string
  footer?: string
  items: MatchItem[]
}

export interface CaseStudyLayout {
  type: 'case_study'
  title?: string
  paragraphs: string[]
  question: string
}

export type QuestionLayout = MatchTableLayout | StatementListLayout | CaseStudyLayout

export interface MatchPair {
  left: string
  right: string
}

const FOOTER_REGEX =
  /(?:^|\n|\s+)((?:choose|select|pick|identify|find|mark)\s+the\s+correct\s+(?:code|option|answer|match|pair|combination|sequence|one|statement)(?:[^:\n.]*[:.?]?)|\bcodes?\s*:)\s*$/i

const LIST_HEADERS_PATTERN =
  '(List[\\s-]*(?:I{1,3}|IV|1|2)|Column[\\s-]*(?:A|B|I{1,3}|1|2)|Group[\\s-]*(?:I{1,3}|1|2)|Set[\\s-]*(?:I{1,3}|1|2))'

function cleanTrailingDelimiter(s: string): string {
  return s.replace(/[\s,;|]+$/g, '').replace(/\s+/g, ' ').trim()
}

function normalizeForMatch(s: string): string {
  return s
    .toLowerCase()
    .replace(/[`*_~]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/**
 * Splits a raw list segment (e.g. "A. Ranikhet disease, B. Marek's disease, ...")
 * strictly on labeled item markers rather than naive commas.
 */
function parseLabeledItems(segment: string): MatchItem[] {
  const text = segment.replace(/\r\n/g, '\n').trim()
  if (!text) return []

  // Supported marker families:
  //   - Uppercase/lowercase letters: A. / A) / (A) / (a)
  //   - Digits: 1. / 1) / (1)
  //   - Roman numerals: I. / II. / III. / IV. / V. / (i) / (ii)
  const markerPatterns: RegExp[] = [
    /(?:^|[\n,;\s])(?:\(([A-H])\)|([A-H])[.)])\s+/g,
    /(?:^|[\n,;\s])(?:\(([1-9][0-9]?)\)|([1-9][0-9]?)[.)])\s+/g,
    /(?:^|[\n,;\s])(?:\((i{1,3}|iv|v|vi{0,3})\)|(I{1,3}|IV|V|VI{0,3}|i{1,3}|iv|v|vi{0,3})[.)])\s+/g,
    /(?:^|[\n,;\s])(?:\(([a-h])\)|([a-h])[.)])\s+/g,
  ]

  for (const re of markerPatterns) {
    re.lastIndex = 0
    const matches: Array<{ key: string; start: number; contentStart: number }> = []
    let m: RegExpExecArray | null
    while ((m = re.exec(text)) !== null) {
      const key = (m[1] || m[2] || '').trim()
      if (!key) continue
      matches.push({
        key,
        start: m.index,
        contentStart: m.index + m[0].length,
      })
    }

    if (matches.length >= 2) {
      const items: MatchItem[] = []
      for (let i = 0; i < matches.length; i++) {
        const cur = matches[i]
        const end = i + 1 < matches.length ? matches[i + 1].start : text.length
        const itemText = cleanTrailingDelimiter(text.slice(cur.contentStart, end))
        if (itemText) {
          items.push({ key: cur.key, text: itemText })
        }
      }
      if (items.length >= 2) {
        // Guard against matching random single-letter initials if first key isn't a typical start
        const firstKey = items[0].key.toLowerCase()
        if (['a', '1', 'i'].includes(firstKey)) {
          return items
        }
      }
    }
  }

  return []
}

function splitSingleKeyAndText(cell: string): MatchItem {
  const cleaned = cell.replace(/\*\*/g, '').trim()
  const m = cleaned.match(/^(?:\(([A-Za-z0-9]+)\)|([A-Za-z0-9]{1,3})[.)])\s+([\s\S]+)$/)
  if (m) {
    return { key: (m[1] || m[2]).trim(), text: m[3].trim() }
  }
  return { key: '', text: cleaned }
}

function parseMarkdownPipeTable(raw: string): MatchTableLayout | null {
  const lines = raw.replace(/\r\n/g, '\n').split('\n')
  let tableStart = -1
  let tableEnd = -1

  for (let i = 0; i < lines.length - 2; i++) {
    const line = lines[i].trim()
    const sep = lines[i + 1].trim()
    if (
      line.includes('|') &&
      /^\|?\s*:?-{2,}:?\s*\|\s*:?-{2,}:?\s*\|?/.test(sep)
    ) {
      tableStart = i
      let j = i + 2
      while (j < lines.length && lines[j].trim().includes('|')) {
        j++
      }
      tableEnd = j
      break
    }
  }

  if (tableStart === -1 || tableEnd <= tableStart + 2) return null

  const splitRow = (row: string) =>
    row
      .trim()
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .split('|')
      .map(c => c.trim())

  const headerCells = splitRow(lines[tableStart])
  if (headerCells.length !== 2) return null

  const left: MatchItem[] = []
  const right: MatchItem[] = []

  for (let i = tableStart + 2; i < tableEnd; i++) {
    const cells = splitRow(lines[i])
    if (cells.length !== 2) continue
    if (cells[0]) left.push(splitSingleKeyAndText(cells[0]))
    if (cells[1]) right.push(splitSingleKeyAndText(cells[1]))
  }

  if (left.length < 2 || right.length < 2) return null

  const intro = lines.slice(0, tableStart).join('\n').replace(/\*\*/g, '').trim()
  const footer = lines.slice(tableEnd).join('\n').trim() || undefined

  return {
    type: 'match_table',
    intro,
    footer,
    headers: [headerCells[0] || 'List I', headerCells[1] || 'List II'],
    left,
    right,
  }
}

function extractFooter(text: string): { body: string; footer?: string } {
  const m = text.match(FOOTER_REGEX)
  if (!m || m.index === undefined) return { body: text.trim() }
  const footer = m[1].trim()
  const body = text.slice(0, m.index).trim()
  return { body, footer: footer || undefined }
}

function parseListIPair(raw: string): MatchTableLayout | null {
  const text = raw.replace(/\r\n/g, '\n').trim()
  const firstHeaderRe = new RegExp(`(?:^|\\n|\\s+)${LIST_HEADERS_PATTERN}\\s*[:\\-–]\\s*`, 'i')
  const firstMatch = firstHeaderRe.exec(text)
  if (!firstMatch || firstMatch.index === undefined) return null

  const intro = text.slice(0, firstMatch.index).replace(/\*\*/g, '').trim()
  const header1 = firstMatch[1].replace(/\s+/g, ' ').trim()
  const afterFirst = text.slice(firstMatch.index + firstMatch[0].length)

  const secondHeaderRe = new RegExp(`(?:^|\\n|\\s+)${LIST_HEADERS_PATTERN}\\s*[:\\-–]\\s*`, 'i')
  const secondMatch = secondHeaderRe.exec(afterFirst)
  if (!secondMatch || secondMatch.index === undefined) return null

  const header2 = secondMatch[1].replace(/\s+/g, ' ').trim()
  const rawList1 = afterFirst.slice(0, secondMatch.index).trim()
  const afterSecond = afterFirst.slice(secondMatch.index + secondMatch[0].length).trim()

  const { body: rawList2, footer } = extractFooter(afterSecond)

  const left = parseLabeledItems(rawList1)
  const right = parseLabeledItems(rawList2)

  if (left.length < 2 || right.length < 2) return null

  return {
    type: 'match_table',
    intro,
    footer,
    headers: [header1, header2],
    left,
    right,
  }
}

const CASE_STUDY_START_RE = /^(Case\s+Study(?:\s+\d+)?\s*[:\-–]\s*[^.?!\n]{3,90}?)(?=\s+(?:[A-Z][a-z]+|An|A|The|In|On|During|At|Suppose|Consider|Assume|While|When|Farmer|Farmers)\b)/i

const CASE_STUDY_QUESTION_LEAD_RE =
  /((?:Which|What|Who|Where|When|Why|How|Identify|Select|Choose|Based\s+on\s+(?:the\s+)?(?:above|case|passage|scenario|information)|From\s+the\s+(?:above|case|passage|scenario))[^.]*\??\s*)$/i

function splitIntoReadableParagraphs(passage: string): string[] {
  const normalized = passage.replace(/\r\n/g, '\n').trim()
  if (!normalized) return []

  // Preserve intentional line breaks first
  if (normalized.includes('\n')) {
    const blocks = normalized
      .split(/\n+/)
      .map(b => b.trim())
      .filter(Boolean)
    if (blocks.length >= 2) return blocks
  }

  // Auto-break long single-block passages at clear narrative/step transitions
  const withBreaks = normalized.replace(
    /\s+(?=(?:First(?:ly)?,|Second(?:ly)?,|Third(?:ly)?,|Finally,|Lastly,|At the same time,|Later,|Subsequently,|Meanwhile,|However,|Moreover,|Furthermore,|Therefore,|Additionally,|In contrast,|On the other hand,|To correct|To address)\b)/gi,
    '\n'
  )

  const parts = withBreaks
    .split('\n')
    .map(p => p.trim())
    .filter(Boolean)
  if (parts.length >= 2) return parts

  // Fallback: chunk long passages into ~2-3 sentence paragraphs
  const sentences = normalized.match(/[^.!?]+[.!?]+(?:\s|$)/g)
  if (!sentences || sentences.length <= 3) return [normalized]
  const out: string[] = []
  for (let i = 0; i < sentences.length; i += 2) {
    out.push(sentences.slice(i, i + 2).join('').trim())
  }
  return out
}

function parseCaseStudy(raw: string): CaseStudyLayout | null {
  const text = raw.replace(/\r\n/g, '\n').trim()
  const hasCaseHeader = /^Case\s+Study\b/i.test(text)
  if (!hasCaseHeader && text.length < 420) return null

  let title: string | undefined
  let body = text

  const titleMatch = text.match(CASE_STUDY_START_RE)
  if (titleMatch) {
    title = titleMatch[1].replace(/[:\-–\s]+$/, '').trim()
    body = text.slice(titleMatch[0].length).trim()
  }

  // Extract trailing question sentence(s)
  let question = ''
  let passage = body

  // Look for the last sentence boundary followed by a question lead
  const qIndex = body.search(
    /(?:[.!]\s+|\n+)((?:Which|What|Who|Where|When|Why|How|Identify|Select|Choose|Based\s+on\s+(?:the\s+)?(?:above|case|passage|scenario|information)|From\s+the\s+(?:above|case|passage|scenario))\b[\s\S]*)$/i
  )
  if (qIndex !== -1) {
    const afterPunct = body.slice(qIndex).replace(/^[.!\s]+/, '').trim()
    if (afterPunct.length >= 12 && afterPunct.length <= 420) {
      passage = body.slice(0, qIndex + 1).trim()
      question = afterPunct
    }
  } else {
    const trailing = body.match(CASE_STUDY_QUESTION_LEAD_RE)
    if (trailing && trailing.index !== undefined && trailing.index > 60) {
      passage = body.slice(0, trailing.index).trim()
      question = trailing[1].trim()
    }
  }

  if (!passage || passage.length < 120) return null
  if (!hasCaseHeader && !question) return null

  return {
    type: 'case_study',
    title,
    paragraphs: splitIntoReadableParagraphs(passage),
    question,
  }
}

/**
 * Deterministic parser for clean "Match the following" / tabular / case study questions.
 * Returns null if the question cannot be parsed cleanly and safely.
 */
export function parseQuestionLayout(rawText?: string | null): QuestionLayout | null {
  if (!rawText) return null
  const text = String(rawText).replace(/\r\n/g, '\n').trim()
  if (text.length < 20) return null

  const fromPipe = parseMarkdownPipeTable(text)
  if (fromPipe) return fromPipe

  const fromLists = parseListIPair(text)
  if (fromLists) return fromLists

  const fromCase = parseCaseStudy(text)
  if (fromCase) return fromCase

  return null
}

/**
 * Heuristic detector used during AI enrichment to decide whether to ask
 * the model to extract a structured table ONLY when deterministic parsing fails.
 */
export function looksLikeTabularQuestion(rawText?: string | null): boolean {
  if (!rawText) return false
  const text = String(rawText).toLowerCase()

  const strongKeywords = [
    /\bmatch\s+the\s+following\b/,
    /\bmatch\s+list\b/,
    /\bmatch\s+column\b/,
    /\blist[\s-]*(?:i|1)\b/,
    /\blist[\s-]*(?:ii|2)\b/,
    /\bcolumn[\s-]*(?:a|i|1)\b/,
    /\bcolumn[\s-]*(?:b|ii|2)\b/,
    /\bchoose\s+the\s+correct\s+code\b/,
    /\bselect\s+the\s+correct\s+code\b/,
    /\bcorrectly\s+matched\b/,
    /\bmatch\s+each\b/,
    /\bpair(?:s)?\s+given\s+below\b/,
  ]

  let score = 0
  for (const re of strongKeywords) {
    if (re.test(text)) score++
  }

  return score >= 1
}

function isValidMatchItemArray(val: unknown): val is MatchItem[] {
  if (!Array.isArray(val) || val.length < 2 || val.length > 12) return false
  return val.every(
    item =>
      item &&
      typeof item === 'object' &&
      typeof (item as any).key === 'string' &&
      typeof (item as any).text === 'string' &&
      (item as any).text.trim().length > 0
  )
}

/**
 * Validates an AI-extracted `questionLayout` object and verifies that every
 * item's text appears verbatim (up to whitespace/punctuation) in `rawText`.
 * Returns null if invalid or if the model paraphrased/hallucinated content.
 */
export function verifyAiQuestionLayout(
  rawText: string,
  candidate: unknown
): QuestionLayout | null {
  if (!candidate || typeof candidate !== 'object') return null
  const obj = candidate as Record<string, unknown>
  const normalizedSource = normalizeForMatch(rawText)

  if (obj.type === 'match_table') {
    const headers = obj.headers
    const left = obj.left
    const right = obj.right
    if (
      !Array.isArray(headers) ||
      headers.length !== 2 ||
      typeof headers[0] !== 'string' ||
      typeof headers[1] !== 'string'
    ) {
      return null
    }
    if (!isValidMatchItemArray(left) || !isValidMatchItemArray(right)) return null

    // Anti-hallucination check: every extracted item must exist in the original question text
    for (const item of [...left, ...right]) {
      const normItem = normalizeForMatch(item.text)
      if (!normItem || !normalizedSource.includes(normItem)) {
        return null
      }
    }

    const intro = typeof obj.intro === 'string' ? obj.intro.trim() : ''
    if (intro) {
      const normIntro = normalizeForMatch(intro)
      if (normIntro.length >= 6 && !normalizedSource.includes(normIntro)) {
        return null
      }
    }

    const footer =
      typeof obj.footer === 'string' && obj.footer.trim().length > 0
        ? obj.footer.trim()
        : undefined

    return {
      type: 'match_table',
      intro,
      footer,
      headers: [headers[0].trim() || 'List I', headers[1].trim() || 'List II'],
      left: left.map(i => ({ key: i.key.trim(), text: i.text.trim() })),
      right: right.map(i => ({ key: i.key.trim(), text: i.text.trim() })),
    }
  }

  if (obj.type === 'statement_list') {
    const items = obj.items
    if (!isValidMatchItemArray(items)) return null

    for (const item of items) {
      const normItem = normalizeForMatch(item.text)
      if (!normItem || !normalizedSource.includes(normItem)) {
        return null
      }
    }

    const intro = typeof obj.intro === 'string' ? obj.intro.trim() : ''
    const footer =
      typeof obj.footer === 'string' && obj.footer.trim().length > 0
        ? obj.footer.trim()
        : undefined

    return {
      type: 'statement_list',
      intro,
      footer,
      items: items.map(i => ({ key: i.key.trim(), text: i.text.trim() })),
    }
  }

  return null
}

/**
 * Safely extracts stored `QuestionLayout` from a DB JSON column value.
 */
export function coerceQuestionLayout(val: unknown): QuestionLayout | null {
  if (!val || typeof val !== 'object') return null
  const obj = val as Record<string, unknown>
  if (obj.type === 'match_table') {
    if (
      Array.isArray(obj.headers) &&
      obj.headers.length === 2 &&
      isValidMatchItemArray(obj.left) &&
      isValidMatchItemArray(obj.right)
    ) {
      return obj as unknown as MatchTableLayout
    }
  }
  if (obj.type === 'statement_list' && isValidMatchItemArray(obj.items)) {
    return obj as unknown as StatementListLayout
  }
  return null
}

/**
 * Parses an answer code like "A-4, B-2, C-3, D-1" into pairs for display in Analysis mode.
 */
export function parseMatchPairs(optionText?: string | null): MatchPair[] {
  if (!optionText) return []
  const pairs: MatchPair[] = []
  const re = /\(?([A-H])\)?\s*(?:-|–|—|→|:|=)\s*\(?([1-9][0-9]?|[iI]{1,3}|iv|IV|v|V)\)?/g
  let m: RegExpExecArray | null
  while ((m = re.exec(optionText)) !== null) {
    pairs.push({ left: m[1].toUpperCase(), right: m[2] })
  }
  return pairs.length >= 2 ? pairs : []
}
