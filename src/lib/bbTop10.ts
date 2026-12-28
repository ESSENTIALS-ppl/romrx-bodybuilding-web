// Pure logic for ROMRx +Bodybuilding Wave 2 features:
// equipment profile filtering, per-exercise rest defaults + Web Audio chime,
// ROM-aware mid-workout swap ranking, inline previous-set mapping,
// double-progression auto-targets, MEV/MAV/MRV session feedback tuning,
// program generator session time caps, custom exercise normalization, and CSV export.

import type { Assessment } from '../hooks/useProfile'
import { computeExerciseReadiness, exerciseStatus, type ExerciseStatus } from './readiness'
import type { GenExercise, PlannedSession, VolumeLandmark } from './programGenerator'

// ---------------------------------------------------------------------------
//  Equipment Profile & Detection
// ---------------------------------------------------------------------------

export const EQUIPMENT_TYPES = ['barbell', 'dumbbell', 'cable', 'machine', 'bodyweight'] as const
export type EquipmentType = (typeof EQUIPMENT_TYPES)[number]

export const EQUIPMENT_LABELS: Record<EquipmentType, string> = {
  barbell: 'Barbell',
  dumbbell: 'Dumbbell',
  cable: 'Cable',
  machine: 'Machine',
  bodyweight: 'Bodyweight',
}

const EQUIPMENT_STORAGE_KEY = 'romrx.bb.equipmentProfile.v1'

export function inferEquipment(
  name: string,
  subcategory?: string | null,
  explicitEquipment?: string | null,
): EquipmentType {
  const raw = (explicitEquipment ?? '').trim().toLowerCase()
  if (raw === 'barbell' || raw === 'dumbbell' || raw === 'cable' || raw === 'machine' || raw === 'bodyweight') {
    return raw
  }
  const text = (name + ' ' + (subcategory ?? '')).toLowerCase()
  if (/\b(cable|rope|pulldown|pushdown|face pull|crossover|straight-arm|lat pull)\b/.test(text)) return 'cable'
  if (/\b(dumbbell|db|arnold|hammer curl|concentration curl|goblet|bulgarian)\b/.test(text)) return 'dumbbell'
  if (/\b(machine|smith|hack squat|leg press|leg extension|leg curl|pec deck|chest-supported|plate-loaded|seated row|calf raise machine|pendulum|belt squat|preacher machine|assisted)\b/.test(text)) return 'machine'
  if (/\b(bodyweight|push-up|pushup|pull-up|pullup|chin-up|chinup|dip|plank|crunch|hanging leg|ab wheel|inverted row|nordic|sissy squat)\b/.test(text)) return 'bodyweight'
  if (/\b(barbell|bb|ez-bar|ez bar|trap bar|deadlift|rdl|back squat|front squat|bench press|overhead press|ohp|pendlay|hip thrust|good morning|skullcrusher)\b/.test(text)) return 'barbell'
  // Sensible fallback for machines/isolations vs free weights
  if (/\b(press|curl|extension|fly|flye|raise|row|shrug|kickback)\b/.test(text) && /\b(seated|lying|standing|incline|decline)\b/.test(text)) {
    return 'machine'
  }
  return 'dumbbell'
}

export function matchesEquipmentFilter(
  exercise: { name: string; subcategory?: string | null; equipment?: string | null },
  activeEquipment: EquipmentType[],
): boolean {
  if (!activeEquipment || activeEquipment.length === 0 || activeEquipment.length === EQUIPMENT_TYPES.length) {
    return true
  }
  const eq = inferEquipment(exercise.name, exercise.subcategory, exercise.equipment)
  return activeEquipment.includes(eq)
}

export function loadEquipmentProfile(storage?: Pick<Storage, 'getItem'>): EquipmentType[] {
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined)
    const raw = store?.getItem(EQUIPMENT_STORAGE_KEY)
    if (!raw) return [...EQUIPMENT_TYPES]
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return [...EQUIPMENT_TYPES]
    const valid = parsed.filter((x): x is EquipmentType =>
      typeof x === 'string' && (EQUIPMENT_TYPES as readonly string[]).includes(x),
    )
    return valid.length > 0 ? valid : [...EQUIPMENT_TYPES]
  } catch {
    return [...EQUIPMENT_TYPES]
  }
}

export function saveEquipmentProfile(
  profile: EquipmentType[],
  storage?: Pick<Storage, 'setItem'>,
): void {
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined)
    store?.setItem(EQUIPMENT_STORAGE_KEY, JSON.stringify(profile))
  } catch {
    // storage is optional
  }
}

