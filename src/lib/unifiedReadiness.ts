// Shared daily readiness v2 module (identical across Base, +BJJ, +Bodybuilding, and +Yoga).
// Implements API-CONTRACT-v2.md and RESULT-MATRIX.csv (18 results, 256-combo exact coverage).

import type { SupabaseClient } from '@supabase/supabase-js'
import questionData from '../data/readiness-questions.json'
import appCopyData from '../data/readiness-sport-copy.json'
import matrixData from '../data/readiness-matrix.json'
import suggestionsData from '../data/gauge-suggestions.json'

export type ReadinessAppId = 'base' | 'bjj' | 'bodybuilding' | 'yoga'
export type QuestionScore = 1 | 2 | 3 | 4
export type GaugeLevel = 1 | 2 | 3 | 4
export type ReadinessDriver = 'sleep' | 'energy' | 'body' | 'focus' | 'none'
export type QuestionKey = 'body' | 'energy' | 'sleep' | 'focus'

export interface UnifiedQuestionConfig {
  id: string
  mapsTo: QuestionKey
  shortLabel: string
  prompt: string
  showPlanJoints?: boolean
  choices: readonly { label: string; score: QuestionScore; icon: string }[]
}

// The current app's questions, choice labels, icons and API mapping are configuration.
export const UNIFIED_QUESTIONS: readonly UnifiedQuestionConfig[] = questionData.questions as UnifiedQuestionConfig[]

export function validateQuestionConfig(questions: readonly UnifiedQuestionConfig[]): boolean {
  const targets = ['body', 'energy', 'sleep', 'focus']
  return questions.length === 4 &&
    new Set(questions.map((q) => q.id)).size === 4 &&
    new Set(questions.map((q) => q.mapsTo)).size === 4 &&
    questions.every((q) => q.id.length > 0 && targets.includes(q.mapsTo) && q.prompt.length > 0 &&
      q.choices.length === 4 && q.choices.every((c, i) => c.score === i + 1 && c.label.length > 0 && c.icon.length > 0))
}

if (!validateQuestionConfig(UNIFIED_QUESTIONS)) {
  throw new Error('Invalid readiness question configuration')
}

export function mapConfiguredAnswers(
  selected: Partial<Record<string, QuestionScore>>,
  questions: readonly UnifiedQuestionConfig[] = UNIFIED_QUESTIONS,
): UnifiedAnswers | null {
  if (!validateQuestionConfig(questions)) throw new Error('Invalid readiness question configuration')
  const mapped: Partial<UnifiedAnswers> = {}
  for (const q of questions) {
    const value = selected[q.id]
    if (value === undefined || !q.choices.some((c) => c.score === value)) return null
    mapped[q.mapsTo] = value
  }
  return mapped as UnifiedAnswers
}

export interface UnifiedAnswers {
  body: QuestionScore
  energy: QuestionScore
  sleep: QuestionScore
  focus: QuestionScore
}

export interface UnifiedCheckinRecord {
  app: ReadinessAppId
  checkin_date: string // local YYYY-MM-DD (never toISOString)
  body_score: QuestionScore
  energy_score: QuestionScore
  sleep_score: QuestionScore
  focus_score: QuestionScore
  overall_level: GaugeLevel
  driver: ReadinessDriver
  result_id: string // ^l[1-4]-(sleep|energy|body|focus|none)$
  score: number // 0..100 (computed by server on RPC; computed locally for localStorage fallback)
  extras?: Record<string, unknown>
  saved_at: string
}

export interface ReadinessAveragesSummary {
  avg_7d: number | null
  avg_30d: number | null
  avg_all: number | null
  count_7d: number
  count_30d: number
  count_all: number
  last_checkin_date: string | null
  avg_body_7d: number | null
  avg_body_30d: number | null
  avg_body_all: number | null
  avg_energy_7d: number | null
  avg_energy_30d: number | null
  avg_energy_all: number | null
  avg_sleep_7d: number | null
  avg_sleep_30d: number | null
  avg_sleep_all: number | null
  avg_focus_7d: number | null
  avg_focus_30d: number | null
  avg_focus_all: number | null
}

export interface ResultMatrixEntry {
  resultId: string
  matrixCode: string
  level: GaugeLevel
  levelName: string
  driver: ReadinessDriver
  libraryBand: string
  headline: string
  caption: string
  getReadyBlock: string
  getReadyMinutes: number
  getReadySteps: string[]
  trainingAdjustment: string
  initialTipIds: string[]
  backfillRules: string
  sportDrafts: {
    base: string
    bjj: string
    bodybuilding: string
    yoga: string
  }
}

export interface ResultMatrixFile {
  version: number
  source: string
  entries: ResultMatrixEntry[]
}

export type ReadinessTopic = 'sleep' | 'food' | 'water' | 'training' | 'practice' | 'focus' | 'body'

export interface SuggestionEntry {
  id: string
  level: GaugeLevel
  driver: ReadinessDriver
  sourceTag?: string
  topic?: ReadinessTopic
  text: string
  sportText: string | null
  citation: { source: string; url: string; note: string } | null
  active: boolean
}

