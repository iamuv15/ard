'use client'

import { useRef, useState } from 'react'
import Link from 'next/link'
import {
  ArrowLeft,
  Sparkles,
  Loader2,
  Plus,
  Trash2,
  Edit3,
  Eye,
  EyeOff,
  CheckCircle2,
  AlertCircle,
  Globe,
  Table2,
  GitBranch,
  ArrowUp,
  ArrowDown,
  Save,
  ExternalLink,
  X,
  GripVertical,
  GripHorizontal,
  Camera,
  Upload,
  CheckSquare,
  Square,
  Database,
  RefreshCw,
  Wand2,
  RotateCcw,
  Lock,
  Unlock,
  BarChart3,
  ShieldCheck,
  FileText,
} from 'lucide-react'
import {
  RevisionAssetCard,
  type RevisionAssetItem,
  type TableRevisionContent,
  type FlowchartRevisionContent,
} from '@/components/revision/RevisionAssetCard'

type GapRecommendation = {
  title: string
  topic: string
  assetType: 'TABLE' | 'COMPARISON' | 'MATRIX' | 'FLOWCHART'
  priority: 'HIGH' | 'MEDIUM'
  whyHighYield: string
  draftPrompt: string
}

type ValueAdditionItem = {
  id: string
  category: string
  title: string
  detail: string
}

type PhotoAnalysisResult = {
  extractedTitle: string
  detectedTopic: string
  recommendedFormat: 'TABLE' | 'COMPARISON' | 'MATRIX' | 'FLOWCHART'
  formatReason: string
  extractedContent: string
  valueAdditions: ValueAdditionItem[]
}

async function compressImageFile(
  file: File
): Promise<{ dataUrl: string; mimeType: string }> {
  const objectUrl = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('Failed to load selected image'))
      el.src = objectUrl
    })

    const maxDim = 1350
    let width = img.naturalWidth || img.width
    let height = img.naturalHeight || img.height
    if (width > maxDim || height > maxDim) {
      if (width >= height) {
        height = Math.round((height * maxDim) / width)
        width = maxDim
      } else {
        width = Math.round((width * maxDim) / height)
        height = maxDim
      }
    }

    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Canvas unavailable')
    ctx.drawImage(img, 0, 0, width, height)

    const dataUrl = canvas.toDataURL('image/jpeg', 0.82)
    return { dataUrl, mimeType: 'image/jpeg' }
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}

type LedgerStatusInfo = {
  questionCount: number
  currentQuestionCount: number
  totalFacts: number
  syncedAt: string | null
  stale: boolean
}

type AuditGapResult = {
  coverageSummary: string
  missingColumns: Array<{ id: string; columnName: string; reason: string; questionCount?: number }>
  missingRows: Array<{ id: string; rowLabel: string; reason: string; questionCount?: number }>
  missingFacts: Array<{ id: string; title: string; detail: string; questionCount?: number }>
}

function stripQuestionCitations(text: string, preserveNewlines = false): string {
  if (!text) return text
  const ws = preserveNewlines ? '[ \\t]' : '\\s'
  return text
    .replace(new RegExp(`${ws}*\\(${ws}*Q#\\d+(?:${ws}*,${ws}*Q#\\d+)*${ws}*\\)`, 'gi'), '')
    .replace(new RegExp(`${ws}*\\[${ws}*Q#\\d+(?:${ws}*,${ws}*Q#\\d+)*${ws}*\\]`, 'gi'), '')
    .replace(new RegExp(`(?:${ws}*\\+${ws}*|${ws}*,${ws}*|${ws}*;${ws}*|${ws}+)Q#\\d+(?:${ws}*,${ws}*Q#\\d+)*`, 'gi'), '')
    .replace(preserveNewlines ? /[ \t]{2,}/g : /\s{2,}/g, ' ')
    .trim()
}

function cleanContentQNumbers(
  content: TableRevisionContent | FlowchartRevisionContent
): TableRevisionContent | FlowchartRevisionContent {
  const rec = content as Record<string, unknown>
  if (Array.isArray(rec.rows)) {
    const tbl = content as TableRevisionContent
    return {
      ...tbl,
      columns: (tbl.columns || []).map(c => stripQuestionCitations(c)),
      rows: (tbl.rows || []).map(r => r.map(cell => stripQuestionCitations(cell))),
      keyTakeaway: tbl.keyTakeaway ? stripQuestionCitations(tbl.keyTakeaway) : tbl.keyTakeaway,
      notes: tbl.notes ? stripQuestionCitations(tbl.notes) : tbl.notes,
    }
  }
  const fl = content as FlowchartRevisionContent
  return {
    ...fl,
    mermaidCode: stripQuestionCitations(fl.mermaidCode || '', true),
    keyTakeaway: fl.keyTakeaway ? stripQuestionCitations(fl.keyTakeaway) : fl.keyTakeaway,
    legend: fl.legend ? stripQuestionCitations(fl.legend) : fl.legend,
  }
}

type DraftAsset = {
  id?: number
  topic: string
  title: string
  subtitle: string
  assetType: 'TABLE' | 'COMPARISON' | 'MATRIX' | 'FLOWCHART'
  keywordsText: string
  content: TableRevisionContent | FlowchartRevisionContent
  sourcePrompt?: string
  aiGenerated?: boolean
}

function emptyTableDraft(defaultTopic: string): DraftAsset {
  return {
    topic: defaultTopic,
    title: '',
    subtitle: '',
    assetType: 'TABLE',
    keywordsText: '',
    content: {
      columns: ['Parameter / Entity', 'Characteristic 1', 'Characteristic 2'],
      rows: [
        ['Item 1', '', ''],
        ['Item 2', '', ''],
      ],
      keyTakeaway: '',
      notes: '',
    },
    aiGenerated: false,
  }
}

function emptyFlowchartDraft(defaultTopic: string): DraftAsset {
  return {
    topic: defaultTopic,
    title: '',
    subtitle: '',
    assetType: 'FLOWCHART',
    keywordsText: '',
    content: {
      mermaidCode: `flowchart TD\n  A["Start Concept"] --> B["Condition A"]\n  A --> C["Condition B"]`,
      keyTakeaway: '',
      legend: '',
    },
    aiGenerated: false,
  }
}