// ---------------------------------------------------------------------------
//  Per-Exercise Rest Defaults + Optional Web Audio Chime
// ---------------------------------------------------------------------------

const REST_OVERRIDES_KEY = 'romrx.bb.restOverrides.v1'
const CHIME_MUTED_KEY = 'romrx.bb.restChimeMuted.v1'

export function defaultRestSeconds(
  exerciseName: string,
  subcategory?: string | null,
  stretchEmphasis?: string | null,
): number {
  const text = (exerciseName + ' ' + (subcategory ?? '')).toLowerCase()
  if (/\b(squat|deadlift|rdl|romanian|leg press|hack squat|pendulum|bench press|overhead press|ohp|barbell row|pendlay|hip thrust|pull-up|pullup|chin-up|chinup|dip)\b/.test(text)) {
    return 180
  }
  if (/\b(curl|extension|raise|fly|flye|pushdown|kickback|calf|calves|crunch|plank|ab |abs|shrug|wrist|forearm|rear delt|face pull)\b/.test(text)) {
    return 90
  }
  if (stretchEmphasis === 'high') return 150
  return 120
}

export function loadExerciseRestOverrides(storage?: Pick<Storage, 'getItem'>): Record<string, number> {
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined)
    const raw = store?.getItem(REST_OVERRIDES_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return {}
    return parsed as Record<string, number>
  } catch {
    return {}
  }
}

export function saveExerciseRestOverride(
  exerciseKey: string,
  seconds: number,
  storage?: Pick<Storage, 'getItem' | 'setItem'>,
): Record<string, number> {
  const current = loadExerciseRestOverrides(storage)
  const next = { ...current, [exerciseKey]: seconds }
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined)
    store?.setItem(REST_OVERRIDES_KEY, JSON.stringify(next))
  } catch {
    // storage is optional
  }
  return next
}

export function loadChimeMuted(storage?: Pick<Storage, 'getItem'>): boolean {
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined)
    return store?.getItem(CHIME_MUTED_KEY) === '1'
  } catch {
    return false
  }
}

export function saveChimeMuted(muted: boolean, storage?: Pick<Storage, 'setItem'>): void {
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined)
    store?.setItem(CHIME_MUTED_KEY, muted ? '1' : '0')
  } catch {
    // storage is optional
  }
}

export function playRestChime(): void {
  if (typeof window === 'undefined') return
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!AudioCtx) return
  try {
    const ctx = new AudioCtx()
    const now = ctx.currentTime
    const freqs = [587.33, 880] // gentle D5 -> A5 fifth
    freqs.forEach((freq, i) => {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(freq, now + i * 0.14)
      gain.gain.setValueAtTime(0.0001, now + i * 0.14)
      gain.gain.exponentialRampToValueAtTime(0.08, now + i * 0.14 + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.14 + 0.35)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(now + i * 0.14)
      osc.stop(now + i * 0.14 + 0.38)
    })
    window.setTimeout(() => { void ctx.close().catch(() => undefined) }, 900)
  } catch {
    // Audio playback may be blocked until user interaction
  }
}

// ---------------------------------------------------------------------------
//  Custom User-Created Exercises (Default Ready Isolation)
// ---------------------------------------------------------------------------

export interface CustomExerciseRow {
  id: string
  user_id?: string
  name: string
  muscle_group: string
  equipment: string
  notes?: string | null
  created_at?: string
  updated_at?: string
}

export function customExerciseKey(customId: string): string {
  return customId.startsWith('custom:') ? customId : 'custom:' + customId
}

export function isCustomExerciseId(id: string): boolean {
  return id.startsWith('custom:')
}

const MUSCLE_TO_CATEGORY: Record<string, string> = {
  Chest: 'Push',
  'Front Delts': 'Push',
  'Side Delts': 'Push',
  Triceps: 'Push',
  Back: 'Pull',
  'Rear Delts': 'Pull',
  Traps: 'Pull',
  Biceps: 'Pull',
  Forearms: 'Pull',
  Quads: 'Lower',
  Hamstrings: 'Lower',
  Glutes: 'Lower',
  Calves: 'Lower',
  Abs: 'Core',
}