export interface SuggestionFile {
  version: number
  app: 'base' | 'bjj' | 'bb' | 'yoga'
  entries: SuggestionEntry[]
}

export interface UnifiedReadinessStorageAdapter {
  getToday(userId: string, today?: string): Promise<UnifiedCheckinRecord | null>
  saveToday(
    userId: string,
    answers: UnifiedAnswers,
    extras?: Record<string, unknown>,
    today?: string,
  ): Promise<UnifiedCheckinRecord>
  getAverages(userId: string, today?: string): Promise<ReadinessAveragesSummary>
  getHistory(userId: string, days?: number, today?: string): Promise<UnifiedCheckinRecord[]>
}

// ---- API-CONTRACT-v2.md RPC definitions (isolated in one place) ------------
export const RESULT_ID_PATTERN = /^l[1-4]-(sleep|energy|body|focus|none)$/

export const READINESS_RPC_CONTRACT = {
  table: 'readiness_checkins',
  upsertRpc: 'upsert_readiness_checkin',
  averagesRpc: 'get_readiness_averages',
  historyRpc: 'get_readiness_history',
  buildUpsertParams(rec: UnifiedCheckinRecord) {
    // Server computes score (0..100). Never send p_score, p_day_type, or user_id.
    return {
      p_app: rec.app,
      p_checkin_date: rec.checkin_date,
      p_body: rec.body_score,
      p_energy: rec.energy_score,
      p_sleep: rec.sleep_score,
      p_focus: rec.focus_score,
      p_overall_level: rec.overall_level,
      p_driver: rec.driver,
      p_result_id: rec.result_id,
      ...(rec.extras && Object.keys(rec.extras).length > 0 ? { p_extras: rec.extras } : {}),
    }
  },
} as const

