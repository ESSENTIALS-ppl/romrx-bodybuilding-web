// Shared daily readiness v2 module (identical across Base, +BJJ, +Bodybuilding, and +Yoga).
// Implements API-CONTRACT-v2.md and RESULT-MATRIX.csv (18 results, 256-combo exact coverage).

import type { SupabaseClient } from '@supabase/supabase-js'
import matrixData from '../data/readiness-matrix.json'
import suggestionsData from '../data/gauge-suggestions.json'

export type ReadinessAppId = 'base' | 'bjj' | 'bodybuilding' | 'yoga'
export type QuestionScore = 1 | 2 | 3 | 4
export type GaugeLevel = 1 | 2 | 3 | 4
export type ReadinessDriver = 'sleep' | 'energy' | 'body' | 'focus' | 'none'
export type QuestionKey = 'body' | 'energy' | 'sleep' | 'focus'

export interface UnifiedQuestionConfig {
  key: QuestionKey
  shortLabel: string
  prompt: string
  options: readonly [string, string, string, string]
}

// Byte-exact shared check-in questions (Jim approved 2026-12-31).
export const UNIFIED_QUESTIONS: readonly UnifiedQuestionConfig[] = [
  {
    key: 'body',
    shortLabel: 'Body',
    prompt: 'How do your muscles and body feel today?',
    options: ['Stiff', 'A bit stiff', 'A bit mobile', 'Mobile'],
  },
  {
    key: 'energy',
    shortLabel: 'Energy',
    prompt: 'How is your energy today?',
    options: ['Drained', 'Low', 'Good', 'Energized'],
  },
  {
    key: 'sleep',
    shortLabel: 'Sleep',
    prompt: 'How did you sleep?',
    options: ['Poorly', 'Fairly well', 'Well', 'Very well'],
  },
  {
    key: 'focus',
    shortLabel: 'Focus',
    prompt: 'How clear is your head today?',
    options: ['Foggy', 'Distracted', 'Focused', 'Sharp'],
  },
] as const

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

export interface SuggestionEntry {
  id: string
  level: GaugeLevel
  driver: ReadinessDriver
  sourceTag?: string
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

export function suggestionDisplayText(entry: SuggestionEntry): string {
  return entry.sportText ?? entry.text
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
      typeof row.text === 'string' &&
      row.text.length > 0 &&
      (row.sportText === null || typeof row.sportText === 'string') &&
      (row.citation === null || typeof row.citation === 'object') &&
      typeof row.active === 'boolean'
    )
  })
}

export const GAUGE_SUGGESTIONS: SuggestionFile = suggestionsData as SuggestionFile