export function customExerciseToGenExercise(row: CustomExerciseRow): GenExercise & { equipment: string; isCustom: true } {
  const key = customExerciseKey(row.id)
  return {
    id: key,
    code: 'CUSTOM',
    name: row.name,
    category: MUSCLE_TO_CATEGORY[row.muscle_group] ?? 'Push',
    subcategory: row.muscle_group,
    tier: 'beginner',
    hip_er_min: null,
    hip_ir_min: null,
    hip_abd_min: null,
    hip_flex_min: null,
    shoulder_er_min: null,
    shoulder_flex_min: null,
    ankle_df_min: null,
    lumbar_flex_min: null,
    lumbar_ext_min: null,
    cervical_rot_min: null,
    cervical_lat_min: null,
    cervical_flex_min: null,
    cervical_ext_min: null,
    primary_muscle: row.muscle_group,
    secondary_muscles: null,
    stretch_emphasis: 'low',
    limiting_joint: null,
    rom_note: row.notes ?? null,
    equipment: row.equipment,
    isCustom: true,
  }
}

// ---------------------------------------------------------------------------
//  ROM-Aware Mid-Workout Swap Ranking
// ---------------------------------------------------------------------------

export interface SwapCandidate {
  exercise: GenExercise & { equipment?: string | null; isCustom?: boolean }
  status: ExerciseStatus
  readinessPct: number | null
  equipment: EquipmentType
}

const STATUS_RANK: Record<ExerciseStatus, number> = {
  ready: 0,
  developing: 1,
  unrated: 2,
  at_risk: 3,
}

export function rankSwapAlternatives(
  target: { id: string; name: string; primary_muscle?: string | null; subcategory?: string | null },
  library: Array<GenExercise & { equipment?: string | null; isCustom?: boolean }>,
  assessment: Assessment | null,
  activeEquipment?: EquipmentType[],
): SwapCandidate[] {
  const targetMuscle = (target.primary_muscle ?? target.subcategory ?? '').trim().toLowerCase()

  const candidates = library
    .filter(ex => {
      if (ex.id === target.id) return false
      if (ex.name.trim().toLowerCase() === target.name.trim().toLowerCase()) return false
      const exMuscle = (ex.primary_muscle ?? ex.subcategory ?? '').trim().toLowerCase()
      if (targetMuscle && exMuscle !== targetMuscle) return false
      if (activeEquipment && activeEquipment.length > 0 && !matchesEquipmentFilter(ex, activeEquipment)) {
        return false
      }
      return true
    })
    .map(ex => {
      const status = exerciseStatus(ex, assessment) ?? 'unrated'
      const readinessPct = computeExerciseReadiness(ex, assessment)
      const equipment = inferEquipment(ex.name, ex.subcategory, ex.equipment)
      return { exercise: ex, status, readinessPct, equipment }
    })

  candidates.sort((a, b) => {
    const sr = STATUS_RANK[a.status] - STATUS_RANK[b.status]
    if (sr !== 0) return sr
    const ra = a.readinessPct ?? 100
    const rb = b.readinessPct ?? 100
    if (rb !== ra) return rb - ra
    return a.exercise.name.localeCompare(b.exercise.name)
  })

  return candidates
}

// ---------------------------------------------------------------------------
//  Inline Previous Session Column Helper
// ---------------------------------------------------------------------------

export interface ExerciseHistoryEntry {
  weight_kg: number
  reps: number
  estimated_1rm_kg: number
  performed_at: string
  rir?: number | null
  set_index?: number | null
}

export function previousSessionSets(history: ExerciseHistoryEntry[] | undefined): ExerciseHistoryEntry[] {
  if (!history || history.length === 0) return []
  const sorted = [...history].sort((a, b) => +new Date(b.performed_at) - +new Date(a.performed_at))
  const latestDay = sorted[0].performed_at.slice(0, 10)
  const daySets = sorted.filter(h => h.performed_at.slice(0, 10) === latestDay)
  // Order chronologically within the most recent session (set 1, set 2, ...)
  return daySets.sort((a, b) => {
    if (a.set_index != null && b.set_index != null) return a.set_index - b.set_index
    return +new Date(a.performed_at) - +new Date(b.performed_at)
  })
}

export function previousSetForIndex(
  history: ExerciseHistoryEntry[] | undefined,
  zeroBasedIndex: number,
): ExerciseHistoryEntry | null {
  const sets = previousSessionSets(history)
  if (sets.length === 0) return null
  return sets[zeroBasedIndex] ?? sets[sets.length - 1] ?? null
}

// ---------------------------------------------------------------------------
//  Double-Progression Hypertrophy Auto-Progression Engine
// ---------------------------------------------------------------------------

export interface ProgressionSuggestion {
  action: 'add_load' | 'add_rep' | 'hold'
  suggestedWeight: number
  suggestedReps: number
  unit: 'kg' | 'lb'
  headline: string
  detail: string
}