// ---- Local date, scoring, sum-based level, and driver tie-break ------------
export function localDateKey(d: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** 0..100 gauge dial value matching server formula: round(avg(((s - 1) / 3) * 100)). */
export function computeGaugeScore0to100(answers: UnifiedAnswers): number {
  const vals = [answers.body, answers.energy, answers.sleep, answers.focus]
  const total = vals.reduce((acc, s) => acc + ((s - 1) / 3) * 100, 0)
  return Math.round(total / vals.length)
}

/**
 * RESULT-MATRIX.md level thresholds from the SUM of the 4 answers (4..16):
 * 4..7 -> 1 (Rough), 8..10 -> 2 (Fair), 11..13 -> 3 (Good), 14..16 -> 4 (Great).
 */
export function levelFromQuestionSum(sum: number): GaugeLevel {
  const rounded = Math.round(sum)
  if (rounded <= 7) return 1
  if (rounded <= 10) return 2
  if (rounded <= 13) return 3
  return 4
}

export function levelFromAnswers(answers: UnifiedAnswers): GaugeLevel {
  return levelFromQuestionSum(answers.body + answers.energy + answers.sleep + answers.focus)
}

/**
 * RESULT-MATRIX.md driver rule:
 * - "none" when every answer is >= 3
 * - otherwise lowest answer, ties broken strictly: sleep -> body -> energy -> focus
 */
export const DRIVER_TIE_ORDER: readonly Exclude<ReadinessDriver, 'none'>[] = ['sleep', 'body', 'energy', 'focus']

export function findPrimaryDriver(answers: {
  sleep: number
  body: number
  energy: number
  focus: number
}): ReadinessDriver {
  if (answers.sleep >= 3 && answers.body >= 3 && answers.energy >= 3 && answers.focus >= 3) {
    return 'none'
  }
  const minVal = Math.min(answers.sleep, answers.body, answers.energy, answers.focus)
  return DRIVER_TIE_ORDER.find((k) => answers[k] === minVal)!
}

export function buildResultId(level: GaugeLevel, driver: ReadinessDriver): string {
  const id = `l${level}-${driver}`
  if (!RESULT_ID_PATTERN.test(id)) {
    throw new Error(`Invalid readiness result_id: ${id}`)
  }
  return id
}

/** Gauge level & lowest driver from 7d per-question averages (API-CONTRACT-v2.md). */
export function gaugeStateFromSummary(
  summary: ReadinessAveragesSummary | null,
  window: '7d' | '30d' | 'all' = '7d',
):
  | { empty: true }
  | { empty: false; level: GaugeLevel; driver: ReadinessDriver; dialScore: number } {
  if (!summary) return { empty: true }
  const count = summary[`count_${window}`]
  const avgScore = summary[`avg_${window}`]
  const body = summary[`avg_body_${window}`]
  const energy = summary[`avg_energy_${window}`]
  const sleep = summary[`avg_sleep_${window}`]
  const focus = summary[`avg_focus_${window}`]
  if (count < 3 || avgScore == null || body == null || energy == null || sleep == null || focus == null) {
    return { empty: true }
  }
  const level = levelFromQuestionSum(body + energy + sleep + focus)
  const driver = findPrimaryDriver({ sleep, body, energy, focus })
  return { empty: false, level, driver, dialScore: avgScore }
}

export function shouldShowDailyCheckin(
  userId: string | null | undefined,
  todayRow: UnifiedCheckinRecord | null,
  skippedToday: boolean,
): boolean {
  return Boolean(userId) && todayRow === null && !skippedToday
}

// ---- Result Matrix Loader (18 rows from RESULT-MATRIX.csv, fail-loud) ------
const VALID_DRIVERS = new Set<ReadinessDriver>(['sleep', 'energy', 'body', 'focus', 'none'])

export function validateResultMatrix(data: unknown): data is ResultMatrixFile {
  if (!data || typeof data !== 'object') return false
  const f = data as Record<string, unknown>
  if ((f.version !== 1 && f.version !== 2 && f.version !== 3) || !Array.isArray(f.entries) || f.entries.length !== 18) return false
  return f.entries.every((e) => {
    if (!e || typeof e !== 'object') return false
    const r = e as Record<string, unknown>
    return (
      typeof r.resultId === 'string' &&
      RESULT_ID_PATTERN.test(r.resultId) &&
      (r.level === 1 || r.level === 2 || r.level === 3 || r.level === 4) &&
      typeof r.driver === 'string' &&
      VALID_DRIVERS.has(r.driver as ReadinessDriver) &&
      r.resultId === `l${r.level}-${r.driver}` &&
      typeof r.headline === 'string' &&
      r.headline.length > 0 &&
      typeof r.caption === 'string' &&
      Array.isArray(r.getReadySteps)
    )
  })
}

export const RESULT_MATRIX: ResultMatrixFile = matrixData as ResultMatrixFile

export function lookupMatrixResult(
  level: GaugeLevel,
  driver: ReadinessDriver,
  matrix: ResultMatrixFile = RESULT_MATRIX,
): ResultMatrixEntry {
  const id = buildResultId(level, driver)
  const found = matrix.entries.find((e) => e.resultId === id)
  if (!found) {
    throw new Error(`Result matrix entry not found for ${id}`)
  }
  return found
}

// ---- Rotating Suggestion Library (57 entries, driver-first + backfill) -----
function hashSeed(str: string): number {
  let h = 2166136261
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

function seededShuffle<T>(items: readonly T[], seed: number): T[] {
  const arr = [...items]
  let s = seed || 1
  for (let i = arr.length - 1; i > 0; i--) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    const j = s % (i + 1)
    ;[arr[i], arr[j]] = [arr[j], arr[i]]
  }
  return arr
}

function dayIndexFromIso(dateKey: string): number {
  const [y, m, d] = dateKey.split('-').map(Number)
  return Math.floor(Date.UTC(y, (m || 1) - 1, d || 1) / 86400000)
}

export function selectDailySuggestions(
  entries: readonly SuggestionEntry[],
  level: GaugeLevel,
  userId: string,
  dateKey: string,
  maxItems = 3,
  driver: ReadinessDriver = 'none',
): SuggestionEntry[] {
  const levelPool = entries.filter((e) => e.active && e.level === level)
  if (levelPool.length === 0) return []

  const pickFromPool = (pool: readonly SuggestionEntry[], salt: string, count: number): SuggestionEntry[] => {
    if (pool.length === 0 || count <= 0) return []
    if (pool.length <= count) {
      return seededShuffle(pool, hashSeed(`${userId}:${level}:${salt}:${dateKey}`))
    }
    const slotsPerCycle = Math.ceil(pool.length / count)
    const dayIdx = dayIndexFromIso(dateKey)
    const cycleNumber = Math.floor(dayIdx / slotsPerCycle)
    const slotInCycle = ((dayIdx % slotsPerCycle) + slotsPerCycle) % slotsPerCycle
    const ordered = seededShuffle(pool, hashSeed(`${userId}:${level}:${salt}:cycle:${cycleNumber}`))
    const start = slotInCycle * count
    return ordered.slice(start, start + count)
  }

  if (driver === 'none') {
    return pickFromPool(levelPool, 'all', maxItems)
  }

  // Primary pool: entries matching driver (excluding training-load backfill when driver === 'body' so pure body lines lead first)
  const primaryPool =
    driver === 'body'
      ? levelPool.filter((e) => e.driver === 'body' && e.sourceTag !== 'load')
      : levelPool.filter((e) => e.driver === driver)
  const picked = pickFromPool(primaryPool, `driver:${driver}`, maxItems)
  if (picked.length >= maxItems) return picked

  // Backfill: prefer sourceTag === 'load' lines first, then sleep/energy lines in the same level
  const pickedIds = new Set(picked.map((e) => e.id))
  const loadBackfill = levelPool.filter((e) => !pickedIds.has(e.id) && e.sourceTag === 'load')
  const fromLoad = pickFromPool(loadBackfill, `backfill-load:${driver}`, maxItems - picked.length)
  for (const e of fromLoad) pickedIds.add(e.id)
  if (picked.length + fromLoad.length >= maxItems) return [...picked, ...fromLoad]

  const sleepEnergyBackfill = levelPool.filter(
    (e) => !pickedIds.has(e.id) && (e.driver === 'sleep' || e.driver === 'energy'),
  )
  const fromSleepEnergy = pickFromPool(
    sleepEnergyBackfill,
    `backfill-se:${driver}`,
    maxItems - picked.length - fromLoad.length,
  )
  return [...picked, ...fromLoad, ...fromSleepEnergy]
}

export function selectGaugeSuggestions(
  entries: readonly SuggestionEntry[],
  level: GaugeLevel,
  userId: string,
  dateKey: string,
  todayRow: Pick<UnifiedCheckinRecord, 'checkin_date' | 'overall_level' | 'driver'> | null,
  maxItems = 3,
  driver: ReadinessDriver = 'none',
): SuggestionEntry[] {
  if (maxItems <= 0) return []
  const copy = appCopyData.tipText as Record<string, string>
  const wording = (e: SuggestionEntry): string => (copy[e.id] ?? e.sportText ?? e.text).trim().toLowerCase()
  const resultTips =
    todayRow && todayRow.checkin_date === dateKey
      ? selectDailySuggestions(entries, todayRow.overall_level, userId, dateKey, 3, todayRow.driver)
      : []
  const excludedIds = new Set(resultTips.map((e) => e.id))
  const seenWording = new Set(resultTips.map(wording))
  const seenIds = new Set<string>()
  const available: SuggestionEntry[] = []
  for (const e of entries) {
    if (!e.active || e.level !== level || excludedIds.has(e.id) || seenIds.has(e.id)) continue
    const text = wording(e)
    if (seenWording.has(text)) continue
    seenIds.add(e.id)
    seenWording.add(text)
    available.push(e)
  }
  if (available.length === 0) return []

  const shuffle = (pool: readonly SuggestionEntry[], salt: string) =>
    seededShuffle(pool, hashSeed(['gauge', userId, level, driver, salt].join(':')))
  const roundRobin = (queues: SuggestionEntry[][]): SuggestionEntry[] => {
    const out: SuggestionEntry[] = []
    for (let i = 0; queues.some((q) => i < q.length); i++) {
      for (const q of queues) if (i < q.length) out.push(q[i])
    }
    return out
  }
  const isPrimary = (e: SuggestionEntry) =>
    driver !== 'none' && e.driver === driver && !(driver === 'body' && e.sourceTag === 'load')
  const primary = shuffle(available.filter(isPrimary), 'driver')
  const rest = available.filter((e) => !isPrimary(e))

  let deck: SuggestionEntry[]
  if (driver === 'none') {
    const drivers: ReadinessDriver[] = ['sleep', 'body', 'energy', 'focus', 'none']
    deck = roundRobin(drivers.map((d) => shuffle(available.filter((e) => e.driver === d), d)))
  } else {
    const load = shuffle(rest.filter((e) => e.sourceTag === 'load'), 'load')
    const sleep = shuffle(rest.filter((e) => e.sourceTag !== 'load' && e.driver === 'sleep'), 'sleep')
    const energy = shuffle(rest.filter((e) => e.sourceTag !== 'load' && e.driver === 'energy'), 'energy')
    const other = shuffle(
      rest.filter((e) => e.sourceTag !== 'load' && e.driver !== 'sleep' && e.driver !== 'energy'),
      'other',
    )
    const backfill = roundRobin([roundRobin([sleep, energy]), load, other])
    // Spread driver tips through the cycle so each day can lead with a relevant tip.
    const slots: (SuggestionEntry | undefined)[] = new Array(available.length)
    primary.forEach((e, i) => {
      slots[Math.floor((i * available.length) / primary.length)] = e
    })
    let b = 0
    deck = Array.from(slots, (e) => e ?? backfill[b++])
  }

  const count = Math.min(maxItems, deck.length)
  const day = dayIndexFromIso(dateKey)
  const start = (((day * maxItems) % deck.length) + deck.length) % deck.length
  const picked = Array.from({ length: count }, (_, i) => deck[(start + i) % deck.length])
  return [...picked.filter(isPrimary), ...picked.filter((e) => !isPrimary(e))]
}

export function suggestionDisplayText(entry: SuggestionEntry): string {
  const tips = appCopyData.tipText as Record<string, string>
  const text = tips[entry.id]
  if (text === undefined) throw new Error('Missing readiness tip copy in app configuration')
  return text
}

/** Short citation shown after each readiness tip, as in the approved v4b mockup ("Depner et al. 2019"). Never shows ids or URLs. */
export function suggestionCitation(entry: SuggestionEntry): string | null {
  const source = entry.citation?.source
  if (!source) return null
  const m = source.match(/^(.*?)\.\s+(\d{4})\./)
  if (!m) return null
  const parts = m[1].split(',').map((s) => s.trim()).filter(Boolean)
  const etAl = parts[parts.length - 1] === 'et al'
  const names = parts.filter((p) => p !== 'et al')
  const surname = (author: string) => {
    const toks = author.split(/\s+/)
    while (toks.length > 1 && (/^[A-Z]{1,3}$/.test(toks[toks.length - 1]) || toks[toks.length - 1] === 'Jr' || toks[toks.length - 1] === 'Sr')) toks.pop()
    return toks.join(' ')
  }
  if (names.length === 0) return null
  if (etAl || names.length >= 3) return surname(names[0]) + ' et al. ' + m[2]
  if (names.length === 2) return surname(names[0]) + ' and ' + surname(names[1]) + ' ' + m[2]
  return surname(names[0]) + ' ' + m[2]
}

export function validateSuggestionFile(data: unknown): data is SuggestionFile {
  if (!data || typeof data !== 'object') return false
  const f = data as Record<string, unknown>
  if (f.version !== 1 || !Array.isArray(f.entries)) return false
  if (f.app !== 'base' && f.app !== 'bjj' && f.app !== 'bb' && f.app !== 'yoga') return false
  return f.entries.every((e) => {
    if (!e || typeof e !== 'object') return false
    const row = e as Record<string, unknown>
    return (
      typeof row.id === 'string' &&
      row.id.length > 0 &&
      (row.level === 1 || row.level === 2 || row.level === 3 || row.level === 4) &&
      typeof row.driver === 'string' &&
      VALID_DRIVERS.has(row.driver as ReadinessDriver) &&
      (row.sourceTag === undefined || typeof row.sourceTag === 'string') &&
      (row.topic === undefined || (typeof row.topic === 'string' && ['sleep', 'food', 'water', 'training', 'focus', 'body'].includes(row.topic))) &&
      typeof row.text === 'string' &&
      row.text.length > 0 &&
      (row.sportText === null || typeof row.sportText === 'string') &&
      (row.citation === null || typeof row.citation === 'object') &&
      typeof row.active === 'boolean'
    )
  })
}

export const GAUGE_SUGGESTIONS: SuggestionFile = suggestionsData as SuggestionFile

// ---- Storage Adapter (API-CONTRACT-v2.md + localStorage fallback) ----------
function storageKey(app: ReadinessAppId, userId: string): string {
  return `romrx_readiness_v2:${app}:${userId}`
}

function isValidUnifiedRow(r: unknown): r is UnifiedCheckinRecord {
  if (!r || typeof r !== 'object') return false
  const row = r as Record<string, unknown>
  const isScore = (v: unknown) => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 4
  return (
    typeof row.checkin_date === 'string' &&
    isScore(row.body_score) &&
    isScore(row.energy_score) &&
    isScore(row.sleep_score) &&
    isScore(row.focus_score) &&
    isScore(row.overall_level) &&
    typeof row.driver === 'string' &&
    VALID_DRIVERS.has(row.driver as ReadinessDriver) &&
    typeof row.result_id === 'string' &&
    row.result_id === `l${row.overall_level}-${row.driver}`
  )
}

function readLocalMap(app: ReadinessAppId, userId: string): Record<string, UnifiedCheckinRecord> {
  if (!userId || typeof window === 'undefined') return {}
  try {
    const raw = window.localStorage.getItem(storageKey(app, userId))
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return {}
    const clean: Record<string, UnifiedCheckinRecord> = {}
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (isValidUnifiedRow(v)) clean[k] = v
    }
    return clean
  } catch {
    return {}
  }
}