export function loadDailyChecklistTicks(app: ReadinessAppId, userId: string, dateKey: string = localDateKey()): string[] {
  if (!userId || typeof window === 'undefined') return []
  try {
    const raw = window.localStorage.getItem(`romrx_readiness_ticks_v2:${app}:${userId}:${dateKey}`)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

export function toggleDailyChecklistTick(
  app: ReadinessAppId,
  userId: string,
  entryId: string,
  dateKey: string = localDateKey(),
): string[] {
  if (!userId || typeof window === 'undefined') return []
  const current = new Set(loadDailyChecklistTicks(app, userId, dateKey))
  if (current.has(entryId)) current.delete(entryId)
  else current.add(entryId)
  const next = [...current]
  try {
    window.localStorage.setItem(`romrx_readiness_ticks_v2:${app}:${userId}:${dateKey}`, JSON.stringify(next))
  } catch {
    // storage blocked
  }
  return next
}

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


// ---- Exact Range Arc (Option C) Body Icons + Unified Question SVGs (build-v3b.py) ----
function svgPt(cx: number, cy: number, r: number, deg: number): [number, number] {
  const rad = (deg * Math.PI) / 180
  return [cx + r * Math.cos(rad), cy + r * Math.sin(rad)]
}

function buildRangeArcSvg(index: 0 | 1 | 2 | 3): string {
  // Option C: fixed start at 135 deg, opens clockwise by 90, 180, 270, 324 deg (top level NOT a full circle)
  const cx = 16
  const cy = 16
  const r = 12.5
  const start = 135
  const spans = [90, 180, 270, 324] as const
  const span = spans[index]
  const end = start + span
  const [paX, paY] = svgPt(cx, cy, r, start)
  const [pbX, pbY] = svgPt(cx, cy, r, end)
  const [t2X, t2Y] = svgPt(cx, cy, r, start + 324)
  const [iaX, iaY] = svgPt(cx, cy, 3.5, start)
  const [ibX, ibY] = svgPt(cx, cy, 3.5, end)
  const large = span > 180 ? 1 : 0
  const wedge = `M16 16L${paX.toFixed(2)} ${paY.toFixed(2)}A${r} ${r} 0 ${large} 1 ${pbX.toFixed(2)} ${pbY.toFixed(2)}Z`
  const track = `<path d="M${paX.toFixed(2)} ${paY.toFixed(2)}A${r} ${r} 0 1 1 ${t2X.toFixed(2)} ${t2Y.toFixed(2)}" style="opacity:.22"/>`
  const fill = `<path d="${wedge}" style="fill:currentColor;fill-opacity:.18;stroke:none"/>`
  const activeArc = `<path d="M${paX.toFixed(2)} ${paY.toFixed(2)}A${r} ${r} 0 ${large} 1 ${pbX.toFixed(2)} ${pbY.toFixed(2)}"/>`
  const rays = `<path d="M${iaX.toFixed(2)} ${iaY.toFixed(2)}L${paX.toFixed(2)} ${paY.toFixed(2)}"/><path d="M${ibX.toFixed(2)} ${ibY.toFixed(2)}L${pbX.toFixed(2)} ${pbY.toFixed(2)}"/>`
  const hub = `<circle cx="16" cy="16" r="2.2" style="fill:currentColor"/>`
  return `<svg data-icon="body-C-${index}" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${track}${fill}${activeArc}${rays}${hub}</svg>`
}

function wrapUnifiedSvg(name: string, inner: string): string {
  return `<svg data-icon="${name}" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`
}

export const RANGE_ARC_BODY_SVGS: readonly [string, string, string, string] = [
  buildRangeArcSvg(0),
  buildRangeArcSvg(1),
  buildRangeArcSvg(2),
  buildRangeArcSvg(3),
]

export const UNIFIED_OPTION_SVGS: Record<QuestionKey, readonly [string, string, string, string]> = {
  body: RANGE_ARC_BODY_SVGS,
  energy: [3, 7, 12, 17].map((w, i) =>
    wrapUnifiedSvg(
      `energy-${i}`,
      `<rect x="3" y="8" width="23" height="16" rx="3"/><path d="M29 13.5V18.5"/><rect x="6" y="11.5" width="${w}" height="9" rx="1" style="fill:currentColor;stroke:none"/>`,
    ),
  ) as unknown as readonly [string, string, string, string],
  sleep: [
    wrapUnifiedSvg('sleep-0', '<path d="M9 9H23L9 23H23"/>'),
    wrapUnifiedSvg('sleep-1', '<path d="M2.5 10.5H13.5L2.5 21.5H13.5"/><path d="M18.5 10.5H29.5L18.5 21.5H29.5"/>'),
    wrapUnifiedSvg('sleep-2', '<path d="M10.5 2.5H21.5L10.5 13.5H21.5"/><path d="M3.5 18.5H14.5L3.5 29.5H14.5"/><path d="M17.5 18.5H28.5L17.5 29.5H28.5"/>'),
    wrapUnifiedSvg('sleep-3', '<path d="M3.5 3.5H13.5L3.5 13.5H13.5"/><path d="M18.5 3.5H28.5L18.5 13.5H28.5"/><path d="M3.5 18.5H13.5L3.5 28.5H13.5"/><path d="M18.5 18.5H28.5L18.5 28.5H28.5"/>'),
  ],
  focus: [
    wrapUnifiedSvg('focus-0', '<path d="M21.07 5.12A12 12 0 0 1 25.83 22.88"/><path d="M22.88 25.83A12 12 0 0 1 5.12 21.07"/><path d="M4.05 17.05A12 12 0 0 1 17.05 4.05"/><circle cx="10.5" cy="12" r="1.2"/><circle cx="21" cy="13.5" r="1.2"/><circle cx="14.5" cy="21.5" r="1.2"/>'),
    wrapUnifiedSvg('focus-1', '<circle cx="16" cy="16" r="12"/><circle cx="14.5" cy="17.5" r="5"/><circle cx="22" cy="10" r="1.2"/>'),
    wrapUnifiedSvg('focus-2', '<circle cx="16" cy="16" r="12"/><circle cx="16" cy="16" r="6"/><circle cx="16" cy="16" r="1.2"/>'),
    wrapUnifiedSvg('focus-3', '<circle cx="16" cy="16" r="10"/><circle cx="16" cy="16" r="4.5"/><path d="M16 2.5V6M16 26V29.5M2.5 16H6M26 16H29.5"/><circle cx="16" cy="16" r="1.2" style="fill:currentColor;stroke:none"/>'),
  ],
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
  if (answers.body <= 2) {
    blocks.push({
      id: 'bb-long-targeted-warmup',
      title: 'Long Targeted Warm-Up',
      minutes: 6,
      kind: 'warmup',
      detail: 'Easy, controlled range work for today\'s working joints.',
    })
  } else {
    blocks.push({
      id: 'bb-targeted-warmup',
      title: 'Targeted Warm-Up',
      minutes: 3,
      kind: 'warmup',
      detail: 'Brief prep for today\'s working joints.',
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
      ? 'Gradual ramp-up with 1 extra light set at about 60% for 5 reps.'
      : 'Gradual ramp-up to working weight.',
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
