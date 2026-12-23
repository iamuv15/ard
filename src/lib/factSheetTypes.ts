export interface FactSheetItem {
  id: string
  term: string
  definition: string
  examTag?: string | null
  note?: string | null
  simplified?: string | null
  imageUrl?: string | null
  videoUrl?: string | null
}

export interface FactSheetBulletBlock {
  id: string
  type: 'bullet_list'
  heading?: string | null
  items: FactSheetItem[]
}

export interface FactSheetTableBlock {
  id: string
  type: 'table'
  heading?: string | null
  headers: string[]
  rows: string[][]
}

export type FactSheetBlock = FactSheetBulletBlock | FactSheetTableBlock

export interface FactSheetRecord {
  id: number
  title: string
  chapterId: number | null
  blocksJson: FactSheetBlock[]
  ytSuffix: string
  isPublished: boolean
  createdAt: string
  updatedAt: string
  chapter?: { id: number; name: string } | null
}

export function buildYouTubeSearchUrl(term: string, suffix = 'agriculture explained'): string {
  const cleanTerm = term.trim()
  const cleanSuffix = suffix.trim()
  const query = cleanSuffix ? `${cleanTerm} ${cleanSuffix}` : cleanTerm
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`
}

export function makeFactSheetId(prefix = 'fs'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
}