function writeLocalMap(app: ReadinessAppId, userId: string, map: Record<string, UnifiedCheckinRecord>): void {
  if (!userId || typeof window === 'undefined') return
  try {
    window.localStorage.setItem(storageKey(app, userId), JSON.stringify(map))
  } catch {
    // storage blocked
  }
}

function daysBetween(dateA: string, dateB: string): number {
  return dayIndexFromIso(dateB) - dayIndexFromIso(dateA)
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

export function computeAveragesFromHistory(
  rows: readonly UnifiedCheckinRecord[],
  today: string = localDateKey(),
): ReadinessAveragesSummary {
  const valid = rows.filter((r) => isValidUnifiedRow(r) && r.checkin_date <= today)
  const w7 = valid.filter((r) => daysBetween(r.checkin_date, today) >= 0 && daysBetween(r.checkin_date, today) < 7)
  const w30 = valid.filter((r) => daysBetween(r.checkin_date, today) >= 0 && daysBetween(r.checkin_date, today) < 30)
  const avgNum = (list: readonly UnifiedCheckinRecord[], pick: (r: UnifiedCheckinRecord) => number) =>
    list.length === 0 ? null : round2(list.reduce((s, r) => s + pick(r), 0) / list.length)
  const sortedDates = valid.map((r) => r.checkin_date).sort()
  return {
    avg_7d: avgNum(w7, (r) => r.score),
    avg_30d: avgNum(w30, (r) => r.score),
    avg_all: avgNum(valid, (r) => r.score),
    count_7d: w7.length,
    count_30d: w30.length,
    count_all: valid.length,
    last_checkin_date: sortedDates.length > 0 ? sortedDates[sortedDates.length - 1] : null,
    avg_body_7d: avgNum(w7, (r) => r.body_score),
    avg_body_30d: avgNum(w30, (r) => r.body_score),
    avg_body_all: avgNum(valid, (r) => r.body_score),
    avg_energy_7d: avgNum(w7, (r) => r.energy_score),
    avg_energy_30d: avgNum(w30, (r) => r.energy_score),
    avg_energy_all: avgNum(valid, (r) => r.energy_score),
    avg_sleep_7d: avgNum(w7, (r) => r.sleep_score),
    avg_sleep_30d: avgNum(w30, (r) => r.sleep_score),
    avg_sleep_all: avgNum(valid, (r) => r.sleep_score),
    avg_focus_7d: avgNum(w7, (r) => r.focus_score),
    avg_focus_30d: avgNum(w30, (r) => r.focus_score),
    avg_focus_all: avgNum(valid, (r) => r.focus_score),
  }
}

export function buildUnifiedRecord(
  app: ReadinessAppId,
  answers: UnifiedAnswers,
  extras?: Record<string, unknown>,
  today: string = localDateKey(),
): UnifiedCheckinRecord {
  const overall_level = levelFromAnswers(answers)
  const driver = findPrimaryDriver(answers)
  const result_id = buildResultId(overall_level, driver)
  // Fail loud if combo is missing from RESULT-MATRIX.csv
  lookupMatrixResult(overall_level, driver)
  return {
    app,
    checkin_date: today,
    body_score: answers.body,
    energy_score: answers.energy,
    sleep_score: answers.sleep,
    focus_score: answers.focus,
    overall_level,
    driver,
    result_id,
    score: computeGaugeScore0to100(answers),
    ...(extras && Object.keys(extras).length > 0 ? { extras } : {}),
    saved_at: new Date().toISOString(),
  }
}

export function createLocalReadinessAdapter(app: ReadinessAppId): UnifiedReadinessStorageAdapter {
  return {
    async getToday(userId, today = localDateKey()) {
      return readLocalMap(app, userId)[today] ?? null
    },
    async saveToday(userId, answers, extras, today = localDateKey()) {
      const rec = buildUnifiedRecord(app, answers, extras, today)
      const map = readLocalMap(app, userId)
      map[today] = rec
      writeLocalMap(app, userId, map)
      return rec
    },
    async getAverages(userId, today = localDateKey()) {
      return computeAveragesFromHistory(Object.values(readLocalMap(app, userId)), today)
    },
    async getHistory(userId, days = 30, today = localDateKey()) {
      return Object.values(readLocalMap(app, userId))
        .filter((r) => daysBetween(r.checkin_date, today) >= 0 && daysBetween(r.checkin_date, today) < days)
        .sort((a, b) => a.checkin_date.localeCompare(b.checkin_date))
    },
  }
}

function parseServerSummary(s: Record<string, unknown>): ReadinessAveragesSummary {
  const num = (v: unknown) => (v == null ? null : Number(v))
  return {
    avg_7d: num(s.avg_7d),
    avg_30d: num(s.avg_30d),
    avg_all: num(s.avg_all),
    count_7d: Number(s.count_7d ?? 0),
    count_30d: Number(s.count_30d ?? 0),
    count_all: Number(s.count_all ?? 0),
    last_checkin_date: s.last_checkin_date ? String(s.last_checkin_date) : null,
    avg_body_7d: num(s.avg_body_7d),
    avg_body_30d: num(s.avg_body_30d),
    avg_body_all: num(s.avg_body_all),
    avg_energy_7d: num(s.avg_energy_7d),
    avg_energy_30d: num(s.avg_energy_30d),
    avg_energy_all: num(s.avg_energy_all),
    avg_sleep_7d: num(s.avg_sleep_7d),
    avg_sleep_30d: num(s.avg_sleep_30d),
    avg_sleep_all: num(s.avg_sleep_all),
    avg_focus_7d: num(s.avg_focus_7d),
    avg_focus_30d: num(s.avg_focus_30d),
    avg_focus_all: num(s.avg_focus_all),
  }
}

export function createReadinessStorageAdapter(
  app: ReadinessAppId,
  client?: Pick<SupabaseClient, 'rpc' | 'from' | 'auth'> | null,
): UnifiedReadinessStorageAdapter {
  const local = createLocalReadinessAdapter(app)
  if (!client) return local
  return {
    async getToday(userId, today = localDateKey()) {
      try {
        const { data, error } = await client
          .from(READINESS_RPC_CONTRACT.table)
          .select('*')
          .eq('app', app)
          .eq('checkin_date', today)
          .maybeSingle()
        if (!error && data && isValidUnifiedRow(data)) {
          return data
        }
      } catch {
        // fallback to localStorage
      }
      return local.getToday(userId, today)
    },
    async saveToday(userId, answers, extras, today = localDateKey()) {
      const rec = await local.saveToday(userId, answers, extras, today)
      try {
        const { data, error } = await client.rpc(
          READINESS_RPC_CONTRACT.upsertRpc,
          READINESS_RPC_CONTRACT.buildUpsertParams(rec),
        )
        if (error) {
          if ((error as { code?: string }).code === '22023') {
            console.error('[readiness] server rejected derived result (22023)', error)
          }
          return rec
        }
        if (data && typeof (data as Record<string, unknown>).score === 'number') {
          return { ...rec, score: Number((data as Record<string, unknown>).score) }
        }
      } catch {
        // Staged RPC not yet applied in prod; keep localStorage copy
      }
      return rec
    },
    async getAverages(userId, today = localDateKey()) {
      try {
        const { data, error } = await client.rpc(READINESS_RPC_CONTRACT.averagesRpc, {
          p_app: app,
          p_today: today,
        })
        if (!error && Array.isArray(data) && data[0]) {
          return parseServerSummary(data[0] as Record<string, unknown>)
        }
      } catch {
        // fallback to localStorage
      }
      return local.getAverages(userId, today)
    },
    async getHistory(userId, days = 30, today = localDateKey()) {
      try {
        const { data, error } = await client.rpc(READINESS_RPC_CONTRACT.historyRpc, {
          p_app: app,
          p_days: days,
          p_today: today,
        })
        if (!error && Array.isArray(data)) {
          return data.filter(isValidUnifiedRow)
        }
      } catch {
        // fallback to localStorage
      }
      return local.getHistory(userId, days, today)
    },
  }
}


// ---- Sport Prep Plan Builders (single warm-up by body, real totals, trim caps) ----
export interface PrepBlock {
  id: string
  title: string
  minutes: number
  kind: 'focus' | 'warmup' | 'build' | 'joint' | 'ramp' | 'intensity'
  detail: string
}

export interface PrepPlan {
  blocks: PrepBlock[]
  totalMinutes: number
  capMinutes: number
  trimmed: boolean
}

/**
 * +BJJ Prep Engine (Dante review 2026-12-31):
 * - Order: Lock In -> Warm-Up (exactly one, picked by body) -> Easy Build -> Sharpen Up / A-Game Run-Through
 * - Cap: 10 min. Trim order: Long Warm-Up 7->6, then Lock In 2->1, then last block 2->1. Warm-up never < 3 min.
 */
export function buildBjjPrepPlan(
  answers: UnifiedAnswers,
  opts?: { compPrep?: boolean; includeOptionalSharpen?: boolean },
): PrepPlan {
  const blocks: PrepBlock[] = []
  const level = levelFromAnswers(answers)
  const driver = findPrimaryDriver(answers)

  if (answers.focus <= 2) {
    const mins = driver === 'focus' && answers.focus === 1 ? 2 : 1
    blocks.push({
      id: 'bjj-lock-in',
      title: 'Lock In',
      minutes: mins,
      kind: 'focus',
      detail: 'Slow breaths. In through the nose for 4, out for 6.',
    })
  }

  // Exactly one warm-up block, picked by body answer
  if (answers.body <= 2) {
    blocks.push({
      id: 'bjj-long-warmup',
      title: 'Long Warm-Up',
      minutes: 7,
      kind: 'warmup',
      detail: 'Top limiting Base joints at an easy pace.',
    })
  } else {
    blocks.push({
      id: 'bjj-base-primer',
      title: 'Base Primer',
      minutes: 3,
      kind: 'warmup',
      detail: 'Pre-Class Warm-Up drills on your top limiting Base joints.',
    })
  }

  if (answers.energy <= 2) {
    blocks.push({
      id: 'bjj-easy-build',
      title: 'Easy Build',
      minutes: 2,
      kind: 'build',
      detail: 'Light movement to get warm without spending your gas tank.',
    })
  } else if (level === 4 && driver === 'none' && answers.sleep >= 3 && (opts?.compPrep || opts?.includeOptionalSharpen)) {
    blocks.push(
      opts?.compPrep
        ? {
            id: 'bjj-agame',
            title: 'A-Game Run-Through',
            minutes: 2,
            kind: 'intensity',
            detail: 'Crisp reps of your main sequence before stepping on the mat.',
          }
        : {
            id: 'bjj-sharpen-up',
            title: 'Sharpen Up',
            minutes: 2,
            kind: 'intensity',
            detail: 'Optional crisp reps to bring your A-game to the mat.',
          },
    )
  }

  const capMinutes = 10
  let total = blocks.reduce((s, b) => s + b.minutes, 0)
  let trimmed = false

  // Trim order (Dante): Long Warm-Up 7 -> 6, then Lock In 2 -> 1, then last block 2 -> 1
  if (total > capMinutes) {
    const lw = blocks.find((b) => b.id === 'bjj-long-warmup')
    if (lw && lw.minutes > 6) {
      lw.minutes = 6
      trimmed = true
      total = blocks.reduce((s, b) => s + b.minutes, 0)
    }
  }
  if (total > capMinutes) {
    const li = blocks.find((b) => b.id === 'bjj-lock-in')
    if (li && li.minutes > 1) {
      li.minutes = 1
      trimmed = true
      total = blocks.reduce((s, b) => s + b.minutes, 0)
    }
  }
  if (total > capMinutes) {
    const last = blocks[blocks.length - 1]
    if (last && last.kind !== 'warmup' && last.minutes > 1) {
      last.minutes = 1
      trimmed = true
      total = blocks.reduce((s, b) => s + b.minutes, 0)
    }
  }

  return { blocks, totalMinutes: total, capMinutes, trimmed }
}

/**
 * +Bodybuilding Prep Engine (Cole review 2026-12-31):
 * - Block order: Lock In -> Easy Build -> Targeted Warm-Up (exactly one, picked by body) -> Joint Drill -> Ramp-Up
 * - Renamed "Wake Up" to "Easy Build" everywhere: "1 easy set of 10 with the empty bar."
 * - Cap: 12 min. Trim order: Targeted Warm-Up down (never < 3 min), then Joint Drill down/out, then Lock In 2 -> 1.
 */
export function buildBbPrepPlan(
  answers: UnifiedAnswers,
  opts?: { includeJointDrill?: boolean },
): PrepPlan {
  const blocks: PrepBlock[] = []
  const driver = findPrimaryDriver(answers)

  if (answers.focus <= 2) {
    const mins = driver === 'focus' && answers.focus === 1 ? 2 : 1
    blocks.push({
      id: 'bb-lock-in',
      title: 'Lock In',
      minutes: mins,
      kind: 'focus',
      detail: 'One cue for your first lift.',
    })
  }

  if (answers.energy <= 2) {
    blocks.push({
      id: 'bb-easy-build',
      title: 'Easy Build',
      minutes: 2,
      kind: 'build',
      detail: '1 easy set of 10 with the empty bar.',
    })
  }

  // Exactly one warm-up block, picked by body answer
  if (answers.body === 1) {
    blocks.push({
      id: 'bb-long-targeted-warmup',
      title: 'Long Warm-Up',
      minutes: 6,
      kind: 'warmup',
      detail: 'Easy full-range reps for what you\'re training today.',
    })
  } else if (answers.body === 2) {
    blocks.push({
      id: 'bb-targeted-warmup',
      title: 'Targeted Warm-Up',
      minutes: 3,
      kind: 'warmup',
      detail: 'Warm up what you\'re training today.',
    })
  }

  if (opts?.includeJointDrill) {
    blocks.push({
      id: 'bb-joint-drill',
      title: 'Joint Drill',
      minutes: 2,
      kind: 'joint',
      detail: 'Focused mobility prep for your limiting joint.',
    })
  }

  const extraLight = answers.sleep === 1
  blocks.push({
    id: 'bb-ramp-up',
    title: 'Ramp-Up',
    minutes: extraLight ? 4 : 3,
    kind: 'ramp',
    detail: extraLight
      ? 'Build up to working weight, plus one light set of 5 at about 60%.'
      : 'Build up to your working weight.',
  })

  const capMinutes = 12
  let total = blocks.reduce((s, b) => s + b.minutes, 0)
  let trimmed = false

  // Trim order (Cole): Targeted Warm-Up down (never below 3 min), then Joint Drill down/out, then Lock In 2 -> 1
  if (total > capMinutes) {
    const wu = blocks.find((b) => b.kind === 'warmup')
    if (wu && wu.minutes > 3) {
      const cut = Math.min(wu.minutes - 3, total - capMinutes)
      wu.minutes -= cut
      trimmed = true
      total = blocks.reduce((s, b) => s + b.minutes, 0)
    }
  }
  if (total > capMinutes) {
    const jdIdx = blocks.findIndex((b) => b.id === 'bb-joint-drill')
    if (jdIdx !== -1) {
      const jd = blocks[jdIdx]
      if (total - capMinutes >= jd.minutes) {
        blocks.splice(jdIdx, 1)
      } else {
        jd.minutes -= total - capMinutes
      }
      trimmed = true
      total = blocks.reduce((s, b) => s + b.minutes, 0)
    }
  }
  if (total > capMinutes) {
    const li = blocks.find((b) => b.id === 'bb-lock-in')
    if (li && li.minutes > 1) {
      li.minutes = 1
      trimmed = true
      total = blocks.reduce((s, b) => s + b.minutes, 0)
    }
  }

  return { blocks, totalMinutes: total, capMinutes, trimmed }
}

/**
 * +Bodybuilding Day Label rule (RESULT-MATRIX-v2):
 * - Rough (level 1) -> "Pump Day"
 * - Push Day shows ONLY when ALL 4 answers are 4 (4, 4, 4, 4).
 * - Every other l4 result (and Fair/Good) shows as "Standard Day".
 */
export function bbDayLabel(answers: UnifiedAnswers): 'Pump Day' | 'Standard Day' | 'Push Day' {
  const level = levelFromAnswers(answers)
  if (level === 1) return 'Pump Day'
  if (answers.body === 4 && answers.energy === 4 && answers.sleep === 4 && answers.focus === 4) {
    return 'Push Day'
  }
  return 'Standard Day'
}