export function computeProgressionTarget(
  history: ExerciseHistoryEntry[] | undefined,
  targetRir: number | null,
  unit: 'kg' | 'lb',
  exerciseName = '',
): ProgressionSuggestion | null {
  const prevSets = previousSessionSets(history)
  if (prevSets.length === 0) return null

  const bestSet = prevSets.reduce((best, cur) =>
    (cur.weight_kg > best.weight_kg || (cur.weight_kg === best.weight_kg && cur.reps > best.reps)) ? cur : best,
    prevSets[0],
  )
  const baseWeight = unit === 'lb'
    ? Math.round((bestSet.weight_kg / 0.453592) * 2) / 2
    : Math.round(bestSet.weight_kg * 2) / 2

  const isCompound = defaultRestSeconds(exerciseName) >= 150
  const repCeiling = isCompound ? 10 : 12
  const repFloor = isCompound ? 6 : 8
  const loadStep = unit === 'lb' ? (isCompound ? 5 : 2.5) : (isCompound ? 2.5 : 1.25)

  const avgRir = prevSets.some(s => s.rir != null)
    ? prevSets.filter(s => s.rir != null).reduce((sum, s) => sum + (s.rir ?? 0), 0) /
      prevSets.filter(s => s.rir != null).length
    : null

  const beatRir = avgRir != null && targetRir != null && avgRir >= targetRir + 1

  if (bestSet.reps >= repCeiling || (bestSet.reps >= repFloor && beatRir)) {
    const nextWeight = Math.round((baseWeight + loadStep) * 2) / 2
    const nextReps = bestSet.reps >= repCeiling ? repFloor : bestSet.reps
    return {
      action: 'add_load',
      suggestedWeight: nextWeight,
      suggestedReps: nextReps,
      unit,
      headline: `Next target: ${nextWeight} ${unit} x ${nextReps} (+${loadStep} ${unit})`,
      detail: beatRir
        ? `Last session had extra reps in reserve. Bump load by ${loadStep} ${unit}.`
        : `Hit ${bestSet.reps} reps last time. Move up ${loadStep} ${unit} and rebuild reps.`,
    }
  }

  const nextReps = bestSet.reps + 1
  return {
    action: 'add_rep',
    suggestedWeight: baseWeight,
    suggestedReps: nextReps,
    unit,
    headline: `Next target: ${baseWeight} ${unit} x ${nextReps} (+1 rep)`,
    detail: `Match ${baseWeight} ${unit} and add 1 clean rep toward ${repCeiling}.`,
  }
}

// ---------------------------------------------------------------------------
//  MEV / MAV / MRV Dynamic Tuning from Post-Session Pump & Soreness Feedback
// ---------------------------------------------------------------------------

export interface SessionFeedbackRow {
  id?: string
  session_date: string
  muscle_group: string
  pump_score: 1 | 2 | 3 | 4 | 5
  soreness_score: 1 | 2 | 3 | 4 | 5
}

export interface TunedVolumeLandmark extends VolumeLandmark {
  delta: number
  reason: string | null
  feedbackCount: number
}

export function tuneVolumeLandmarks(
  landmarks: VolumeLandmark[],
  feedback: SessionFeedbackRow[],
): TunedVolumeLandmark[] {
  const byMuscle = new Map<string, SessionFeedbackRow[]>()
  for (const row of feedback) {
    const key = row.muscle_group.trim().toLowerCase()
    const list = byMuscle.get(key) ?? []
    list.push(row)
    byMuscle.set(key, list)
  }

  return landmarks.map(lm => {
    const rows = byMuscle.get(lm.muscle.trim().toLowerCase()) ?? []
    if (rows.length === 0) {
      return { ...lm, delta: 0, reason: null, feedbackCount: 0 }
    }
    const avgPump = rows.reduce((s, r) => s + r.pump_score, 0) / rows.length
    const avgSoreness = rows.reduce((s, r) => s + r.soreness_score, 0) / rows.length

    let delta = 0
    let reason: string | null = null

    if (avgSoreness >= 4) {
      delta = -2
      reason = 'High soreness: -2 weekly sets'
    } else if (avgPump <= 2 && avgSoreness <= 2) {
      delta = 2
      reason = 'Low pump and well recovered: +2 weekly sets'
    } else if (avgPump >= 4 && avgSoreness <= 3) {
      delta = 1
      reason = 'Strong pump and good recovery: +1 weekly set'
    }

    const nextMavLow = Math.max(lm.mv, Math.min(lm.mrv - 1, lm.mav_low + delta))
    const nextMavHigh = Math.max(nextMavLow + 1, Math.min(lm.mrv, lm.mav_high + delta))
    const nextMev = Math.max(lm.mv, Math.min(nextMavLow, lm.mev + (delta < 0 ? -1 : 0)))

    return {
      ...lm,
      mev: nextMev,
      mav_low: nextMavLow,
      mav_high: nextMavHigh,
      delta,
      reason,
      feedbackCount: rows.length,
    }
  })
}