export function AdminRevisionStudio({
  chapter,
  topics,
  initialAssets,
  initialLedgerStatus,
}: {
  chapter: { id: number; name: string; emoji: string }
  topics: string[]
  initialAssets: RevisionAssetItem[]
  initialLedgerStatus?: LedgerStatusInfo
}) {
  const defaultTopic = topics[0] || chapter.name
  const [assets, setAssets] = useState<RevisionAssetItem[]>(initialAssets)

  // Deep Chapter Quiz Knowledge Ledger state
  const [ledgerStatus, setLedgerStatus] = useState<LedgerStatusInfo>(
    initialLedgerStatus || {
      questionCount: 0,
      currentQuestionCount: 0,
      totalFacts: 0,
      syncedAt: null,
      stale: true,
    }
  )
  const [deepScanning, setDeepScanning] = useState(false)
  const [scanProgress, setScanProgress] = useState<{
    completedChunks: number
    totalChunks: number
    processedQuestions: number
    totalQuestions: number
  } | null>(null)
  const [scanError, setScanError] = useState<string | null>(null)

  // Recommender state
  const [recommending, setRecommending] = useState(false)
  const [recommendError, setRecommendError] = useState<string | null>(null)
  const [gapSummary, setGapSummary] = useState<string | null>(null)
  const [webGrounded, setWebGrounded] = useState(false)
  const [recommendations, setRecommendations] = useState<GapRecommendation[]>([])

  // Generator state
  const [builderMode, setBuilderMode] = useState<'PROMPT' | 'PHOTO'>('PROMPT')
  const [prompt, setPrompt] = useState('')
  const [genType, setGenType] = useState<'AUTO' | 'TABLE' | 'COMPARISON' | 'MATRIX' | 'FLOWCHART'>('AUTO')
  const [genTopic, setGenTopic] = useState<string>(defaultTopic)
  const [generating, setGenerating] = useState(false)
  const [genError, setGenError] = useState<string | null>(null)

  // Photo-to-Revision state (supports multiple photos)
  const [uploadedPhotos, setUploadedPhotos] = useState<
    Array<{ id: string; dataUrl: string; mimeType: string; name: string }>
  >([])
  const [photoFocus, setPhotoFocus] = useState<string>('')
  const [analyzingPhoto, setAnalyzingPhoto] = useState(false)
  const [photoAnalysis, setPhotoAnalysis] = useState<PhotoAnalysisResult | null>(null)
  const [editedExtractedText, setEditedExtractedText] = useState('')
  const [approvedAdditionIds, setApprovedAdditionIds] = useState<Set<string>>(() => new Set())
  const [adminPhotoTweaks, setAdminPhotoTweaks] = useState('')

  // Draft Editor state
  const [draft, setDraft] = useState<DraftAsset | null>(null)
  const [previousDraft, setPreviousDraft] = useState<DraftAsset | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveMessage, setSaveMessage] = useState<string | null>(null)
  const [dragColIdx, setDragColIdx] = useState<number | null>(null)
  const [dropColIdx, setDropColIdx] = useState<number | null>(null)
  const [dragRowIdx, setDragRowIdx] = useState<number | null>(null)
  const [dropRowIdx, setDropRowIdx] = useState<number | null>(null)

  // Surgical Refiner & Quiz Auditor state
  const [refineInstruction, setRefineInstruction] = useState('')
  const [lockStructure, setLockStructure] = useState(true)
  const [refining, setRefining] = useState(false)
  const [refineSummary, setRefineSummary] = useState<string | null>(null)
  const [refineError, setRefineError] = useState<string | null>(null)
  const [auditing, setAuditing] = useState(false)
  const [auditResult, setAuditResult] = useState<AuditGapResult | null>(null)
  const [selectedAuditColIds, setSelectedAuditColIds] = useState<Set<string>>(() => new Set())
  const [selectedAuditRowIds, setSelectedAuditRowIds] = useState<Set<string>>(() => new Set())
  const [selectedAuditFactIds, setSelectedAuditFactIds] = useState<Set<string>>(() => new Set())
  const [deepVerifying, setDeepVerifying] = useState(false)
  const [verifyProgress, setVerifyProgress] = useState<{
    batchIdx: number
    totalBatches: number
    totalMatchedMcqs: number
    cooldownSeconds: number
  } | null>(null)
  const verifyAbortRef = useRef(false)

  // Chapter-Wide Smart Knowledge Router state
  const [smartScanning, setSmartScanning] = useState(false)
  const [smartScanProgress, setSmartScanProgress] = useState<{
    batchIdx: number
    totalBatches: number
    totalQuestions: number
    cooldownSeconds: number
  } | null>(null)
  const smartScanAbortRef = useRef(false)
  const [uncoveredFacts, setUncoveredFacts] = useState<
    Array<{
      id: string
      title: string
      detail: string
      suggestedTier: string
      targetSheetTitle: string
      questionCount: number
    }>
  >([])
  const [selectedSmartFactIds, setSelectedSmartFactIds] = useState<Set<string>>(() => new Set())
  const [smartRouting, setSmartRouting] = useState(false)
  const [smartRouteStatus, setSmartRouteStatus] = useState<string | null>(null)
  const [smartRouteActions, setSmartRouteActions] = useState<
    Array<{ tier: string; sheetTitle: string; summary: string }>
  >([])
  const [smartError, setSmartError] = useState<string | null>(null)

  const reorderTableColumn = (fromIdx: number, toIdx: number) => {
    if (!draft || draft.assetType === 'FLOWCHART' || fromIdx === toIdx) return
    const tbl = draft.content as TableRevisionContent
    const cols = [...(tbl.columns || [])]
    if (fromIdx < 0 || toIdx < 0 || fromIdx >= cols.length || toIdx >= cols.length) return

    const [movedCol] = cols.splice(fromIdx, 1)
    cols.splice(toIdx, 0, movedCol)

    const nextRows = (tbl.rows || []).map(r => {
      const padded = Array.from({ length: cols.length }, (_, i) => r[i] ?? '')
      const [movedCell] = padded.splice(fromIdx, 1)
      padded.splice(toIdx, 0, movedCell)
      return padded
    })

    setDraft({
      ...draft,
      content: { ...tbl, columns: cols, rows: nextRows },
    })
  }

  const reorderTableRow = (fromIdx: number, toIdx: number) => {
    if (!draft || draft.assetType === 'FLOWCHART' || fromIdx === toIdx) return
    const tbl = draft.content as TableRevisionContent
    const nextRows = (tbl.rows || []).map(r => [...r])
    if (fromIdx < 0 || toIdx < 0 || fromIdx >= nextRows.length || toIdx >= nextRows.length) return

    const [movedRow] = nextRows.splice(fromIdx, 1)
    nextRows.splice(toIdx, 0, movedRow)

    setDraft({
      ...draft,
      content: { ...tbl, rows: nextRows },
    })
  }

  const refreshAssets = async () => {
    const res = await fetch(`/ard/api/chapters/${chapter.id}/revision?includeDrafts=true`)
    if (res.ok) {
      const data = await res.json()
      if (Array.isArray(data.assets)) setAssets(data.assets)
    }
  }

  const handleRecommend = async () => {
    setRecommending(true)
    setRecommendError(null)
    try {
      const res = await fetch(`/ard/api/admin/chapters/${chapter.id}/revision/recommend`, {
        method: 'POST',
      })
      const data = await res.json()
      if (!res.ok) {
        setRecommendError(data.error || 'Failed to analyze chapter gaps')
        return
      }
      setGapSummary(data.chapterGapSummary || null)
      setWebGrounded(Boolean(data.webGrounded))
      setRecommendations(Array.isArray(data.recommendations) ? data.recommendations : [])
      refreshLedgerStatus()
    } catch {
      setRecommendError('Network error while running Exam-Gap Recommender')
    } finally {
      setRecommending(false)
    }
  }

  const handleGenerate = async (overridePrompt?: string, overrideType?: string, overrideTopic?: string) => {
    const usePrompt = (overridePrompt ?? prompt).trim()
    const useType = (overrideType ?? genType).toUpperCase()
    const useTopic = (overrideTopic ?? genTopic).trim()
    if (usePrompt.length < 4) {
      setGenError('Please enter a prompt describing the table or flowchart you want.')
      return
    }

    setGenerating(true)
    setGenError(null)
    setSaveMessage(null)
    try {
      const res = await fetch(`/ard/api/admin/chapters/${chapter.id}/revision/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: usePrompt,
          assetType: useType,
          topic: useTopic,
        }),
      })
      const data = await res.json()
      if (!res.ok || !data.draft) {
        setGenError(data.error || 'AI generation failed')
        return
      }

      const d = data.draft
      const assetType = (['TABLE', 'COMPARISON', 'MATRIX', 'FLOWCHART'].includes(
        String(d.assetType || '').toUpperCase()
      )
        ? String(d.assetType).toUpperCase()
        : 'TABLE') as DraftAsset['assetType']

      setDraft({
        topic: String(d.topic || useTopic || defaultTopic),
        title: String(d.title || 'Untitled Revision Sheet'),
        subtitle: String(d.subtitle || ''),
        assetType,
        keywordsText: Array.isArray(d.keywords) ? d.keywords.join(', ') : '',
        content: d.content || (assetType === 'FLOWCHART' ? emptyFlowchartDraft(defaultTopic).content : emptyTableDraft(defaultTopic).content),
        sourcePrompt: usePrompt,
        aiGenerated: true,
      })
      setPreviousDraft(null)
      setAuditResult(null)
      setRefineSummary(null)
      setRefineError(null)
      refreshLedgerStatus()
    } catch {
      setGenError('Network error during AI generation')
    } finally {
      setGenerating(false)
    }
  }

  const handlePhotoFilesSelected = async (filesInput: FileList | File[] | null | undefined) => {
    const files = filesInput ? Array.from(filesInput) : []
    if (files.length === 0) return

    const imageFiles = files.filter(f => f.type.startsWith('image/'))
    if (imageFiles.length === 0) {
      setGenError('Please upload valid image files (PNG, JPG, WebP).')
      return
    }

    const remainingSlots = Math.max(0, 8 - uploadedPhotos.length)
    if (remainingSlots === 0) {
      setGenError('Maximum of 8 photos reached for a single analysis batch.')
      return
    }

    setGenError(null)
    setPhotoAnalysis(null)
    try {
      const processed = await Promise.all(
        imageFiles.slice(0, remainingSlots).map(async (file, idx) => {
          const { dataUrl, mimeType } = await compressImageFile(file)
          return {
            id: `${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 7)}`,
            dataUrl,
            mimeType,
            name: file.name || `Photo ${uploadedPhotos.length + idx + 1}`,
          }
        })
      )
      setUploadedPhotos(prev => [...prev, ...processed])
    } catch {
      setGenError('Could not read one or more selected photos.')
    }
  }

  const moveUploadedPhoto = (idx: number, dir: -1 | 1) => {
    const target = idx + dir
    if (target < 0 || target >= uploadedPhotos.length) return
    setUploadedPhotos(prev => {
      const next = [...prev]
      const [moved] = next.splice(idx, 1)
      next.splice(target, 0, moved)
      return next
    })
  }

  const removeUploadedPhoto = (id: string) => {
    setUploadedPhotos(prev => prev.filter(p => p.id !== id))
    setPhotoAnalysis(null)
  }

  const handleAnalyzePhoto = async () => {
    if (uploadedPhotos.length === 0) {
      setGenError('Please upload or paste at least one photo first.')
      return
    }
    setAnalyzingPhoto(true)
    setGenError(null)
    setSaveMessage(null)
    try {
      const res = await fetch(`/ard/api/admin/chapters/${chapter.id}/revision/analyze-photo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          images: uploadedPhotos.map(p => ({
            imageBase64: p.dataUrl,
            mimeType: p.mimeType,
          })),
          adminFocus: photoFocus.trim(),
          preferredFormat: genType,
        }),
      })
      const data = await res.json()
      if (!res.ok || !data.analysis) {
        setGenError(data.error || 'Failed to analyze photos')
        return
      }
      const a = data.analysis as PhotoAnalysisResult
      setPhotoAnalysis(a)
      setEditedExtractedText(a.extractedContent || '')
      setApprovedAdditionIds(new Set((a.valueAdditions || []).map(v => v.id)))
      if (a.detectedTopic) setGenTopic(a.detectedTopic)
      if (['TABLE', 'COMPARISON', 'MATRIX', 'FLOWCHART'].includes(a.recommendedFormat)) {
        setGenType(a.recommendedFormat)
      }
      refreshLedgerStatus()
    } catch {
      setGenError('Network error while analyzing photos')
    } finally {
      setAnalyzingPhoto(false)
    }
  }

  const toggleValueAddition = (id: string) => {
    setApprovedAdditionIds(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const handleApproveAndBuildFromPhoto = async () => {
    if (!photoAnalysis || !editedExtractedText.trim()) {
      setGenError('Extracted content cannot be empty.')
      return
    }
    setGenerating(true)
    setGenError(null)
    setSaveMessage(null)
    try {
      const approvedAdditions = (photoAnalysis.valueAdditions || []).filter(v =>
        approvedAdditionIds.has(v.id)
      )
      const res = await fetch(`/ard/api/admin/chapters/${chapter.id}/revision/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: photoAnalysis.extractedTitle || 'Photo content',
          assetType: genType,
          topic: genTopic,
          approvedPhotoContent: {
            title: photoAnalysis.extractedTitle,
            extractedContent: editedExtractedText.trim(),
            approvedAdditions,
            adminTweaks: adminPhotoTweaks.trim(),
            images: uploadedPhotos.map(p => ({
              imageBase64: p.dataUrl,
              mimeType: p.mimeType,
            })),
          },
        }),
      })
      const data = await res.json()
      if (!res.ok || !data.draft) {
        setGenError(data.error || 'Failed to structure approved content')
        return
      }
      const d = data.draft
      const assetType = (['TABLE', 'COMPARISON', 'MATRIX', 'FLOWCHART'].includes(
        String(d.assetType || '').toUpperCase()
      )
        ? String(d.assetType).toUpperCase()
        : 'TABLE') as DraftAsset['assetType']

      setDraft({
        topic: String(d.topic || genTopic || defaultTopic),
        title: String(d.title || photoAnalysis.extractedTitle || 'Untitled Revision Sheet'),
        subtitle: String(d.subtitle || ''),
        assetType,
        keywordsText: Array.isArray(d.keywords) ? d.keywords.join(', ') : '',
        content:
          d.content ||
          (assetType === 'FLOWCHART'
            ? emptyFlowchartDraft(defaultTopic).content
            : emptyTableDraft(defaultTopic).content),
        sourcePrompt: `Photo: ${photoAnalysis.extractedTitle}`,
        aiGenerated: true,
      })
      refreshLedgerStatus()
    } catch {
      setGenError('Network error while structuring photo content')
    } finally {
      setGenerating(false)
    }
  }

  const refreshLedgerStatus = async () => {
    try {
      const res = await fetch(`/ard/api/admin/chapters/${chapter.id}/revision/deep-scan`)
      if (res.ok) {
        const data = await res.json()
        setLedgerStatus({
          questionCount: data.questionCount ?? 0,
          currentQuestionCount: data.currentQuestionCount ?? 0,
          totalFacts: data.totalFacts ?? 0,
          syncedAt: data.syncedAt ?? null,
          stale: Boolean(data.stale),
        })
      }
    } catch {
      // ignore background status refresh failures
    }
  }

  const handleDeepScan = async (forceRefresh = true) => {
    if (deepScanning) return
    setDeepScanning(true)
    setScanError(null)
    setScanProgress(null)

    try {
      const res = await fetch(`/ard/api/admin/chapters/${chapter.id}/revision/deep-scan`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ forceRefresh }),
      })

      if (!res.ok || !res.body) {
        setScanError('Deep quiz scan failed to start.')
        return
      }

      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''

      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() || ''

        for (const line of lines) {
          const trimmed = line.trim()
          if (!trimmed) continue
          try {
            const evt = JSON.parse(trimmed)
            if (evt.type === 'progress') {
              setScanProgress({
                completedChunks: evt.completedChunks ?? 0,
                totalChunks: evt.totalChunks ?? 1,
                processedQuestions: evt.processedQuestions ?? 0,
                totalQuestions: evt.totalQuestions ?? 0,
              })
            } else if (evt.type === 'done' && evt.ledger) {
              setLedgerStatus({
                questionCount: evt.ledger.questionCount ?? 0,
                currentQuestionCount: evt.ledger.currentQuestionCount ?? 0,
                totalFacts: evt.ledger.totalFacts ?? 0,
                syncedAt: evt.ledger.syncedAt ?? null,
                stale: Boolean(evt.ledger.stale),
              })
            } else if (evt.type === 'error') {
              setScanError(evt.error || 'Deep scan encountered an error')
            }
          } catch {
            // ignore partial JSON line
          }
        }
      }
    } catch {
      setScanError('Network error while scanning chapter quizzes.')
    } finally {
      setDeepScanning(false)
    }
  }

  const buildDraftPayloadForApi = (d: DraftAsset) => ({
    title: d.title,
    subtitle: d.subtitle,
    topic: d.topic,
    assetType: d.assetType,
    keywords: d.keywordsText
      .split(',')
      .map(k => k.trim())
      .filter(Boolean),
    content: d.content,
  })

  const runSurgicalRefine = async (
    mode: 'INSTRUCTION' | 'ENRICH_SYNONYMS' | 'FILL_BLANKS' | 'APPLY_AUDIT_ITEMS' | 'FORMAT_POLISH'
  ) => {
    if (!draft) return
    if (mode === 'INSTRUCTION' && refineInstruction.trim().length < 2) {
      setRefineError('Type what you want to add or fix first.')
      return
    }

    setRefining(true)
    setRefineError(null)
    setRefineSummary(null)

    try {
      if (mode === 'APPLY_AUDIT_ITEMS' && auditResult) {
        const cols = (auditResult.missingColumns || []).filter(c => selectedAuditColIds.has(c.id))
        const rows = (auditResult.missingRows || []).filter(r => selectedAuditRowIds.has(r.id))
        const facts = (auditResult.missingFacts || []).filter(f => selectedAuditFactIds.has(f.id))

        type TaggedItem =
          | { kind: 'col'; item: (typeof cols)[number] }
          | { kind: 'row'; item: (typeof rows)[number] }
          | { kind: 'fact'; item: (typeof facts)[number] }

        const allItems: TaggedItem[] = [
          ...cols.map(item => ({ kind: 'col' as const, item })),
          ...rows.map(item => ({ kind: 'row' as const, item })),
          ...facts.map(item => ({ kind: 'fact' as const, item })),
        ]

        const CHUNK = 6
        let workingDraft = draft
        setPreviousDraft(JSON.parse(JSON.stringify(draft)))
        const summaries: string[] = []

        for (let i = 0; i < allItems.length; i += CHUNK) {
          const slice = allItems.slice(i, i + CHUNK)
          const chunkAdditions = {
            columns: slice.filter(x => x.kind === 'col').map(x => x.item),
            rows: slice.filter(x => x.kind === 'row').map(x => x.item),
            facts: slice.filter(x => x.kind === 'fact').map(x => x.item),
          }

          setRefineSummary(
            `Merging chunk ${Math.floor(i / CHUNK) + 1} / ${Math.ceil(allItems.length / CHUNK)} (${Math.min(i + CHUNK, allItems.length)}/${allItems.length} items)...`
          )

          const res = await fetch(`/ard/api/admin/chapters/${chapter.id}/revision/refine`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              mode: 'APPLY_AUDIT_ITEMS',
              draft: buildDraftPayloadForApi(workingDraft),
              auditAdditions: chunkAdditions,
            }),
          })
          const data = await res.json()
          if (!res.ok || !data.draft) {
            setRefineError(data.error || 'AI refinement failed on a chunk')
            return
          }

          const updated = data.draft
          const assetType = (['TABLE', 'COMPARISON', 'MATRIX', 'FLOWCHART'].includes(
            String(updated.assetType || '').toUpperCase()
          )
            ? String(updated.assetType).toUpperCase()
            : workingDraft.assetType) as DraftAsset['assetType']

          workingDraft = {
            ...workingDraft,
            title: String(updated.title || workingDraft.title),
            subtitle: String(updated.subtitle ?? workingDraft.subtitle),
            topic: String(updated.topic || workingDraft.topic),
            assetType,
            keywordsText: Array.isArray(updated.keywords)
              ? updated.keywords.join(', ')
              : workingDraft.keywordsText,
            content: updated.content || workingDraft.content,
          }
          setDraft(workingDraft)
          if (data.changeSummary) summaries.push(data.changeSummary)
        }

        setRefineSummary(
          `Merged all ${allItems.length} selected items cleanly. ${summaries[summaries.length - 1] || ''}`
        )
        setAuditResult(null)
        refreshLedgerStatus()
        return
      }

      const res = await fetch(`/ard/api/admin/chapters/${chapter.id}/revision/refine`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode,
          draft: buildDraftPayloadForApi(draft),
          instruction: refineInstruction.trim(),
          lockStructure,
        }),
      })
      const data = await res.json()
      if (!res.ok || !data.draft) {
        setRefineError(data.error || 'AI refinement failed')
        return
      }

      setPreviousDraft(JSON.parse(JSON.stringify(draft)))
      const updated = data.draft
      const assetType = (['TABLE', 'COMPARISON', 'MATRIX', 'FLOWCHART'].includes(
        String(updated.assetType || '').toUpperCase()
      )
        ? String(updated.assetType).toUpperCase()
        : draft.assetType) as DraftAsset['assetType']

      setDraft({
        ...draft,
        title: String(updated.title || draft.title),
        subtitle: String(updated.subtitle ?? draft.subtitle),
        topic: String(updated.topic || draft.topic),
        assetType,
        keywordsText: Array.isArray(updated.keywords)
          ? updated.keywords.join(', ')
          : draft.keywordsText,
        content: updated.content || draft.content,
      })

      setRefineSummary(data.changeSummary || 'Draft updated cleanly.')
      if (mode === 'INSTRUCTION') setRefineInstruction('')
      if (mode === 'APPLY_AUDIT_ITEMS') setAuditResult(null)
      refreshLedgerStatus()
    } catch {
      setRefineError('Network error during surgical refinement')
    } finally {
      setRefining(false)
    }
  }

  const handleAuditGaps = async () => {
    if (!draft) return
    setAuditing(true)
    setRefineError(null)
    setRefineSummary(null)
    try {
      const res = await fetch(`/ard/api/admin/chapters/${chapter.id}/revision/refine`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'AUDIT_GAPS',
          draft: buildDraftPayloadForApi(draft),
        }),
      })
      const data = await res.json()
      if (!res.ok || !data.audit) {
        setRefineError(data.error || 'Quiz audit failed')
        return
      }

      const audit = data.audit as AuditGapResult
      setAuditResult(audit)
      setSelectedAuditColIds(new Set((audit.missingColumns || []).map(c => c.id)))
      setSelectedAuditRowIds(new Set((audit.missingRows || []).map(r => r.id)))
      setSelectedAuditFactIds(new Set((audit.missingFacts || []).map(f => f.id)))
      refreshLedgerStatus()
    } catch {
      setRefineError('Network error during quiz bank audit')
    } finally {
      setAuditing(false)
    }
  }

  const handleUndoRefine = () => {
    if (!previousDraft) return
    setDraft(previousDraft)
    setPreviousDraft(null)
    setRefineSummary('Reverted last AI edit.')
    setRefineError(null)
  }

  const handleCleanDraftQNumbers = () => {
    if (!draft) return
    setPreviousDraft(JSON.parse(JSON.stringify(draft)))
    setDraft({
      ...draft,
      content: cleanContentQNumbers(draft.content),
    })
    setRefineSummary('Removed all Q# question number citations from this draft.')
    setRefineError(null)
  }

  const [cleaningAllQ, setCleaningAllQ] = useState(false)
  const handleCleanAllSheetsQNumbers = async () => {
    if (cleaningAllQ || assets.length === 0) return
    setCleaningAllQ(true)
    try {
      let updatedCount = 0
      for (const a of assets) {
        const beforeStr = JSON.stringify(a.content)
        const cleaned = cleanContentQNumbers(
          a.content as TableRevisionContent | FlowchartRevisionContent
        )
        const afterStr = JSON.stringify(cleaned)
        if (beforeStr !== afterStr) {
          await fetch(`/ard/api/chapters/${chapter.id}/revision`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: a.id, content: cleaned }),
          })
          updatedCount += 1
        }
      }
      await refreshAssets()
      setSaveMessage(
        updatedCount > 0
          ? `Cleaned Q# numbers from ${updatedCount} saved sheet${updatedCount > 1 ? 's' : ''}!`
          : 'No Q# numbers found in any saved sheets.'
      )
    } finally {
      setCleaningAllQ(false)
    }
  }

  const [isClearAllModalOpen, setIsClearAllModalOpen] = useState(false)
  const [clearAllConfirmText, setClearAllConfirmText] = useState('')
  const [clearingAllSheets, setClearingAllSheets] = useState(false)
  const [clearAllError, setClearAllError] = useState<string | null>(null)

  const openClearAllModal = () => {
    setClearAllConfirmText('')
    setClearAllError(null)
    setIsClearAllModalOpen(true)
  }

  const closeClearAllModal = () => {
    if (clearingAllSheets) return
    setIsClearAllModalOpen(false)
    setClearAllConfirmText('')
    setClearAllError(null)
  }

  const handleConfirmClearAllSheets = async () => {
    if (clearingAllSheets || clearAllConfirmText.trim() !== 'DELETE') return
    setClearingAllSheets(true)
    setClearAllError(null)
    try {
      const res = await fetch(`/ard/api/chapters/${chapter.id}/revision?all=true`, {
        method: 'DELETE',
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(data.error || 'Failed to delete chapter revision sheets.')
      }
      await refreshAssets()
      setIsClearAllModalOpen(false)
      setClearAllConfirmText('')
      const deletedCount = typeof data.deletedCount === 'number' ? data.deletedCount : assets.length
      setSaveMessage(
        `Cleaned all ${deletedCount} revision sheet${deletedCount === 1 ? '' : 's'} for ${chapter.name}.`
      )
    } catch (err) {
      setClearAllError(
        err instanceof Error ? err.message : 'Failed to delete chapter revision sheets.'
      )
    } finally {
      setClearingAllSheets(false)
    }
  }

  const handleDeepVerifyTable = async () => {
    if (!draft || deepVerifying) return
    setDeepVerifying(true)
    verifyAbortRef.current = false
    setRefineError(null)
    setRefineSummary(null)
    setVerifyProgress(null)

    try {
      const prepRes = await fetch(`/ard/api/admin/chapters/${chapter.id}/revision/verify-table`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'PREPARE',
          draft: buildDraftPayloadForApi(draft),
        }),
      })
      const prepData = await prepRes.json()
      if (!prepRes.ok || !Array.isArray(prepData.batches)) {
        setRefineError(prepData.error || 'Failed to prepare MCQ verification batches')
        return
      }

      const batches: number[][] = prepData.batches
      const totalMatchedMcqs: number = prepData.totalMatchedMcqs || 0
      if (batches.length === 0) {
        setRefineError('No MCQs found in this chapter to verify against.')
        return
      }

      const colMap = new Map<string, { id: string; columnName: string; reason: string; questionCount: number }>()
      const rowMap = new Map<string, { id: string; rowLabel: string; reason: string; questionCount: number }>()
      const factMap = new Map<string, { id: string; title: string; detail: string; questionCount: number }>()
      let colSeq = 0
      let rowSeq = 0
      let factSeq = 0

      for (let i = 0; i < batches.length; i++) {
        if (verifyAbortRef.current) break

        setVerifyProgress({
          batchIdx: i + 1,
          totalBatches: batches.length,
          totalMatchedMcqs,
          cooldownSeconds: 0,
        })

        const bRes = await fetch(`/ard/api/admin/chapters/${chapter.id}/revision/verify-table`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'VERIFY_BATCH',
            draft: buildDraftPayloadForApi(draft),
            questionIds: batches[i],
          }),
        })

        if (bRes.ok) {
          const bData = await bRes.json()
          for (const c of bData.missingColumns || []) {
            const name = String(c.columnName || '').trim()
            if (!name) continue
            const k = name.toLowerCase()
            if (!colMap.has(k)) {
              colSeq += 1
              colMap.set(k, {
                id: `dvc_${colSeq}`,
                columnName: name,
                reason: String(c.reason || ''),
                questionCount: Array.isArray(c.questionIds) ? c.questionIds.length : 1,
              })
            }
          }
          for (const r of bData.missingRows || []) {
            const label = String(r.rowLabel || '').trim()
            if (!label) continue
            const k = label.toLowerCase()
            if (!rowMap.has(k)) {
              rowSeq += 1
              rowMap.set(k, {
                id: `dvr_${rowSeq}`,
                rowLabel: label,
                reason: String(r.reason || ''),
                questionCount: Array.isArray(r.questionIds) ? r.questionIds.length : 1,
              })
            }
          }
          for (const f of bData.missingFacts || []) {
            const title = String(f.title || '').trim()
            const detail = String(f.detail || '').trim()
            if (!title || !detail) continue
            const k = title.toLowerCase()
            if (!factMap.has(k)) {
              factSeq += 1
              factMap.set(k, {
                id: `dvf_${factSeq}`,
                title,
                detail,
                questionCount: Array.isArray(f.questionIds) ? f.questionIds.length : 1,
              })
            }
          }

          const liveCols = Array.from(colMap.values())
          const liveRows = Array.from(rowMap.values())
          const liveFacts = Array.from(factMap.values())
          setAuditResult({
            coverageSummary: `Deep-verified ${Math.min((i + 1) * 20, totalMatchedMcqs)} / ${totalMatchedMcqs} matching MCQs (Batch ${i + 1}/${batches.length}). Review & uncheck any unneeded items before merging.`,
            missingColumns: liveCols,
            missingRows: liveRows,
            missingFacts: liveFacts,
          })
          setSelectedAuditColIds(new Set(liveCols.map(c => c.id)))
          setSelectedAuditRowIds(new Set(liveRows.map(r => r.id)))
          setSelectedAuditFactIds(new Set(liveFacts.map(f => f.id)))
        }

        // 11-second cooldown between API calls to stay safely within free-tier rate limits
        if (i < batches.length - 1 && !verifyAbortRef.current) {
          for (let sec = 11; sec >= 1; sec--) {
            if (verifyAbortRef.current) break
            setVerifyProgress({
              batchIdx: i + 1,
              totalBatches: batches.length,
              totalMatchedMcqs,
              cooldownSeconds: sec,
            })
            await new Promise(r => setTimeout(r, 1000))
          }
        }
      }
    } catch {
      setRefineError('Network error during batched MCQ verification.')
    } finally {
      setDeepVerifying(false)
      setVerifyProgress(null)
    }
  }

  const handleSmartScanChapter = async () => {
    if (smartScanning) return
    setSmartScanning(true)
    smartScanAbortRef.current = false
    setSmartError(null)
    setSmartRouteActions([])
    setSmartRouteStatus(null)
    setUncoveredFacts([])
    setSelectedSmartFactIds(new Set())

    try {
      const prepRes = await fetch(`/ard/api/admin/chapters/${chapter.id}/revision/smart-route`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'PREPARE' }),
      })
      const prepData = await prepRes.json()
      if (!prepRes.ok || !Array.isArray(prepData.batches)) {
        setSmartError(prepData.error || 'Failed to prepare chapter scan')
        return
      }

      const batches: number[][] = prepData.batches
      const totalQuestions: number = prepData.totalQuestions || 0
      if (batches.length === 0) {
        setSmartError('No MCQs found in this chapter.')
        return
      }

      const factMap = new Map<
        string,
        {
          id: string
          title: string
          detail: string
          suggestedTier: string
          targetSheetTitle: string
          questionCount: number
        }
      >()
      let seq = 0

      for (let i = 0; i < batches.length; i++) {
        if (smartScanAbortRef.current) break

        setSmartScanProgress({
          batchIdx: i + 1,
          totalBatches: batches.length,
          totalQuestions,
          cooldownSeconds: 0,
        })

        const bRes = await fetch(`/ard/api/admin/chapters/${chapter.id}/revision/smart-route`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'SCAN_BATCH',
            questionIds: batches[i],
          }),
        })

        if (bRes.ok) {
          const bData = await bRes.json()
          for (const f of bData.uncoveredFacts || []) {
            const title = String(f.title || '').trim()
            const detail = String(f.detail || '').trim()
            if (!title || !detail) continue
            const k = title.toLowerCase()
            if (!factMap.has(k)) {
              seq += 1
              factMap.set(k, {
                id: `sf_${seq}`,
                title,
                detail,
                suggestedTier: String(f.suggestedTier || 'EXISTING_TABLE'),
                targetSheetTitle: String(f.targetSheetTitle || ''),
                questionCount: Array.isArray(f.questionIds) ? f.questionIds.length : 1,
              })
            }
          }

          const live = Array.from(factMap.values())
          setUncoveredFacts(live)
          setSelectedSmartFactIds(new Set(live.map(x => x.id)))
        }

        if (i < batches.length - 1 && !smartScanAbortRef.current) {
          for (let sec = 11; sec >= 1; sec--) {
            if (smartScanAbortRef.current) break
            setSmartScanProgress({
              batchIdx: i + 1,
              totalBatches: batches.length,
              totalQuestions,
              cooldownSeconds: sec,
            })
            await new Promise(r => setTimeout(r, 1000))
          }
        }
      }
    } catch {
      setSmartError('Network error during chapter-wide MCQ scan.')
    } finally {
      setSmartScanning(false)
      setSmartScanProgress(null)
    }
  }

  const handleSmartRouteSelected = async () => {
    const selected = uncoveredFacts.filter(f => selectedSmartFactIds.has(f.id))
    if (selected.length === 0 || smartRouting) return

    setSmartRouting(true)
    setSmartError(null)
    setSmartRouteActions([])

    try {
      const CHUNK = 6
      const allActions: Array<{ tier: string; sheetTitle: string; summary: string }> = []

      for (let i = 0; i < selected.length; i += CHUNK) {
        const slice = selected.slice(i, i + CHUNK)
        setSmartRouteStatus(
          `Routing chunk ${Math.floor(i / CHUNK) + 1} / ${Math.ceil(selected.length / CHUNK)} (${Math.min(
            i + CHUNK,
            selected.length
          )}/${selected.length} facts)...`
        )

        const res = await fetch(`/ard/api/admin/chapters/${chapter.id}/revision/smart-route`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'ROUTE_BATCH',
            approvedFacts: slice,
          }),
        })
        const data = await res.json()
        if (!res.ok) {
          setSmartError(data.error || 'Failed while routing a chunk of facts.')
          return
        }
        if (Array.isArray(data.actionsTaken)) {
          allActions.push(...data.actionsTaken)
        }
      }

      setSmartRouteActions(allActions)
      setSmartRouteStatus(`Placed all ${selected.length} approved facts cleanly!`)
      setUncoveredFacts([])
      setSelectedSmartFactIds(new Set())
      await refreshAssets()
    } catch {
      setSmartError('Network error while routing approved facts.')
    } finally {
      setSmartRouting(false)
    }
  }

  const handleSaveDraft = async (publish: boolean) => {
    if (!draft) return
    if (!draft.title.trim()) {
      setGenError('Title is required before saving.')
      return
    }

    setSaving(true)
    setGenError(null)
    try {
      const keywords = draft.keywordsText
        .split(',')
        .map(k => k.trim())
        .filter(Boolean)

      const isUpdate = typeof draft.id === 'number'
      const res = await fetch(`/ard/api/chapters/${chapter.id}/revision`, {
        method: isUpdate ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(isUpdate ? { id: draft.id } : {}),
          topic: draft.topic.trim() || defaultTopic,
          title: draft.title.trim(),
          subtitle: draft.subtitle.trim() || null,
          assetType: draft.assetType,
          content: draft.content,
          keywords,
          sourcePrompt: draft.sourcePrompt || null,
          aiGenerated: Boolean(draft.aiGenerated),
          isPublished: publish,
        }),
      })

      if (!res.ok) {
        const data = await res.json()
        setGenError(data.error || 'Failed to save asset')
        return
      }

      await refreshAssets()
      setSaveMessage(publish ? 'Saved & published to Quick Revision!' : 'Saved as draft.')
      setDraft(null)
    } catch {
      setGenError('Failed to save revision asset')
    } finally {
      setSaving(false)
    }
  }

  const startEditAsset = (asset: RevisionAssetItem) => {
    const assetType = (['TABLE', 'COMPARISON', 'MATRIX', 'FLOWCHART'].includes(asset.assetType)
      ? asset.assetType
      : 'TABLE') as DraftAsset['assetType']

    setDraft({
      id: asset.id,
      topic: asset.topic,
      title: asset.title,
      subtitle: asset.subtitle || '',
      assetType,
      keywordsText: (asset.keywords || []).join(', '),
      content: JSON.parse(JSON.stringify(asset.content)),
      aiGenerated: asset.aiGenerated,
    })
    window.scrollTo({ top: 320, behavior: 'smooth' })
  }

  const togglePublish = async (asset: RevisionAssetItem) => {
    await fetch(`/ard/api/chapters/${chapter.id}/revision`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: asset.id, isPublished: !asset.isPublished }),
    })
    await refreshAssets()
  }

  const deleteAsset = async (assetId: number) => {
    if (!confirm('Delete this quick revision sheet permanently?')) return
    await fetch(`/ard/api/chapters/${chapter.id}/revision?assetId=${assetId}`, {
      method: 'DELETE',
    })
    await refreshAssets()
  }

  const moveAsset = async (index: number, direction: -1 | 1) => {
    const targetIdx = index + direction
    if (targetIdx < 0 || targetIdx >= assets.length) return
    const current = assets[index]
    const swap = assets[targetIdx]

    await Promise.all([
      fetch(`/ard/api/chapters/${chapter.id}/revision`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: current.id, sortOrder: swap.sortOrder }),
      }),
      fetch(`/ard/api/chapters/${chapter.id}/revision`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: swap.id, sortOrder: current.sortOrder }),
      }),
    ])
    await refreshAssets()
  }

  const isDraftTable = draft && draft.assetType !== 'FLOWCHART'
  const draftTableContent = isDraftTable ? (draft.content as TableRevisionContent) : null
  const draftFlowContent = draft && !isDraftTable ? (draft.content as FlowchartRevisionContent) : null
  const hasBlankCells = Boolean(
    draftTableContent?.rows?.some(r => r.some(cell => String(cell ?? '').trim() === ''))
  )

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 pb-16">
      {/* Sticky Header */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200 px-6 h-16 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <Link
            href="/admin"
            className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 px-3 py-1.5 rounded-xl transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Admin</span>
          </Link>
          <span className="text-xl">{chapter.emoji}</span>
          <div className="min-w-0">
            <h1 className="text-base font-extrabold text-slate-900 truncate">
              {chapter.name} — AI Revision Studio
            </h1>
            <p className="text-[11px] font-semibold text-slate-500">
              {assets.length} revision sheets • Prompt-to-Table &amp; Mermaid Flowchart Builder
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Link
            href="/admin/fact-sheets"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-extrabold transition-colors whitespace-nowrap"
          >
            <FileText className="w-3.5 h-3.5 text-emerald-600" />
            <span>Fact Sheets</span>
          </Link>
          <Link
            href={`/chapter/${chapter.id}/revision`}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold shadow-2xs transition-colors shrink-0"
          >
            <span>Student Preview</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </Link>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 pt-6 space-y-6">
        {/* 0. Chapter Quiz Knowledge Ledger Bar (100% Quiz Coverage Cache) */}
        <section className="bg-white rounded-2xl border border-slate-200 shadow-xs p-4 sm:p-5 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <div
                className={`p-2.5 rounded-xl border shrink-0 ${
                  ledgerStatus.stale
                    ? 'bg-amber-50 border-amber-200 text-amber-700'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-700'
                }`}
              >
                <Database className="w-5 h-5" />
              </div>
              <div className="space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-extrabold text-slate-900">
                    Chapter Quiz Knowledge Ledger
                  </h2>
                  {ledgerStatus.stale ? (
                    <span className="px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase bg-amber-100 text-amber-800 border border-amber-200">
                      {ledgerStatus.questionCount === 0 ? 'Not Scanned Yet' : 'Out of Sync'}
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase bg-emerald-100 text-emerald-800 border border-emerald-200">
                      100% Indexed &amp; Cached
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-600">
                  {ledgerStatus.questionCount > 0 ? (
                    <>
                      Analyzed <strong>{ledgerStatus.questionCount}</strong> of{' '}
                      <strong>{ledgerStatus.currentQuestionCount}</strong> portal MCQs (
                      <strong>{ledgerStatus.totalFacts}</strong> tested facts &amp; synonyms stored)
                      {ledgerStatus.syncedAt
                        ? ` • Synced ${new Date(ledgerStatus.syncedAt).toLocaleDateString()}`
                        : ''}
                    </>
                  ) : (
                    <>
                      All <strong>{ledgerStatus.currentQuestionCount}</strong> MCQs (stems, options &amp; explanations) will be concurrently deep-scanned across your Gemini key pool to enrich every table automatically.
                    </>
                  )}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => handleDeepScan(true)}
              disabled={deepScanning || ledgerStatus.currentQuestionCount === 0}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-extrabold shadow-xs transition-colors cursor-pointer disabled:opacity-50 shrink-0"
            >
              {deepScanning ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Mining All Quizzes...</span>
                </>
              ) : (
                <>
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>
                    {ledgerStatus.questionCount > 0
                      ? 'Re-Sync All Quizzes'
                      : `Deep-Scan All ${ledgerStatus.currentQuestionCount} MCQs`}
                  </span>
                </>
              )}
            </button>
          </div>

          {deepScanning && scanProgress && (
            <div className="space-y-1.5 pt-1">
              <div className="flex items-center justify-between text-[11px] font-bold text-slate-600">
                <span>
                  Concurrent multi-key scan: Batch {scanProgress.completedChunks} /{' '}
                  {scanProgress.totalChunks}
                </span>
                <span>
                  {scanProgress.processedQuestions} / {scanProgress.totalQuestions} MCQs
                </span>
              </div>
              <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                <div
                  className="h-full bg-emerald-600 transition-all duration-300"
                  style={{
                    width: `${Math.min(
                      100,
                      Math.round(
                        (scanProgress.completedChunks / Math.max(scanProgress.totalChunks, 1)) * 100
                      )
                    )}%`,
                  }}
                />
              </div>
            </div>
          )}

          {scanError && (
            <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-700 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{scanError}</span>
            </div>
          )}
        </section>

        {/* 0.5 Chapter-Wide Uncovered Facts Finder & 3-Tier Smart Router */}
        <section className="bg-white rounded-2xl border border-amber-200/90 shadow-xs p-4 sm:p-5 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase bg-amber-50 text-amber-800 border border-amber-200">
                <ShieldCheck className="w-3 h-3" />
                <span>20Q Batched Audit • 3-Tier Smart Placement</span>
              </div>
              <h2 className="text-sm font-extrabold text-slate-900">
                Find Uncovered Facts Across All Quizzes &amp; Route to Tables / Important Facts
              </h2>
              <p className="text-xs text-slate-600">
                Audits every MCQ against all existing master sheets, lets you select what to keep, and routes each item in chunks into existing tables (adding rows/columns), new tables, or <strong>Important Facts to Remember</strong>.
              </p>
            </div>

            <button
              type="button"
              onClick={handleSmartScanChapter}
              disabled={smartScanning || smartRouting || ledgerStatus.currentQuestionCount === 0}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-extrabold shadow-xs transition-colors cursor-pointer disabled:opacity-50 shrink-0"
            >
              {smartScanning ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Scanning 20Q Batches...</span>
                </>
              ) : (
                <>
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>Scan All MCQs vs. All Sheets</span>
                </>
              )}
            </button>
          </div>

          {smartScanning && smartScanProgress && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-amber-900">
                <span>
                  Batch {smartScanProgress.batchIdx} / {smartScanProgress.totalBatches} ({smartScanProgress.totalQuestions} MCQs)
                  {smartScanProgress.cooldownSeconds > 0
                    ? ` • Free API cooldown: ${smartScanProgress.cooldownSeconds}s`
                    : ' • Comparing 20 full MCQs against all sheets...'}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    smartScanAbortRef.current = true
                  }}
                  className="px-2.5 py-1 rounded-lg bg-white border border-amber-300 hover:bg-amber-100 text-[11px] font-extrabold text-amber-900 cursor-pointer"
                >
                  Stop &amp; Review Found Items
                </button>
              </div>
              <div className="h-1.5 rounded-full bg-amber-200/70 overflow-hidden">
                <div
                  className="h-full bg-amber-600 transition-all duration-300"
                  style={{
                    width: `${Math.min(
                      100,
                      Math.round(
                        (smartScanProgress.batchIdx / Math.max(smartScanProgress.totalBatches, 1)) * 100
                      )
                    )}%`,
                  }}
                />
              </div>
            </div>
          )}

          {smartError && (
            <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-700 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{smartError}</span>
            </div>
          )}

          {smartRouteStatus && (
            <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{smartRouteStatus}</span>
            </div>
          )}

          {smartRouteActions.length > 0 && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-3 space-y-1.5">
              <div className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-800">
                Placement Summary
              </div>
              {smartRouteActions.map((act, idx) => (
                <div key={idx} className="text-xs text-slate-700 flex items-center gap-2">
                  <span className="px-1.5 py-0.5 rounded text-[10px] font-extrabold bg-white border border-emerald-200 text-emerald-800">
                    {act.tier}
                  </span>
                  <strong className="text-slate-900">{act.sheetTitle}:</strong>
                  <span>{act.summary}</span>
                </div>
              ))}
            </div>
          )}

          {uncoveredFacts.length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/30 p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-extrabold text-slate-800">
                  Uncovered Facts Found ({selectedSmartFactIds.size} / {uncoveredFacts.length} selected)
                </span>
                <button
                  type="button"
                  onClick={() => {
                    if (selectedSmartFactIds.size === uncoveredFacts.length) {
                      setSelectedSmartFactIds(new Set())
                    } else {
                      setSelectedSmartFactIds(new Set(uncoveredFacts.map(f => f.id)))
                    }
                  }}
                  className="text-xs font-bold text-indigo-700 hover:underline cursor-pointer"
                >
                  {selectedSmartFactIds.size === uncoveredFacts.length ? 'Uncheck All' : 'Select All'}
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-80 overflow-y-auto pr-1">
                {uncoveredFacts.map(f => {
                  const checked = selectedSmartFactIds.has(f.id)
                  return (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => {
                        setSelectedSmartFactIds(prev => {
                          const next = new Set(prev)
                          if (next.has(f.id)) next.delete(f.id)
                          else next.add(f.id)
                          return next
                        })
                      }}
                      className={`text-left p-2.5 rounded-xl border text-xs flex items-start gap-2 cursor-pointer ${
                        checked
                          ? 'bg-white border-emerald-400 shadow-2xs'
                          : 'bg-white/60 border-slate-200 opacity-65'
                      }`}
                    >
                      {checked ? (
                        <CheckSquare className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                      ) : (
                        <Square className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                      )}
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="px-1.5 py-0.5 rounded text-[9px] font-extrabold uppercase bg-indigo-50 text-indigo-700">
                            {f.suggestedTier === 'IMPORTANT_FACTS'
                              ? 'Important Facts'
                              : f.suggestedTier === 'NEW_TABLE'
                              ? 'New Table'
                              : f.targetSheetTitle || 'Existing Table'}
                          </span>
                          <span className="font-extrabold text-slate-900">{f.title}</span>
                        </div>
                        <p className="text-[11px] text-slate-600">{f.detail}</p>
                      </div>
                    </button>
                  )
                })}
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleSmartRouteSelected}
                  disabled={smartRouting || selectedSmartFactIds.size === 0}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold cursor-pointer disabled:opacity-50"
                >
                  {smartRouting ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Routing in Chunks...</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Route &amp; Place {selectedSmartFactIds.size} Selected Facts</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          )}
        </section>

        {/* 1. AI Exam-Gap Recommender */}
        <section className="bg-white rounded-2xl border border-indigo-200/80 shadow-xs p-5 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider bg-indigo-50 text-indigo-700 border border-indigo-200">
                <Globe className="w-3 h-3" />
                <span>MCQ Bank + Web Research</span>
              </div>
              <h2 className="text-lg font-extrabold text-slate-900">
                AI Exam-Gap Recommender
              </h2>
              <p className="text-xs sm:text-sm text-slate-500">
                Audits your uploaded {chapter.name} MCQs and searches NABARD/ICAR PYQ trends to suggest high-yield tables & flowcharts to create next.
              </p>
            </div>

            <button
              type="button"
              onClick={handleRecommend}
              disabled={recommending}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold shadow-xs transition-colors cursor-pointer disabled:opacity-60 shrink-0"
            >
              {recommending ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Analyzing MCQs + Web...</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  <span>Analyze Exam Gaps</span>
                </>
              )}
            </button>
          </div>

          {recommendError && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-700 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{recommendError}</span>
            </div>
          )}

          {gapSummary && (
            <div className="p-4 rounded-xl bg-indigo-50/60 border border-indigo-200/70 text-xs sm:text-sm text-indigo-950 font-medium space-y-1">
              <div className="flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-wider text-indigo-700">
                <span>{webGrounded ? '🌐 Web-Grounded Gap Audit' : '📊 Portal MCQ Gap Audit'}</span>
              </div>
              <p>{gapSummary}</p>
            </div>
          )}

          {recommendations.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
              {recommendations.map((rec, i) => (
                <div
                  key={i}
                  className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 hover:border-indigo-300 transition-colors flex flex-col justify-between gap-3"
                >
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-extrabold uppercase ${
                          rec.priority === 'HIGH'
                            ? 'bg-rose-100 text-rose-800'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {rec.priority}
                      </span>
                      <span className="px-2 py-0.5 rounded text-[10px] font-extrabold uppercase bg-indigo-100 text-indigo-800">
                        {rec.assetType}
                      </span>
                      <span className="text-[11px] font-bold text-slate-500">
                        {rec.topic}
                      </span>
                    </div>
                    <h3 className="font-extrabold text-sm text-slate-900">{rec.title}</h3>
                    <p className="text-xs text-slate-600 leading-relaxed">{rec.whyHighYield}</p>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setBuilderMode('PROMPT')
                      setPrompt(rec.draftPrompt)
                      setGenType(rec.assetType)
                      setGenTopic(rec.topic)
                      handleGenerate(rec.draftPrompt, rec.assetType, rec.topic)
                    }}
                    disabled={generating}
                    className="self-start inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition-colors cursor-pointer disabled:opacity-60"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                    <span>Generate This Sheet</span>
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* 2. Create Visual Sheet: Prompt-to-Visual OR Photo-to-Revision (AI Review & Approval) */}
        <section
          className="bg-white rounded-2xl border border-slate-200 shadow-xs p-5 sm:p-6 space-y-4"
          onPaste={e => {
            if (builderMode !== 'PHOTO') return
            const items = e.clipboardData?.items
            if (!items) return
            const pastedFiles: File[] = []
            for (const item of items) {
              if (item.type.startsWith('image/')) {
                const file = item.getAsFile()
                if (file) pastedFiles.push(file)
              }
            }
            if (pastedFiles.length > 0) {
              e.preventDefault()
              handlePhotoFilesSelected(pastedFiles)
            }
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-extrabold text-slate-900">
                Create Table or Flowchart with AI
              </h2>
              <p className="text-xs text-slate-500">
                Write a prompt OR upload multiple photos of notes/tables for AI analysis, bold highlight extraction &amp; value additions.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setDraft(emptyTableDraft(genTopic || defaultTopic))}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-bold border border-slate-200 hover:bg-slate-50 text-slate-700 cursor-pointer"
              >
                <Table2 className="w-3.5 h-3.5" />
                <span>+ Blank Table</span>
              </button>
              <button
                type="button"
                onClick={() => setDraft(emptyFlowchartDraft(genTopic || defaultTopic))}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-bold border border-slate-200 hover:bg-slate-50 text-slate-700 cursor-pointer"
              >
                <GitBranch className="w-3.5 h-3.5" />
                <span>+ Blank Flowchart</span>
              </button>
            </div>
          </div>

          {/* Mode Tabs */}
          <div className="inline-flex items-center p-1 rounded-xl bg-slate-100 border border-slate-200/80">
            <button
              type="button"
              onClick={() => {
                setBuilderMode('PROMPT')
                setGenError(null)
              }}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-extrabold transition-all cursor-pointer ${
                builderMode === 'PROMPT'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5 text-emerald-600" />
              <span>From AI Prompt</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setBuilderMode('PHOTO')
                setGenError(null)
              }}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-extrabold transition-all cursor-pointer ${
                builderMode === 'PHOTO'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Camera className="w-3.5 h-3.5 text-indigo-600" />
              <span>From Photos (AI Review)</span>
            </button>
          </div>

          {builderMode === 'PROMPT' ? (
            <>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="md:col-span-2">
                  <textarea
                    rows={3}
                    value={prompt}
                    onChange={e => setPrompt(e.target.value)}
                    placeholder="Describe the table, comparison chart, threshold matrix, or step-by-step Mermaid flowchart to build..."
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
                  />
                </div>
                <div className="space-y-2.5">
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                      Format
                    </label>
                    <select
                      value={genType}
                      onChange={e => setGenType(e.target.value as typeof genType)}
                      className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold bg-white"
                    >
                      <option value="AUTO">Auto-Pick Best Format</option>
                      <option value="TABLE">Quick Table</option>
                      <option value="COMPARISON">Comparison Matrix</option>
                      <option value="MATRIX">Threshold / Lookup Matrix</option>
                      <option value="FLOWCHART">Mermaid Flowchart</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                      Chapter Topic
                    </label>
                    <input
                      list="canonical-chapter-topics"
                      value={genTopic}
                      onChange={e => setGenTopic(e.target.value)}
                      className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold"
                      placeholder="Topic name..."
                    />
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => handleGenerate()}
                  disabled={generating}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold shadow-xs transition-colors cursor-pointer disabled:opacity-60"
                >
                  {generating ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Drafting Visual Asset...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-4 h-4" />
                      <span>Generate Draft</span>
                    </>
                  )}
                </button>

                {saveMessage && (
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-1.5 rounded-xl">
                    <CheckCircle2 className="w-4 h-4" />
                    {saveMessage}
                  </span>
                )}
              </div>
            </>
          ) : (
            <div className="space-y-4">
              {/* Step 1: Upload / Drop / Paste Multiple Photos */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-start">
                <div
                  onDragOver={e => {
                    e.preventDefault()
                  }}
                  onDrop={e => {
                    e.preventDefault()
                    handlePhotoFilesSelected(e.dataTransfer.files)
                  }}
                  className="md:col-span-2 rounded-2xl border-2 border-dashed border-slate-300 hover:border-indigo-400 bg-slate-50/60 p-4 transition-colors"
                >
                  {uploadedPhotos.length > 0 ? (
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-extrabold text-slate-800">
                          {uploadedPhotos.length} photo{uploadedPhotos.length > 1 ? 's' : ''} queued (up to 8)
                        </span>
                        <div className="flex items-center gap-3">
                          {uploadedPhotos.length < 8 && (
                            <label className="inline-flex items-center gap-1 font-bold text-indigo-600 hover:text-indigo-800 cursor-pointer">
                              <Plus className="w-3.5 h-3.5" />
                              <span>Add More Photos</span>
                              <input
                                type="file"
                                multiple
                                accept="image/*"
                                className="hidden"
                                onChange={e => {
                                  handlePhotoFilesSelected(e.target.files)
                                  e.target.value = ''
                                }}
                              />
                            </label>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setUploadedPhotos([])
                              setPhotoAnalysis(null)
                            }}
                            className="font-bold text-rose-600 hover:underline cursor-pointer"
                          >
                            Clear All
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                        {uploadedPhotos.map((photo, idx) => (
                          <div
                            key={photo.id}
                            className="relative group rounded-xl overflow-hidden border border-slate-200 bg-white flex flex-col"
                          >
                            <div className="h-32 bg-slate-100 flex items-center justify-center overflow-hidden">
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={photo.dataUrl}
                                alt={photo.name}
                                className="h-full w-full object-contain"
                              />
                            </div>
                            <div className="px-2 py-1.5 flex items-center justify-between gap-1 bg-white border-t border-slate-100">
                              <span className="text-[10px] font-extrabold text-slate-500 truncate">
                                Page {idx + 1}
                              </span>
                              <div className="flex items-center gap-0.5 shrink-0">
                                {idx > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => moveUploadedPhoto(idx, -1)}
                                    className="px-1 text-[10px] font-bold text-slate-500 hover:text-slate-900 cursor-pointer"
                                    title="Move earlier"
                                  >
                                    ←
                                  </button>
                                )}
                                {idx < uploadedPhotos.length - 1 && (
                                  <button
                                    type="button"
                                    onClick={() => moveUploadedPhoto(idx, 1)}
                                    className="px-1 text-[10px] font-bold text-slate-500 hover:text-slate-900 cursor-pointer"
                                    title="Move later"
                                  >
                                    →
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => removeUploadedPhoto(photo.id)}
                                  className="p-0.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                                  title="Remove photo"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>

                      <p className="text-[11px] text-slate-500">
                        You can drop more images here or paste (Ctrl+V) screenshots to combine multi-page notes. Bold/highlighted parts in images are automatically detected and preserved!
                      </p>
                    </div>
                  ) : (
                    <label className="flex flex-col items-center justify-center py-8 px-4 text-center cursor-pointer">
                      <div className="w-11 h-11 rounded-2xl bg-indigo-50 text-indigo-600 border border-indigo-200 flex items-center justify-center mb-2.5">
                        <Upload className="w-5 h-5" />
                      </div>
                      <span className="text-sm font-extrabold text-slate-800">
                        Click to upload multiple photos, drag &amp; drop, or Ctrl+V screenshots
                      </span>
                      <span className="text-xs text-slate-500 mt-1">
                        Select 1–8 textbook pages, handwritten notes, charts, or diagrams (PNG, JPG, WebP)
                      </span>
                      <input
                        type="file"
                        multiple
                        accept="image/*"
                        className="hidden"
                        onChange={e => {
                          handlePhotoFilesSelected(e.target.files)
                          e.target.value = ''
                        }}
                      />
                    </label>
                  )}
                </div>

                <div className="space-y-3">
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                      Optional Focus Instruction
                    </label>
                    <textarea
                      rows={3}
                      value={photoFocus}
                      onChange={e => setPhotoFocus(e.target.value)}
                      placeholder="e.g., Extract numeric thresholds & keep highlighted points bold..."
                      className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleAnalyzePhoto}
                    disabled={uploadedPhotos.length === 0 || analyzingPhoto}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold shadow-xs transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {analyzingPhoto ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Analyzing {uploadedPhotos.length} Photo{uploadedPhotos.length > 1 ? 's' : ''}...</span>
                      </>
                    ) : (
                      <>
                        <Camera className="w-4 h-4" />
                        <span>Analyze &amp; Suggest Additions</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Step 2: AI Analysis + Value Additions Review & Admin Approval */}
              {photoAnalysis && (
                <div className="rounded-2xl border-2 border-indigo-200 bg-indigo-50/30 p-4 sm:p-5 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-2 border-b border-indigo-200/70 pb-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 mb-1">
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase bg-indigo-600 text-white">
                          Step 2 • Admin Review &amp; Approval
                        </span>
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase bg-white border border-indigo-200 text-indigo-700">
                          Recommended: {photoAnalysis.recommendedFormat}
                        </span>
                      </div>
                      <h3 className="text-base font-extrabold text-slate-900">
                        {photoAnalysis.extractedTitle}
                      </h3>
                      <p className="text-xs text-slate-600 mt-0.5">
                        {photoAnalysis.formatReason}
                      </p>
                    </div>
                  </div>

                  {/* Extracted Content (Editable before structuring) */}
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                      <label className="text-[11px] font-extrabold uppercase tracking-wider text-slate-600">
                        1. Extracted Key Content (Edit or trim before structuring)
                      </label>
                      <span className="text-[11px] font-semibold text-amber-800 bg-amber-100/80 px-2 py-0.5 rounded">
                        **bold text** = highlighted on final sheet
                      </span>
                    </div>
                    <textarea
                      rows={5}
                      value={editedExtractedText}
                      onChange={e => setEditedExtractedText(e.target.value)}
                      className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs leading-relaxed font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                    />
                  </div>

                  {/* Recommended Value Additions Checklist */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-600">
                        2. AI Recommended Value-Addition Points ({approvedAdditionIds.size}/
                        {photoAnalysis.valueAdditions.length} approved)
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          if (approvedAdditionIds.size === photoAnalysis.valueAdditions.length) {
                            setApprovedAdditionIds(new Set())
                          } else {
                            setApprovedAdditionIds(
                              new Set(photoAnalysis.valueAdditions.map(v => v.id))
                            )
                          }
                        }}
                        className="text-[11px] font-bold text-indigo-700 hover:underline cursor-pointer"
                      >
                        {approvedAdditionIds.size === photoAnalysis.valueAdditions.length
                          ? 'Uncheck All'
                          : 'Approve All'}
                      </button>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                      {photoAnalysis.valueAdditions.map(va => {
                        const checked = approvedAdditionIds.has(va.id)
                        return (
                          <button
                            key={va.id}
                            type="button"
                            onClick={() => toggleValueAddition(va.id)}
                            className={`text-left p-3 rounded-xl border transition-all flex items-start gap-2.5 cursor-pointer ${
                              checked
                                ? 'bg-white border-emerald-400 shadow-2xs'
                                : 'bg-white/60 border-slate-200 opacity-70 hover:opacity-100'
                            }`}
                          >
                            {checked ? (
                              <CheckSquare className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                            ) : (
                              <Square className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                            )}
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="px-1.5 py-0.5 rounded text-[9px] font-extrabold uppercase bg-indigo-50 text-indigo-700">
                                  {va.category}
                                </span>
                                <span className="text-xs font-extrabold text-slate-900">
                                  {va.title}
                                </span>
                              </div>
                              <p className="text-[11px] text-slate-600 leading-relaxed">
                                {va.detail}
                              </p>
                            </div>
                          </button>
                        )
                      })}
                    </div>
                  </div>

                  {/* Final Format, Topic & Tweaks + Approve CTA */}
                  <div className="grid grid-cols-1 md:grid-cols-4 gap-3 pt-1">
                    <div className="md:col-span-2">
                      <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                        3. Additional Admin Instructions (Optional)
                      </label>
                      <input
                        value={adminPhotoTweaks}
                        onChange={e => setAdminPhotoTweaks(e.target.value)}
                        placeholder="e.g., Put species in rows, limit to 5 columns, emphasize Kerala breeds..."
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                        Target Format
                      </label>
                      <select
                        value={genType}
                        onChange={e => setGenType(e.target.value as typeof genType)}
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold"
                      >
                        <option value="AUTO">Auto-Pick Best</option>
                        <option value="TABLE">Quick Table</option>
                        <option value="COMPARISON">Comparison Matrix</option>
                        <option value="MATRIX">Threshold Matrix</option>
                        <option value="FLOWCHART">Mermaid Flowchart</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                        Chapter Topic
                      </label>
                      <input
                        list="canonical-chapter-topics"
                        value={genTopic}
                        onChange={e => setGenTopic(e.target.value)}
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-3 pt-1">
                    <button
                      type="button"
                      onClick={handleApproveAndBuildFromPhoto}
                      disabled={generating || !editedExtractedText.trim()}
                      className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold shadow-xs transition-colors cursor-pointer disabled:opacity-60"
                    >
                      {generating ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>Structuring Approved Content...</span>
                        </>
                      ) : (
                        <>
                          <CheckCircle2 className="w-4 h-4" />
                          <span>Approve &amp; Build Revision Sheet</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          <datalist id="canonical-chapter-topics">
            {topics.map(t => (
              <option key={t} value={t} />
            ))}
          </datalist>

          {genError && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-700 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{genError}</span>
            </div>
          )}
        </section>

        {/* 3. Live Draft Editor + Preview */}
        {draft && (
          <section className="bg-white rounded-2xl border-2 border-emerald-400 shadow-sm p-5 sm:p-6 space-y-5">
            <div className="flex items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <span className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-700">
                  {draft.id ? `Editing Sheet #${draft.id}` : 'New Draft Preview & Editor'}
                </span>
                <h2 className="text-lg font-extrabold text-slate-900">
                  Review, Tweak & Publish
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setDraft(null)}
                className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                title="Discard draft"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <div className="md:col-span-2">
                <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                  Title
                </label>
                <input
                  value={draft.title}
                  onChange={e => setDraft({ ...draft, title: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-bold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                  Topic
                </label>
                <input
                  value={draft.topic}
                  onChange={e => setDraft({ ...draft, topic: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                  Type
                </label>
                <select
                  value={draft.assetType}
                  onChange={e => {
                    const nextType = e.target.value as DraftAsset['assetType']
                    if (nextType === 'FLOWCHART' && draft.assetType !== 'FLOWCHART') {
                      setDraft({
                        ...draft,
                        assetType: 'FLOWCHART',
                        content: emptyFlowchartDraft(draft.topic).content,
                      })
                    } else if (nextType !== 'FLOWCHART' && draft.assetType === 'FLOWCHART') {
                      setDraft({
                        ...draft,
                        assetType: nextType,
                        content: emptyTableDraft(draft.topic).content,
                      })
                    } else {
                      setDraft({ ...draft, assetType: nextType })
                    }
                  }}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-bold bg-white"
                >
                  <option value="TABLE">TABLE</option>
                  <option value="COMPARISON">COMPARISON</option>
                  <option value="MATRIX">MATRIX</option>
                  <option value="FLOWCHART">FLOWCHART</option>
                </select>
              </div>
              <div className="md:col-span-2">
                <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                  Subtitle (1 concise line)
                </label>
                <input
                  value={draft.subtitle}
                  onChange={e => setDraft({ ...draft, subtitle: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                  Keywords (used for ⚡ Drill 10 MCQs)
                </label>
                <input
                  value={draft.keywordsText}
                  onChange={e => setDraft({ ...draft, keywordsText: e.target.value })}
                  placeholder="EC, SAR, ESP, Gypsum..."
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                />
              </div>
            </div>

            {/* Surgical AI Refinement Bar + Quiz Bank Coverage Auditor */}
            <div className="rounded-2xl border border-indigo-200/80 bg-indigo-50/40 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Wand2 className="w-4 h-4 text-indigo-600" />
                  <span className="text-xs font-extrabold uppercase tracking-wider text-indigo-950">
                    Surgical AI Refiner (Keep Original Structure)
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {previousDraft && (
                    <button
                      type="button"
                      onClick={handleUndoRefine}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-xs font-bold text-slate-700 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Undo AI Edit</span>
                    </button>
                  )}

                  {isDraftTable && (
                    <>
                      <button
                        type="button"
                        onClick={() => runSurgicalRefine('ENRICH_SYNONYMS')}
                        disabled={refining || auditing}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-indigo-200 hover:bg-indigo-50 text-xs font-extrabold text-indigo-800 cursor-pointer disabled:opacity-50"
                        title="Keep exact rows/columns; enrich cells with missing synonyms like Boarling / Piglet from chapter MCQs"
                      >
                        <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                        <span>Enrich Synonyms</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => runSurgicalRefine('FILL_BLANKS')}
                        disabled={refining || auditing || !hasBlankCells}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-extrabold cursor-pointer disabled:opacity-45 ${
                          hasBlankCells
                            ? 'bg-emerald-600 border-emerald-600 text-white hover:bg-emerald-700 shadow-2xs'
                            : 'bg-white border-slate-200 text-slate-500'
                        }`}
                        title="Fill ONLY empty cells after manually adding a + Row or + Column"
                      >
                        <Wand2 className="w-3.5 h-3.5" />
                        <span>Fill Blank Cells</span>
                      </button>
                    </>
                  )}

                  <button
                    type="button"
                    onClick={handleCleanDraftQNumbers}
                    disabled={refining || auditing || deepVerifying}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 text-xs font-extrabold text-slate-700 cursor-pointer disabled:opacity-50"
                    title="Instantly strip Q#1022 / (Q#1129) citations from this draft"
                  >
                    <span>Clean Q# Tags</span>
                  </button>

                  {isDraftTable && (
                    <button
                      type="button"
                      onClick={() => runSurgicalRefine('FORMAT_POLISH')}
                      disabled={refining || auditing || deepVerifying}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-emerald-200 hover:bg-emerald-50 text-xs font-extrabold text-emerald-800 cursor-pointer disabled:opacity-50"
                      title="Format dense cells into crisp semicolon-separated lines & strip Q# numbers"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Format &amp; Polish</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={handleAuditGaps}
                    disabled={auditing || refining || deepVerifying}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold cursor-pointer disabled:opacity-50"
                    title="Quick audit against cached Chapter Knowledge Ledger"
                  >
                    {auditing ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <BarChart3 className="w-3.5 h-3.5" />
                    )}
                    <span>{auditing ? 'Auditing...' : 'Quick Audit'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleDeepVerifyTable}
                    disabled={deepVerifying || refining || auditing}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-extrabold cursor-pointer disabled:opacity-50"
                    title="Exhaustively verify EVERY matching MCQ in 20Q micro-batches with 11s cooldown between free API calls; lets you approve/remove before merging"
                  >
                    {deepVerifying ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <ShieldCheck className="w-3.5 h-3.5" />
                    )}
                    <span>{deepVerifying ? 'Deep Verifying...' : 'Deep Verify (20Q Batches)'}</span>
                  </button>
                </div>
              </div>

              {deepVerifying && verifyProgress && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-amber-900">
                    <span>
                      Batch {verifyProgress.batchIdx} / {verifyProgress.totalBatches} ({verifyProgress.totalMatchedMcqs} matching MCQs)
                      {verifyProgress.cooldownSeconds > 0
                        ? ` • Free API rate-limit cooldown: ${verifyProgress.cooldownSeconds}s`
                        : ' • Auditing 20 full MCQs...'}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        verifyAbortRef.current = true
                      }}
                      className="px-2.5 py-1 rounded-lg bg-white border border-amber-300 hover:bg-amber-100 text-[11px] font-extrabold text-amber-900 cursor-pointer"
                    >
                      Stop &amp; Review Found Items
                    </button>
                  </div>
                  <div className="h-1.5 rounded-full bg-amber-200/70 overflow-hidden">
                    <div
                      className="h-full bg-amber-600 transition-all duration-300"
                      style={{
                        width: `${Math.min(
                          100,
                          Math.round((verifyProgress.batchIdx / Math.max(verifyProgress.totalBatches, 1)) * 100)
                        )}%`,
                      }}
                    />
                  </div>
                </div>
              )}

              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  value={refineInstruction}
                  onChange={e => setRefineInstruction(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter' && !refining) {
                      e.preventDefault()
                      runSurgicalRefine('INSTRUCTION')
                    }
                  }}
                  placeholder='e.g. "Add Boarling / Piglet synonym in Pig row, add Camel & Rabbit rows, or add Gestation column..."'
                  className="flex-1 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                />

                <button
                  type="button"
                  onClick={() => setLockStructure(prev => !prev)}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-bold cursor-pointer shrink-0 ${
                    lockStructure
                      ? 'bg-white border-emerald-300 text-emerald-800'
                      : 'bg-white border-slate-200 text-slate-600'
                  }`}
                  title="When locked, AI keeps your existing headers/rows intact and only edits or appends requested items"
                >
                  {lockStructure ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                  <span>{lockStructure ? 'Structure Locked' : 'Flexible Structure'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => runSurgicalRefine('INSTRUCTION')}
                  disabled={refining || auditing || !refineInstruction.trim()}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-extrabold cursor-pointer disabled:opacity-50 shrink-0"
                >
                  {refining ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Refining...</span>
                    </>
                  ) : (
                    <>
                      <Wand2 className="w-3.5 h-3.5 text-amber-300" />
                      <span>Refine Draft</span>
                    </>
                  )}
                </button>
              </div>

              {refineSummary && (
                <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{refineSummary}</span>
                </div>
              )}

              {refineError && (
                <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-700 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{refineError}</span>
                </div>
              )}

              {/* Audit Gap Results Panel */}
              {auditResult && (
                <div className="rounded-xl border border-indigo-200 bg-white p-3.5 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="text-[10px] font-extrabold uppercase tracking-wider text-indigo-700">
                        Quiz Bank Audit Summary
                      </span>
                      <p className="text-xs text-slate-700 font-medium mt-0.5">
                        {auditResult.coverageSummary}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setAuditResult(null)}
                      className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {(auditResult.missingColumns?.length > 0 ||
                    auditResult.missingRows?.length > 0 ||
                    auditResult.missingFacts?.length > 0) && (
                    <div className="space-y-2.5">
                      {auditResult.missingColumns?.length > 0 && (
                        <div>
                          <div className="text-[10px] font-extrabold uppercase text-slate-500 mb-1">
                            Missing Columns
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {auditResult.missingColumns.map(col => {
                              const active = selectedAuditColIds.has(col.id)
                              return (
                                <button
                                  key={col.id}
                                  type="button"
                                  onClick={() => {
                                    setSelectedAuditColIds(prev => {
                                      const next = new Set(prev)
                                      if (next.has(col.id)) next.delete(col.id)
                                      else next.add(col.id)
                                      return next
                                    })
                                  }}
                                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-bold cursor-pointer ${
                                    active
                                      ? 'bg-emerald-50 border-emerald-400 text-emerald-900'
                                      : 'bg-slate-50 border-slate-200 text-slate-500'
                                  }`}
                                  title={col.reason}
                                >
                                  {active ? (
                                    <CheckSquare className="w-3.5 h-3.5 text-emerald-600" />
                                  ) : (
                                    <Square className="w-3.5 h-3.5" />
                                  )}
                                  <span>+ Col: {col.columnName}</span>
                                  {col.questionCount ? (
                                    <span className="text-[10px] opacity-75">({col.questionCount} Qs)</span>
                                  ) : null}
                                </button>
                              )
                            })}
                          </div>
                        </div>
                      )}

                      {auditResult.missingRows?.length > 0 && (
                        <div>
                          <div className="text-[10px] font-extrabold uppercase text-slate-500 mb-1">
                            Missing Rows / Entities
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {auditResult.missingRows.map(row => {
                              const active = selectedAuditRowIds.has(row.id)
                              return (
                                <button
                                  key={row.id}
                                  type="button"
                                  onClick={() => {
                                    setSelectedAuditRowIds(prev => {
                                      const next = new Set(prev)
                                      if (next.has(row.id)) next.delete(row.id)
                                      else next.add(row.id)
                                      return next
                                    })
                                  }}
                                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-bold cursor-pointer ${
                                    active
                                      ? 'bg-emerald-50 border-emerald-400 text-emerald-900'
                                      : 'bg-slate-50 border-slate-200 text-slate-500'
                                  }`}
                                  title={row.reason}
                                >
                                  {active ? (
                                    <CheckSquare className="w-3.5 h-3.5 text-emerald-600" />
                                  ) : (
                                    <Square className="w-3.5 h-3.5" />
                                  )}
                                  <span>+ Row: {row.rowLabel}</span>
                                  {row.questionCount ? (
                                    <span className="text-[10px] opacity-75">({row.questionCount} Qs)</span>
                                  ) : null}
                                </button>
                              )
                            })}
                          </div>
                        </div>
                      )}

                      {auditResult.missingFacts?.length > 0 && (
                        <div>
                          <div className="text-[10px] font-extrabold uppercase text-slate-500 mb-1">
                            Uncovered Quiz Facts &amp; Synonyms
                          </div>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5">
                            {auditResult.missingFacts.map(f => {
                              const active = selectedAuditFactIds.has(f.id)
                              return (
                                <button
                                  key={f.id}
                                  type="button"
                                  onClick={() => {
                                    setSelectedAuditFactIds(prev => {
                                      const next = new Set(prev)
                                      if (next.has(f.id)) next.delete(f.id)
                                      else next.add(f.id)
                                      return next
                                    })
                                  }}
                                  className={`text-left p-2 rounded-lg border text-xs flex items-start gap-2 cursor-pointer ${
                                    active
                                      ? 'bg-emerald-50/70 border-emerald-400 text-slate-900'
                                      : 'bg-slate-50 border-slate-200 text-slate-500'
                                  }`}
                                >
                                  {active ? (
                                    <CheckSquare className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                                  ) : (
                                    <Square className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                                  )}
                                  <div className="min-w-0">
                                    <div className="font-bold">
                                      {f.title}{' '}
                                      {f.questionCount ? (
                                        <span className="text-[10px] font-semibold text-indigo-700">
                                          ({f.questionCount} Qs)
                                        </span>
                                      ) : null}
                                    </div>
                                    <div className="text-[11px] text-slate-600">{f.detail}</div>
                                  </div>
                                </button>
                              )
                            })}
                          </div>
                        </div>
                      )}

                      <div className="flex justify-end pt-1">
                        <button
                          type="button"
                          onClick={() => runSurgicalRefine('APPLY_AUDIT_ITEMS')}
                          disabled={
                            refining ||
                            (selectedAuditColIds.size === 0 &&
                              selectedAuditRowIds.size === 0 &&
                              selectedAuditFactIds.size === 0)
                          }
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold cursor-pointer disabled:opacity-50"
                        >
                          {refining ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          )}
                          <span>Merge Selected Quiz Additions into Draft</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Structured Table Grid Editor */}
            {isDraftTable && draftTableContent && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-extrabold uppercase tracking-wider text-slate-600">
                      Table Cells Editor
                    </span>
                    <span className="text-[11px] font-medium text-slate-400">
                      Drag grip handles to reorder rows &amp; columns • Wrap critical values in <code className="bg-amber-100 text-amber-900 px-1 rounded">**bold**</code> to highlight
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setDraft({
                          ...draft,
                          content: {
                            ...draftTableContent,
                            columns: [
                              ...(draftTableContent.columns || []),
                              `Col ${(draftTableContent.columns?.length || 0) + 1}`,
                            ],
                            rows: (draftTableContent.rows || []).map(r => [...r, '']),
                          },
                        })
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-bold cursor-pointer"
                    >
                      <Plus className="w-3 h-3" /> Column
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setDraft({
                          ...draft,
                          content: {
                            ...draftTableContent,
                            rows: [
                              ...(draftTableContent.rows || []),
                              Array((draftTableContent.columns || []).length).fill(''),
                            ],
                          },
                        })
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-bold cursor-pointer"
                    >
                      <Plus className="w-3 h-3" /> Row
                    </button>
                  </div>
                </div>

                <div className="overflow-x-auto border border-slate-200 rounded-xl">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-100">
                      <tr>
                        <th className="w-8 px-1.5 text-center text-[10px] font-bold uppercase text-slate-400">
                          Move
                        </th>
                        {(draftTableContent.columns || []).map((col, cIdx) => {
                          const isColDragging = dragColIdx === cIdx
                          const isColDropTarget = dropColIdx === cIdx && dragColIdx !== null && dragColIdx !== cIdx
                          return (
                            <th
                              key={cIdx}
                              onDragOver={e => {
                                if (dragColIdx === null) return
                                e.preventDefault()
                                e.dataTransfer.dropEffect = 'move'
                                if (dropColIdx !== cIdx) setDropColIdx(cIdx)
                              }}
                              onDrop={e => {
                                if (dragColIdx === null) return
                                e.preventDefault()
                                reorderTableColumn(dragColIdx, cIdx)
                                setDragColIdx(null)
                                setDropColIdx(null)
                              }}
                              className={`p-1.5 min-w-[140px] transition-colors ${
                                isColDragging ? 'opacity-40' : ''
                              } ${isColDropTarget ? 'bg-emerald-100/80 ring-2 ring-inset ring-emerald-500' : ''}`}
                            >
                              <div className="flex items-center justify-between gap-1 mb-1">
                                <div
                                  draggable
                                  onDragStart={e => {
                                    setDragRowIdx(null)
                                    setDropRowIdx(null)
                                    setDragColIdx(cIdx)
                                    e.dataTransfer.effectAllowed = 'move'
                                    e.dataTransfer.setData('text/plain', `col:${cIdx}`)
                                  }}
                                  onDragEnd={() => {
                                    setDragColIdx(null)
                                    setDropColIdx(null)
                                  }}
                                  className="flex-1 flex items-center justify-center py-0.5 rounded bg-slate-200/70 hover:bg-emerald-100 text-slate-500 hover:text-emerald-700 cursor-grab active:cursor-grabbing select-none"
                                  title="Drag to reorder column"
                                >
                                  <GripHorizontal className="w-3.5 h-3.5" />
                                </div>
                                {(draftTableContent.columns || []).length > 1 && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const nextCols = (draftTableContent.columns || []).filter(
                                        (_, idx) => idx !== cIdx
                                      )
                                      const nextRows = (draftTableContent.rows || []).map(r =>
                                        r.filter((_, idx) => idx !== cIdx)
                                      )
                                      setDraft({
                                        ...draft,
                                        content: {
                                          ...draftTableContent,
                                          columns: nextCols,
                                          rows: nextRows,
                                        },
                                      })
                                    }}
                                    className="p-0.5 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                                    title="Delete column"
                                  >
                                    <X className="w-3 h-3" />
                                  </button>
                                )}
                              </div>
                              <input
                                value={col}
                                onChange={e => {
                                  const nextCols = [...(draftTableContent.columns || [])]
                                  nextCols[cIdx] = e.target.value
                                  setDraft({
                                    ...draft,
                                    content: { ...draftTableContent, columns: nextCols },
                                  })
                                }}
                                className="w-full px-2 py-1 rounded border border-slate-300 bg-white font-bold"
                              />
                            </th>
                          )
                        })}
                        <th className="w-8" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(draftTableContent.rows || []).map((row, rIdx) => {
                        const isRowDragging = dragRowIdx === rIdx
                        const isRowDropTarget = dropRowIdx === rIdx && dragRowIdx !== null && dragRowIdx !== rIdx
                        return (
                          <tr
                            key={rIdx}
                            onDragOver={e => {
                              if (dragRowIdx === null) return
                              e.preventDefault()
                              e.dataTransfer.dropEffect = 'move'
                              if (dropRowIdx !== rIdx) setDropRowIdx(rIdx)
                            }}
                            onDrop={e => {
                              if (dragRowIdx === null) return
                              e.preventDefault()
                              reorderTableRow(dragRowIdx, rIdx)
                              setDragRowIdx(null)
                              setDropRowIdx(null)
                            }}
                            className={`transition-colors ${
                              isRowDragging ? 'opacity-40 bg-slate-50' : ''
                            } ${isRowDropTarget ? 'bg-emerald-50 ring-2 ring-inset ring-emerald-500' : ''}`}
                          >
                            <td className="p-1 text-center">
                              <div
                                draggable
                                onDragStart={e => {
                                  setDragColIdx(null)
                                  setDropColIdx(null)
                                  setDragRowIdx(rIdx)
                                  e.dataTransfer.effectAllowed = 'move'
                                  e.dataTransfer.setData('text/plain', `row:${rIdx}`)
                                }}
                                onDragEnd={() => {
                                  setDragRowIdx(null)
                                  setDropRowIdx(null)
                                }}
                                className="inline-flex items-center justify-center p-1 rounded text-slate-400 hover:text-emerald-700 hover:bg-emerald-50 cursor-grab active:cursor-grabbing select-none"
                                title="Drag to reorder row"
                              >
                                <GripVertical className="w-4 h-4" />
                              </div>
                            </td>
                            {row.map((cell, cIdx) => {
                              const isColHighlight =
                                dropColIdx === cIdx && dragColIdx !== null && dragColIdx !== cIdx
                              return (
                                <td
                                  key={cIdx}
                                  onDragOver={e => {
                                    if (dragColIdx === null) return
                                    e.preventDefault()
                                    e.dataTransfer.dropEffect = 'move'
                                    if (dropColIdx !== cIdx) setDropColIdx(cIdx)
                                  }}
                                  onDrop={e => {
                                    if (dragColIdx === null) return
                                    e.preventDefault()
                                    reorderTableColumn(dragColIdx, cIdx)
                                    setDragColIdx(null)
                                    setDropColIdx(null)
                                  }}
                                  className={`p-1.5 min-w-[140px] ${
                                    isColHighlight ? 'bg-emerald-50/70' : ''
                                  }`}
                                >
                                  <input
                                    value={cell}
                                    onChange={e => {
                                      const nextRows = (draftTableContent.rows || []).map(r => [...r])
                                      nextRows[rIdx][cIdx] = e.target.value
                                      setDraft({
                                        ...draft,
                                        content: { ...draftTableContent, rows: nextRows },
                                      })
                                    }}
                                    className="w-full px-2 py-1 rounded border border-slate-200"
                                  />
                                </td>
                              )
                            })}
                            <td className="p-1 text-center">
                              <button
                                type="button"
                                onClick={() => {
                                  const nextRows = (draftTableContent.rows || []).filter(
                                    (_, idx) => idx !== rIdx
                                  )
                                  setDraft({
                                    ...draft,
                                    content: { ...draftTableContent, rows: nextRows },
                                  })
                                }}
                                className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                                title="Delete row"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                      Key Takeaway (Optional)
                    </label>
                    <input
                      value={draftTableContent.keyTakeaway || ''}
                      onChange={e =>
                        setDraft({
                          ...draft,
                          content: { ...draftTableContent, keyTakeaway: e.target.value },
                        })
                      }
                      className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                      Brief Footnote / Units (Optional)
                    </label>
                    <input
                      value={draftTableContent.notes || ''}
                      onChange={e =>
                        setDraft({
                          ...draft,
                          content: { ...draftTableContent, notes: e.target.value },
                        })
                      }
                      className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Mermaid Flowchart Editor */}
            {!isDraftTable && draftFlowContent && (
              <div className="space-y-3">
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                    Mermaid Diagram Syntax
                  </label>
                  <textarea
                    rows={8}
                    value={draftFlowContent.mermaidCode || ''}
                    onChange={e =>
                      setDraft({
                        ...draft,
                        content: { ...draftFlowContent, mermaidCode: e.target.value },
                      })
                    }
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs font-mono bg-slate-50 focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
                  />
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                      Key Takeaway (Optional)
                    </label>
                    <input
                      value={draftFlowContent.keyTakeaway || ''}
                      onChange={e =>
                        setDraft({
                          ...draft,
                          content: { ...draftFlowContent, keyTakeaway: e.target.value },
                        })
                      }
                      className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                      Legend / Abbreviations (Optional)
                    </label>
                    <input
                      value={draftFlowContent.legend || ''}
                      onChange={e =>
                        setDraft({
                          ...draft,
                          content: { ...draftFlowContent, legend: e.target.value },
                        })
                      }
                      className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Live Student Preview */}
            <div className="space-y-2 pt-2">
              <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                Live Student View (test Blur Answers &amp; Mermaid zoom here)
              </div>
              <RevisionAssetCard
                asset={{
                  id: draft.id || 0,
                  chapterId: chapter.id,
                  topic: draft.topic || defaultTopic,
                  title: draft.title || 'Untitled Sheet',
                  subtitle: draft.subtitle || null,
                  assetType: draft.assetType,
                  content: draft.content,
                  keywords: draft.keywordsText
                    .split(',')
                    .map(k => k.trim())
                    .filter(Boolean),
                  sortOrder: 0,
                }}
                chapterId={chapter.id}
                isAdminPreview={true}
              />
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => handleSaveDraft(false)}
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer disabled:opacity-60"
              >
                <Save className="w-3.5 h-3.5" />
                <span>Save as Draft</span>
              </button>
              <button
                type="button"
                onClick={() => handleSaveDraft(true)}
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold shadow-xs cursor-pointer disabled:opacity-60"
              >
                {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                <span>Save &amp; Publish</span>
              </button>
            </div>
          </section>
        )}

        {/* 4. Existing Chapter Assets List */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-extrabold text-slate-900">
              Chapter Quick Revision Sheets ({assets.length})
            </h2>
            {assets.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleCleanAllSheetsQNumbers}
                  disabled={cleaningAllQ}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-100 text-xs font-bold text-slate-700 cursor-pointer disabled:opacity-50"
                  title="Remove Q#1022 citations from all saved tables & Important Facts to Remember"
                >
                  {cleaningAllQ ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                  <span>{cleaningAllQ ? 'Cleaning...' : 'Clean All Q# Tags'}</span>
                </button>
                <button
                  type="button"
                  onClick={openClearAllModal}
                  disabled={clearingAllSheets}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-50 border border-rose-200 hover:bg-rose-100 text-xs font-bold text-rose-700 cursor-pointer disabled:opacity-50"
                  title="Permanently delete all saved revision sheets for this chapter"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Clean All Revision Data</span>
                </button>
              </div>
            )}
          </div>

          {assets.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-sm text-slate-500">
              No quick revision tables or flowcharts yet. Use the AI Recommender or Prompt builder above!
            </div>
          ) : (
            <div className="space-y-5">
              {assets.map((asset, idx) => (
                <div key={asset.id} className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 px-2">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => moveAsset(idx, -1)}
                        disabled={idx === 0}
                        className="p-1.5 rounded-lg bg-white border border-slate-200 text-slate-600 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                        title="Move Up"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => moveAsset(idx, 1)}
                        disabled={idx === assets.length - 1}
                        className="p-1.5 rounded-lg bg-white border border-slate-200 text-slate-600 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                        title="Move Down"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => togglePublish(asset)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold border cursor-pointer ${
                          asset.isPublished
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-amber-50 text-amber-800 border-amber-200'
                        }`}
                      >
                        {asset.isPublished ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                        <span>{asset.isPublished ? 'Published' : 'Draft'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => startEditAsset(asset)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>Edit</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteAsset(asset.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold bg-white border border-rose-200 text-rose-600 hover:bg-rose-50 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete</span>
                      </button>
                    </div>
                  </div>

                  <RevisionAssetCard
                    asset={asset}
                    chapterId={chapter.id}
                    showDraftBadge={true}
                    isAdminPreview={true}
                  />
                </div>
              ))}
            </div>
          )}
        </section>
      </main>

      {isClearAllModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs"
          onClick={closeClearAllModal}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="clear-all-revision-title"
            className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 px-6 pt-5 pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-rose-100 text-rose-600 flex items-center justify-center shrink-0">
                  <AlertCircle className="w-5 h-5" />
                </div>
                <div>
                  <h3
                    id="clear-all-revision-title"
                    className="text-base font-extrabold text-slate-900"
                  >
                    Clean All Revision Sheet Data?
                  </h3>
                  <p className="text-xs text-slate-500">{chapter.name}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={closeClearAllModal}
                disabled={clearingAllSheets}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 cursor-pointer disabled:opacity-50"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              <div className="rounded-xl bg-rose-50 border border-rose-200 p-3.5 text-xs text-rose-900 leading-relaxed space-y-1.5">
                <p className="font-bold">
                  Warning: This action is permanent and irreversible.
                </p>
                <p>
                  All <span className="font-bold">{assets.length}</span> saved quick revision{' '}
                  {assets.length === 1 ? 'sheet' : 'sheets'} in{' '}
                  <span className="font-bold">&ldquo;{chapter.name}&rdquo;</span> will be
                  permanently deleted and cannot be recovered.
                </p>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="confirm-delete-revision-input"
                  className="block text-xs font-bold text-slate-700"
                >
                  Type <span className="font-mono text-rose-700 bg-rose-50 px-1.5 py-0.5 rounded border border-rose-200">DELETE</span> to confirm
                </label>
                <input
                  id="confirm-delete-revision-input"
                  type="text"
                  value={clearAllConfirmText}
                  onChange={e => setClearAllConfirmText(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter' && clearAllConfirmText.trim() === 'DELETE') {
                      handleConfirmClearAllSheets()
                    }
                  }}
                  placeholder="Type DELETE"
                  autoFocus
                  disabled={clearingAllSheets}
                  className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-rose-500/30 focus:border-rose-500 disabled:bg-slate-50"
                />
              </div>

              {clearAllError && (
                <p className="text-xs font-semibold text-rose-600">{clearAllError}</p>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={closeClearAllModal}
                  disabled={clearingAllSheets}
                  className="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmClearAllSheets}
                  disabled={clearingAllSheets || clearAllConfirmText.trim() !== 'DELETE'}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {clearingAllSheets ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="w-3.5 h-3.5" />
                  )}
                  <span>{clearingAllSheets ? 'Deleting...' : 'Delete All Revision Data'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
