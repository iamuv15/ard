import prisma from '@/lib/prisma'
import { callGeminiJson, getAllGeminiKeys, runConcurrentPool } from '@/lib/geminiPool'

export type LedgerFact = {
  id: string
  entity: string
  attribute: string
  values: string[]
  synonyms: string[]
  topic: string
  questionIds: number[]
}

export type TopicSummaryItem = {
  topic: string
  questionCount: number
  topEntities: string[]
}

export type ChapterLedgerPayload = {
  chapterId: number
  chapterName: string
  questionCount: number
  currentQuestionCount: number
  totalFacts: number
  syncedAt: string | null
  stale: boolean
  facts: LedgerFact[]
  topicsSummary: TopicSummaryItem[]
}

const CHUNK_SIZE = 70

function normalizeKey(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

function getCorrectOptionText(q: {
  correctAnswer: string
  optionA: string
  optionB: string
  optionC: string
  optionD: string
  optionE: string | null
}): string {
  const key = (q.correctAnswer || '').trim().toUpperCase()
  if (key === 'A') return q.optionA
  if (key === 'B') return q.optionB
  if (key === 'C') return q.optionC
  if (key === 'D') return q.optionD
  if (key === 'E' && q.optionE) return q.optionE
  return q.correctAnswer || ''
}

export async function getChapterLedgerStatus(chapterId: number): Promise<ChapterLedgerPayload | null> {
  const chapter = await prisma.chapter.findUnique({
    where: { id: chapterId },
    select: {
      id: true,
      name: true,
      quizLedger: true,
    },
  })
  if (!chapter) return null

  const currentQuestionCount = await prisma.question.count({
    where: { quiz: { chapterId } },
  })

  const ledger = chapter.quizLedger
  const facts = Array.isArray(ledger?.factsJson)
    ? (ledger.factsJson as unknown as LedgerFact[])
    : []
  const topicsSummary = Array.isArray(ledger?.topicsSummary)
    ? (ledger.topicsSummary as unknown as TopicSummaryItem[])
    : []

  return {
    chapterId: chapter.id,
    chapterName: chapter.name,
    questionCount: ledger?.questionCount ?? 0,
    currentQuestionCount,
    totalFacts: ledger?.totalFacts ?? facts.length,
    syncedAt: ledger?.syncedAt ? ledger.syncedAt.toISOString() : null,
    stale: !ledger || ledger.questionCount !== currentQuestionCount,
    facts,
    topicsSummary,
  }
}

export async function getOrMineChapterQuizLedger(
  chapterId: number,
  options?: {
    forceRefresh?: boolean
    onProgress?: (info: {
      completedChunks: number
      totalChunks: number
      processedQuestions: number
      totalQuestions: number
    }) => void
  }
): Promise<ChapterLedgerPayload> {
  const chapter = await prisma.chapter.findUnique({
    where: { id: chapterId },
    select: {
      id: true,
      name: true,
      quizLedger: true,
    },
  })
  if (!chapter) {
    throw new Error('Chapter not found')
  }

  const allQuestions = await prisma.question.findMany({
    where: { quiz: { chapterId } },
    orderBy: [{ quiz: { order: 'asc' } }, { id: 'asc' }],
    select: {
      id: true,
      questionText: true,
      optionA: true,
      optionB: true,
      optionC: true,
      optionD: true,
      optionE: true,
      correctAnswer: true,
      explanation: true,
      topic: true,
      quiz: {
        select: {
          name: true,
          topic: true,
        },
      },
    },
  })

  const currentQuestionCount = allQuestions.length
  const existing = chapter.quizLedger

  if (
    !options?.forceRefresh &&
    existing &&
    existing.questionCount === currentQuestionCount &&
    Array.isArray(existing.factsJson) &&
    (existing.factsJson as unknown[]).length > 0
  ) {
    return {
      chapterId: chapter.id,
      chapterName: chapter.name,
      questionCount: existing.questionCount,
      currentQuestionCount,
      totalFacts: existing.totalFacts,
      syncedAt: existing.syncedAt.toISOString(),
      stale: false,
      facts: existing.factsJson as unknown as LedgerFact[],
      topicsSummary: Array.isArray(existing.topicsSummary)
        ? (existing.topicsSummary as unknown as TopicSummaryItem[])
        : [],
    }
  }

  if (allQuestions.length === 0) {
    return {
      chapterId: chapter.id,
      chapterName: chapter.name,
      questionCount: 0,
      currentQuestionCount: 0,
      totalFacts: 0,
      syncedAt: new Date().toISOString(),
      stale: false,
      facts: [],
      topicsSummary: [],
    }
  }

  // Chunk ALL questions for parallel concurrent extraction across all configured keys
  const chunks: Array<typeof allQuestions> = []
  for (let i = 0; i < allQuestions.length; i += CHUNK_SIZE) {
    chunks.push(allQuestions.slice(i, i + CHUNK_SIZE))
  }

  const keyCount = Math.max(getAllGeminiKeys().length, 1)
  const concurrency = Math.min(Math.max(keyCount * 2, 2), 6)

  let completedChunks = 0
  let processedQuestions = 0

  const chunkOutputs = await runConcurrentPool(chunks, concurrency, async chunk => {
    const compactText = chunk
      .map(q => {
        const topicLabel = q.topic || q.quiz?.topic || q.quiz?.name || 'General'
        const ans = getCorrectOptionText(q)
        const expl = q.explanation ? q.explanation.replace(/\s+/g, ' ').slice(0, 180) : ''
        const opts = [q.optionA, q.optionB, q.optionC, q.optionD, q.optionE]
          .filter(Boolean)
          .map(o => String(o).slice(0, 45))
          .join(' | ')
        return `Q#${q.id} [${topicLabel}] ${q.questionText.replace(/\s+/g, ' ').slice(0, 160)} | Ans: ${ans.slice(0, 100)} | Opts: (${opts})${expl ? ` | Note: ${expl}` : ''}`
      })
      .join('\n')

    const miningPrompt = `You are a high-precision NABARD / ICAR ARD Knowledge Extractor.
Analyze EVERY single question below (from chapter "${chapter.name}") — including stems, correct answers, option choices, and notes/explanations — and extract a structured inventory of ALL tested facts.

CRITICAL RULES:
1. Extract concrete (entity, attribute, values, synonyms, topic, questionIds) entries covering 100% of these questions.
2. Pay special attention to:
   - Alternate terminologies & synonyms tested across questions or options (e.g., if one question or explanation calls young male pig "Boarling" and another says "Piglet", include BOTH in synonyms/values!).
   - Exact numbers, pH/EC/temperature/gestation ranges, breeds, causative agents, varieties, laws, and exceptions.
3. Group similar items cleanly within this chunk and preserve exact Q# IDs (integers) that support each fact.
4. Output STRICT JSON ONLY:
{
  "facts": [
    {
      "entity": "Short canonical entity/subject name (e.g. Pig, Saline Soil, Wheat)",
      "attribute": "Specific parameter/dimension (e.g. Young Male, EC Threshold, Critical Stage)",
      "values": ["Exact crisp value(s) or facts"],
      "synonyms": ["Any alternate terms, Indian names, or acronyms mentioned"],
      "topic": "Canonical topic name",
      "questionIds": [101, 104]
    }
  ]
}

QUESTIONS BATCH (${chunk.length} questions):
${compactText}`

    try {
      const { data } = await callGeminiJson<{
        facts?: Array<{
          entity?: string
          attribute?: string
          values?: string[]
          synonyms?: string[]
          topic?: string
          questionIds?: number[]
        }>
      }>({
        parts: [{ text: miningPrompt }],
        temperature: 0.1,
      })

      completedChunks += 1
      processedQuestions += chunk.length
      options?.onProgress?.({
        completedChunks,
        totalChunks: chunks.length,
        processedQuestions,
        totalQuestions: allQuestions.length,
      })
      return Array.isArray(data?.facts) ? data.facts : []
    } catch (err) {
      console.error('[chapterQuizMiner] Chunk extraction error:', err)
      completedChunks += 1
      processedQuestions += chunk.length
      options?.onProgress?.({
        completedChunks,
        totalChunks: chunks.length,
        processedQuestions,
        totalQuestions: allQuestions.length,
      })
      return []
    }
  })

  // Reduce / Merge across all chunks cleanly
  const validQIds = new Set(allQuestions.map(q => q.id))
  const mergedMap = new Map<
    string,
    {
      entity: string
      attribute: string
      values: Set<string>
      synonyms: Set<string>
      topic: string
      questionIds: Set<number>
    }
  >()

  for (const factList of chunkOutputs) {
    for (const raw of factList) {
      const entity = String(raw.entity || '').trim()
      const attribute = String(raw.attribute || '').trim()
      if (!entity || !attribute) continue

      const mergeKey = `${normalizeKey(entity)}::${normalizeKey(attribute)}`
      let entry = mergedMap.get(mergeKey)
      if (!entry) {
        entry = {
          entity,
          attribute,
          values: new Set(),
          synonyms: new Set(),
          topic: String(raw.topic || 'General').trim() || 'General',
          questionIds: new Set(),
        }
        mergedMap.set(mergeKey, entry)
      }

      for (const v of raw.values || []) {
        const s = String(v).trim()
        if (s) entry.values.add(s)
      }
      for (const syn of raw.synonyms || []) {
        const s = String(syn).trim()
        if (s) entry.synonyms.add(s)
      }
      for (const qid of raw.questionIds || []) {
        const num = Number(qid)
        if (Number.isInteger(num) && validQIds.has(num)) {
          entry.questionIds.add(num)
        }
      }
    }
  }

  // Enrich with aliases from existing ChapterConcept capsules where entities match
  const concepts = await prisma.chapterConcept.findMany({
    where: { chapterId },
    select: { term: true, aliases: true, relatedTerms: true },
  })
  const conceptAliasMap = new Map<string, string[]>()
  for (const c of concepts) {
    const key = normalizeKey(c.term)
    if (c.aliases && c.aliases.length > 0) {
      conceptAliasMap.set(key, c.aliases)
    }
  }

  let factCounter = 0
  const mergedFacts: LedgerFact[] = Array.from(mergedMap.values())
    .map(entry => {
      const entityAliases = conceptAliasMap.get(normalizeKey(entry.entity)) || []
      for (const a of entityAliases) entry.synonyms.add(a)
      factCounter += 1
      return {
        id: `lf_${factCounter}`,
        entity: entry.entity,
        attribute: entry.attribute,
        values: Array.from(entry.values),
        synonyms: Array.from(entry.synonyms),
        topic: entry.topic,
        questionIds: Array.from(entry.questionIds).sort((a, b) => a - b),
      }
    })
    .sort((a, b) => b.questionIds.length - a.questionIds.length)

  // Build authentic topic breakdown from raw questions + top entities
  const topicQCounts = new Map<string, number>()
  for (const q of allQuestions) {
    const t = (q.topic || q.quiz?.topic || q.quiz?.name || 'General').trim()
    topicQCounts.set(t, (topicQCounts.get(t) || 0) + 1)
  }

  const topicEntitiesMap = new Map<string, Set<string>>()
  for (const f of mergedFacts) {
    const set = topicEntitiesMap.get(f.topic) || new Set<string>()
    if (set.size < 8) set.add(f.entity)
    topicEntitiesMap.set(f.topic, set)
  }

  const topicsSummary: TopicSummaryItem[] = Array.from(topicQCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([topic, questionCount]) => ({
      topic,
      questionCount,
      topEntities: Array.from(topicEntitiesMap.get(topic) || []),
    }))

  const saved = await prisma.chapterQuizLedger.upsert({
    where: { chapterId },
    create: {
      chapterId,
      questionCount: currentQuestionCount,
      totalFacts: mergedFacts.length,
      factsJson: mergedFacts as unknown as object,
      topicsSummary: topicsSummary as unknown as object,
      syncedAt: new Date(),
    },
    update: {
      questionCount: currentQuestionCount,
      totalFacts: mergedFacts.length,
      factsJson: mergedFacts as unknown as object,
      topicsSummary: topicsSummary as unknown as object,
      syncedAt: new Date(),
    },
  })

  return {
    chapterId: chapter.id,
    chapterName: chapter.name,
    questionCount: saved.questionCount,
    currentQuestionCount,
    totalFacts: saved.totalFacts,
    syncedAt: saved.syncedAt.toISOString(),
    stale: false,
    facts: mergedFacts,
    topicsSummary,
  }
}

export function selectRelevantLedgerFacts(
  facts: LedgerFact[],
  queryText: string,
  limit = 110
): { selectedFacts: LedgerFact[]; matchedQuestionIds: number[] } {
  if (facts.length === 0) {
    return { selectedFacts: [], matchedQuestionIds: [] }
  }

  const tokens = Array.from(
    new Set(
      queryText
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(w => w.length >= 2)
    )
  )

  const scored = facts.map(fact => {
    const haystack = [
      fact.entity,
      fact.attribute,
      fact.topic,
      ...fact.values,
      ...fact.synonyms,
    ]
      .join(' ')
      .toLowerCase()

    let tokenHits = 0
    for (const tok of tokens) {
      if (haystack.includes(tok)) tokenHits += 1
    }

    const weightScore = Math.min(fact.questionIds.length, 6) * 0.35
    return {
      fact,
      score: tokenHits * 3 + weightScore,
      tokenHits,
    }
  })

  scored.sort((a, b) => b.score - a.score)

  const matched = scored.filter(s => s.tokenHits > 0).slice(0, limit)
  const selectedFacts =
    matched.length >= Math.min(25, facts.length)
      ? matched.map(m => m.fact)
      : scored.slice(0, limit).map(m => m.fact)

  const qidSet = new Set<number>()
  for (const f of selectedFacts) {
    for (const qid of f.questionIds) qidSet.add(qid)
  }

  return {
    selectedFacts,
    matchedQuestionIds: Array.from(qidSet),
  }
}

export function formatLedgerFactsForPrompt(facts: LedgerFact[]): string {
  if (facts.length === 0) return 'No extracted quiz ledger facts available.'
  return facts
    .map(f => {
      const syns = f.synonyms.length > 0 ? ` [Synonyms/AKA: ${f.synonyms.join(' / ')}]` : ''
      const qCount = f.questionIds.length > 0 ? ` (${f.questionIds.length} MCQs)` : ''
      return `- ${f.entity} | ${f.attribute}: ${f.values.join(' ; ')}${syns} — Topic: ${f.topic}${qCount}`
    })
    .join('\n')
}

export async function fetchRawQuestionsContext(
  chapterId: number,
  prioritizedQuestionIds: number[],
  fallbackKeywords: string[],
  limit = 60
): Promise<string> {
  const seenIds = new Set<number>()
  const collected: Array<{
    id: number
    topic: string | null
    questionText: string
    optionA: string
    optionB: string
    optionC: string
    optionD: string
    optionE: string | null
    correctAnswer: string
    explanation: string | null
    quiz: { name: string }
  }> = []

  if (prioritizedQuestionIds.length > 0) {
    const primary = await prisma.question.findMany({
      where: {
        quiz: { chapterId },
        id: { in: prioritizedQuestionIds.slice(0, limit) },
      },
      select: {
        id: true,
        topic: true,
        questionText: true,
        optionA: true,
        optionB: true,
        optionC: true,
        optionD: true,
        optionE: true,
        correctAnswer: true,
        explanation: true,
        quiz: { select: { name: true } },
      },
    })
    for (const q of primary) {
      seenIds.add(q.id)
      collected.push(q)
    }
  }

  if (collected.length < limit) {
    const cleanKw = fallbackKeywords.filter(w => w.length >= 3).slice(0, 8)
    const secondary = await prisma.question.findMany({
      where: {
        quiz: { chapterId },
        id: { notIn: Array.from(seenIds) },
        ...(cleanKw.length > 0
          ? {
              OR: cleanKw.flatMap(kw => [
                { questionText: { contains: kw, mode: 'insensitive' as const } },
                { topic: { contains: kw, mode: 'insensitive' as const } },
                { explanation: { contains: kw, mode: 'insensitive' as const } },
              ]),
            }
          : {}),
      },
      take: limit - collected.length,
      select: {
        id: true,
        topic: true,
        questionText: true,
        optionA: true,
        optionB: true,
        optionC: true,
        optionD: true,
        optionE: true,
        correctAnswer: true,
        explanation: true,
        quiz: { select: { name: true } },
      },
    })
    for (const q of secondary) collected.push(q)
  }

  return collected
    .map(q => {
      const ans = getCorrectOptionText(q)
      const expl = q.explanation ? ` | Note: ${q.explanation.replace(/\s+/g, ' ').slice(0, 150)}` : ''
      return `[Q#${q.id} • ${q.topic || q.quiz.name}] ${q.questionText.replace(/\s+/g, ' ').slice(0, 150)} -> Ans: ${ans.slice(0, 95)}${expl}`
    })
    .join('\n')
}