// ---------------------------------------------------------------------------
//  Program Generator Session Time Cap
// ---------------------------------------------------------------------------

export const TIME_CAP_OPTIONS = [30, 45, 60, 75] as const
export type SessionTimeCap = (typeof TIME_CAP_OPTIONS)[number] | null

export function estimateSessionMinutes(session: PlannedSession): number {
  const totalSets = session.exercises.reduce((sum, e) => sum + e.sets, 0)
  // ~2.5 min per working set (work + rest) + 3 min setup per exercise
  return Math.round(totalSets * 2.5 + session.exercises.length * 3)
}

export function applySessionTimeCap(
  sessions: PlannedSession[],
  timeCapMinutes: SessionTimeCap,
): PlannedSession[] {
  if (!timeCapMinutes) return sessions

  const limits: Record<number, { maxExercises: number; maxSets: number }> = {
    30: { maxExercises: 4, maxSets: 9 },
    45: { maxExercises: 5, maxSets: 14 },
    60: { maxExercises: 6, maxSets: 18 },
    75: { maxExercises: 7, maxSets: 22 },
  }
  const lim = limits[timeCapMinutes] ?? { maxExercises: 6, maxSets: 18 }

  return sessions.map(s => {
    const trimmed = s.exercises.slice(0, lim.maxExercises).map(e => ({ ...e }))
    let total = trimmed.reduce((n, e) => n + e.sets, 0)
    // Trim sets from the tail exercises first, keeping at least 2 sets per lift
    for (let pass = 0; pass < 4 && total > lim.maxSets; pass++) {
      for (let i = trimmed.length - 1; i >= 0 && total > lim.maxSets; i--) {
        if (trimmed[i].sets > 2) {
          trimmed[i].sets -= 1
          total -= 1
        }
      }
    }
    // If still above set cap, drop the last exercise (always keep at least 2)
    while (total > lim.maxSets && trimmed.length > 2) {
      const removed = trimmed.pop()
      if (removed) total -= removed.sets
    }
    return {
      ...s,
      exercises: trimmed,
      focus_muscles: [...new Set(trimmed.map(e => e.primary_muscle).filter(Boolean) as string[])],
    }
  })
}

// ---------------------------------------------------------------------------
//  1-Click CSV Training History Export
// ---------------------------------------------------------------------------

export interface TrainingHistoryCsvRow {
  date: string
  exercise: string
  set: number
  weight: number | string
  reps: number | string
  rir: number | string | null
  notes: string | null
  tags: string | null
}

export function escapeCsvCell(value: unknown): string {
  if (value == null) return ''
  let s = String(value)
  // Guard against spreadsheet formula injection on untrusted text cells
  if (/^[=+\-@]/.test(s) && Number.isNaN(Number(s))) {
    s = "'" + s
  }
  if (/[",\r\n]/.test(s)) {
    return '"' + s.replace(/"/g, '""') + '"'
  }
  return s
}

export function buildTrainingHistoryCsv(rows: TrainingHistoryCsvRow[]): string {
  const header = ['date', 'exercise', 'set', 'weight', 'reps', 'rir', 'notes', 'tags'].join(',')
  const lines = rows.map(r => [
    escapeCsvCell(r.date),
    escapeCsvCell(r.exercise),
    escapeCsvCell(r.set),
    escapeCsvCell(r.weight),
    escapeCsvCell(r.reps),
    escapeCsvCell(r.rir ?? ''),
    escapeCsvCell(r.notes ?? ''),
    escapeCsvCell(r.tags ?? ''),
  ].join(','))
  return [header, ...lines].join('\r\n')
}

export function downloadCsvFile(filename: string, csvText: string): void {
  const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function formatElapsedClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds))
  const hrs = Math.floor(s / 3600)
  const mins = Math.floor((s % 3600) / 60)
  const secs = s % 60
  const pad = (n: number) => n.toString().padStart(2, '0')
  return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`
}
