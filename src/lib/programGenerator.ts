// ────────────────────────────────────────────────────────────────────────────
//  Program Generator engine (bodybuilding / hypertrophy)
//
//  Pure, side-effect-free logic. Given the user's ROM assessment, their
//  unlocked exercise library, the per-muscle volume landmarks, and a few
//  preferences (split, days, emphasis, mesocycle week), it builds a complete
//  multi-day training program:
//
//   • Per-muscle WEEKLY set targets are derived from MEV/MAV/MRV landmarks,
//     scaled by the current mesocycle week (accumulation → overreach → deload).
//   • Exercises are selected from the user's unlocked library, FILTERED BY
//     ROM READINESS - green movements first, and when a high-stretch lift is
//     "mobility first" (red) we auto-swap to a same-muscle, lower-stretch
//     movement the user can actually load through full range. This is the
//     ROMRx differentiator wired straight into program design.
//   • Volume is distributed across the week's sessions so each muscle lands
//     inside its productive (MAV) band.
//
//  The engine writes nothing - the caller persists the result to
//  workouts + workout_exercises.
// ────────────────────────────────────────────────────────────────────────────

import type { Assessment } from '../hooks/useProfile'
import {
  computeExerciseReadiness,
  exerciseStatus,
  type ExerciseStatus,
  isExerciseAtRisk,
  isExerciseReady,
} from './readiness'

export type SessionTimeCap = 30 | 45 | 60 | 75 | null
export type EquipmentType = 'barbell' | 'dumbbell' | 'cable' | 'machine' | 'bodyweight'

function inferEquipmentLocal(name: string, subcategory?: string | null, explicitEquipment?: string | null): EquipmentType {
  const raw = (explicitEquipment ?? '').trim().toLowerCase()
  if (raw === 'barbell' || raw === 'dumbbell' || raw === 'cable' || raw === 'machine' || raw === 'bodyweight') return raw
  const text = (name + ' ' + (subcategory ?? '')).toLowerCase()
  if (/\b(cable|rope|pulldown|pushdown|face pull|crossover|straight-arm|lat pull)\b/.test(text)) return 'cable'
  if (/\b(dumbbell|db|arnold|hammer curl|concentration curl|goblet|bulgarian)\b/.test(text)) return 'dumbbell'
  if (/\b(machine|smith|hack squat|leg press|leg extension|leg curl|pec deck|chest-supported|plate-loaded|seated row|calf raise machine|pendulum|belt squat|preacher machine|assisted)\b/.test(text)) return 'machine'
  if (/\b(bodyweight|push-up|pushup|pull-up|pullup|chin-up|chinup|dip|plank|crunch|hanging leg|ab wheel|inverted row|nordic|sissy squat)\b/.test(text)) return 'bodyweight'
  if (/\b(barbell|bb|ez-bar|ez bar|trap bar|deadlift|rdl|back squat|front squat|bench press|overhead press|ohp|pendlay|hip thrust|good morning|skullcrusher)\b/.test(text)) return 'barbell'
  if (/\b(press|curl|extension|fly|flye|raise|row|shrug|kickback)\b/.test(text) && /\b(seated|lying|standing|incline|decline)\b/.test(text)) return 'machine'
  return 'dumbbell'
}

function matchesEquipmentFilterLocal(
  ex: { name: string; subcategory?: string | null; equipment?: string | null },
  active: EquipmentType[],
): boolean {
  if (!active || active.length === 0 || active.length >= 5) return true
  return active.includes(inferEquipmentLocal(ex.name, ex.subcategory, ex.equipment))
}

function applySessionTimeCapLocal(sessions: PlannedSession[], timeCapMinutes: SessionTimeCap): PlannedSession[] {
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
    for (let pass = 0; pass < 4 && total > lim.maxSets; pass++) {
      for (let i = trimmed.length - 1; i >= 0 && total > lim.maxSets; i--) {
        if (trimmed[i].sets > 2) { trimmed[i].sets -= 1; total -= 1 }
      }
    }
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


// ── Shared types (kept structurally compatible with MyGame.UnlockedTechnique) ─

export interface GenExercise {
  id: string
  code: string
  name: string
  category: string | null
  subcategory: string | null
  tier: string | null
  hip_er_min: number | null
  hip_ir_min: number | null
  hip_abd_min: number | null
  hip_flex_min: number | null
  shoulder_er_min: number | null
  shoulder_flex_min: number | null
  ankle_df_min: number | null
  lumbar_flex_min: number | null
  lumbar_ext_min: number | null
  cervical_rot_min?: number | null
  cervical_lat_min: number | null
  cervical_flex_min: number | null
  cervical_ext_min: number | null
  primary_muscle: string | null
  secondary_muscles: string[] | null
  stretch_emphasis: string | null
  limiting_joint: string | null
  rom_note: string | null
}

export interface VolumeLandmark {
  muscle: string
  mv: number
  mev: number
  mav_low: number
  mav_high: number
  mrv: number
}

export type SplitType = 'full_body' | 'upper_lower' | 'ppl'

export interface GeneratorPrefs {
  split: SplitType
  days: number               // sessions per week
  emphasis: string[]         // muscles to bias toward MAV-high (optional)
  mesoWeek: number           // current mesocycle week (1-based); 1 if none
  mesoWeeks: number          // total weeks in the block; 0 if none
  experience: 'beginner' | 'intermediate' | 'advanced'
  timeCapMinutes?: SessionTimeCap
  equipmentFilter?: EquipmentType[]
}

// One planned exercise inside a session.
export interface PlannedExercise {
  technique_id: string
  exercise_name: string
  primary_muscle: string | null
  sets: number
  reps_min: number
  reps_max: number
  rest_min: number
  rest_max: number
  stretch_emphasis: string | null
  readiness: number | null      // computed ROM readiness pct (null = no ROM req, or a required joint skipped)
  status?: ExerciseStatus | null // Decision 2 status: ready / developing / at_risk / unrated (null = no assessment measurements)
  swapped_from: string | null   // original exercise name if ROM-swapped
  rom_note: string | null
  note: string | null           // human-readable selection note
}

export interface PlannedSession {
  day_index: number
  day_label: string             // e.g. "Push A", "Upper A", "Full Body 1"
  split_type: SplitType
  focus_muscles: string[]
  exercises: PlannedExercise[]
}

export interface GeneratedProgram {
  program_key: string           // 'generated:<uuid>'
  name: string
  split: SplitType
  days: number
  tier: string
  meso_week: number
  meso_weeks: number
  sessions: PlannedSession[]
  // Per-muscle weekly planned sets vs landmark band (for the editor tally).
  weekly_volume: Array<{ muscle: string; planned: number; lm: VolumeLandmark }>
  notes: string[]               // generation log / coaching notes
}

// ── Muscle → category routing (matches techniques.category) ──────────────────

const MUSCLE_CATEGORY: Record<string, 'Push' | 'Pull' | 'Lower' | 'Core'> = {
  Chest: 'Push', Triceps: 'Push', 'Front Delts': 'Push', 'Side Delts': 'Push', 'Rear Delts': 'Push',
  Back: 'Pull', Biceps: 'Pull', Forearms: 'Pull', Traps: 'Pull',
  Quads: 'Lower', Hamstrings: 'Lower', Glutes: 'Lower', Calves: 'Lower',
  Abs: 'Core',
}

// Default per-session muscle priority within each push/pull/lower bucket - the
// "anchor" muscles that should always get coverage, in order.
const PUSH_MUSCLES = ['Chest', 'Side Delts', 'Triceps', 'Front Delts', 'Rear Delts']
const PULL_MUSCLES = ['Back', 'Biceps', 'Rear Delts', 'Traps']
const LOWER_MUSCLES = ['Quads', 'Hamstrings', 'Glutes', 'Calves']
const CORE_MUSCLES = ['Abs']

// Canonical name key: catches reordered names such as "Face Pull (Cable, Rope)"
// and "Cable Face Pull (Rope)", while keeping directional movements distinct.
export function exerciseNameKey(name: string | null | undefined): string {
  let s = (name ?? '').toLowerCase().trim()
  if (/\bface[\s-]*pulls?\b|\bfacepulls?\b/.test(s)) return 'face pull'
  s = s.replace(/\b(high|low|mid|middle)\s*[- ]?\s*to\s*[- ]?\s*(high|low|mid|middle)\b/g, '$1to$2')
  return s.replace(/[^a-z0-9]+/g, ' ').trim().split(/\s+/).filter(Boolean)
    .map(t => t.length > 3 && t.endsWith('s') && !t.endsWith('ss') ? t.slice(0, -1) : t)
    .sort().join(' ')
}

const KNOWN_MUSCLES = [...PUSH_MUSCLES, ...PULL_MUSCLES, ...LOWER_MUSCLES, ...CORE_MUSCLES, 'Forearms']

export function canonicalMuscle(e: Pick<GenExercise, 'primary_muscle' | 'name'>): string | null {
  const raw = (e.primary_muscle ?? '').trim()
  const key = raw.toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ')
  if (['trap', 'traps', 'trapezius', 'upper trap', 'upper traps', 'upper trapezius', 'mid traps', 'middle traps', 'lower traps'].includes(key)) return 'Traps'
  const known = KNOWN_MUSCLES.find(m => m.toLowerCase() === key)
  if (known) return known
  if (/\bshrugs?\b/i.test(e.name ?? '')) return 'Traps'
  return raw || null
}

function isUsed(e: GenExercise, used: Set<string>): boolean {
  return used.has(e.id) || used.has('name:' + exerciseNameKey(e.name))
}

function markUsed(e: GenExercise, used: Set<string>): void {
  used.add(e.id)
  used.add('name:' + exerciseNameKey(e.name))
}

// Upper-body pressing that also trains the front delts.
export function isPressingExercise(name: string, muscle: string | null, includeFrontDelts = true): boolean {
  if (muscle === 'Front Delts' && !includeFrontDelts) return false
  if (muscle !== 'Chest' && muscle !== 'Front Delts' && muscle !== 'Triceps') return false
  if (/pullover|press[\s-]*around/i.test(name)) return false
  return /\bpress(es)?\b|push[\s-]*ups?|\bdips?\b/i.test(name)
}

// ROM readiness (shared with MyGame and backend compute-tiers via ./readiness)

export function computeReadiness(tech: GenExercise, a: Assessment | null): number | null {
  return computeExerciseReadiness(tech, a)
}

const STRETCH_RANK: Record<string, number> = { high: 3, medium: 2, low: 1 }

// ── Volume targeting by mesocycle week ───────────────────────────────────────
//
// Returns the weekly set target for a muscle given its landmark + where we are
// in the block. Accumulation starts near MEV/low-MAV, build climbs through MAV,
// overreach pushes toward MRV, deload drops to ~MV/half.

export function weeklyTargetSets(
  lm: VolumeLandmark, prefs: GeneratorPrefs, emphasized: boolean,
): number {
  const { mesoWeek, mesoWeeks } = prefs
  let target: number

  if (mesoWeeks >= 2 && mesoWeek === mesoWeeks) {
    // Deload week - pull back to maintenance.
    target = Math.max(lm.mv || Math.round(lm.mev * 0.6), Math.round(lm.mev * 0.6))
  } else if (mesoWeeks >= 2) {
    const progress = (mesoWeek - 1) / Math.max(1, mesoWeeks - 1) // 0..1
    if (progress < 0.34) target = Math.round((lm.mev + lm.mav_low) / 2)        // accumulation
    else if (progress < 0.67) target = Math.round((lm.mav_low + lm.mav_high) / 2) // build (mid MAV)
    else target = lm.mav_high                                                  // overreach (high MAV)
  } else {
    // No active block - sit in the productive middle of MAV.
    target = Math.round((lm.mav_low + lm.mav_high) / 2)
  }

  if (emphasized) target = Math.min(lm.mrv, target + 3)

  // Beginners cap at low MAV to keep recovery in check; advanced may ride high.
  if (prefs.experience === 'beginner') target = Math.min(target, lm.mav_low + 1)

  return Math.max(0, target)
}

// ── How many sessions per week hit each category, by split ───────────────────

interface SessionSlot {
  label: string
  split_type: SplitType
  categories: Array<'Push' | 'Pull' | 'Lower' | 'Core'>
}

function buildSchedule(split: SplitType, days: number): SessionSlot[] {
  const slots: SessionSlot[] = []
  // Plain-language session focus - "Day N" lives in day_index; focus is the
  // human-readable muscle focus (no A/B letters, no jargon).
  if (split === 'full_body') {
    for (let i = 0; i < days; i++) {
      slots.push({ label: 'Full Body', split_type: 'full_body', categories: ['Push', 'Pull', 'Lower', ...(i % 2 === 0 ? ['Core' as const] : [])] })
    }
  } else if (split === 'upper_lower') {
    for (let i = 0; i < days; i++) {
      if (i % 2 === 0) slots.push({ label: 'Upper Body', split_type: 'upper_lower', categories: ['Push', 'Pull', ...(i % 4 === 0 ? ['Core' as const] : [])] })
      else slots.push({ label: 'Lower Body', split_type: 'upper_lower', categories: ['Lower', 'Core'] })
    }
  } else {
    // PPL - cycle Push, Pull, Legs
    const cyc: Array<{ name: string; cats: Array<'Push' | 'Pull' | 'Lower' | 'Core'> }> = [
      { name: 'Push', cats: ['Push'] },
      { name: 'Pull', cats: ['Pull'] },
      { name: 'Legs', cats: ['Lower', 'Core'] },
    ]
    for (let i = 0; i < days; i++) {
      const c = cyc[i % 3]
      slots.push({ label: c.name, split_type: 'ppl', categories: c.cats })
    }
  }
  return slots
}

// Count how many sessions in the week train a given muscle's category.
function frequencyForMuscle(muscle: string, schedule: SessionSlot[]): number {
  const cat = MUSCLE_CATEGORY[muscle]
  if (!cat) return 0
  return schedule.filter(s => s.categories.includes(cat)).length
}

// ── Exercise selection with ROM filtering + auto-swap ────────────────────────

function repRange(category: string | null): { min: number; max: number; restMin: number; restMax: number } {
  // Compounds (Push/Pull/Lower mains) get lower reps + longer rest; isolation higher.
  if (category === 'Lower' || category === 'Push' || category === 'Pull') return { min: 6, max: 12, restMin: 120, restMax: 180 }
  return { min: 10, max: 20, restMin: 60, restMax: 90 }
}

// Pick the best exercises for a muscle, honoring ROM readiness and preferring
// the stretch-biased movements that drive growth. Returns picks + swap notes.
function pickExercisesForMuscle(
  muscle: string,
  library: GenExercise[],
  assessment: Assessment | null,
  count: number,
  usedIds: Set<string>,
  weekUsed: Set<string> = new Set(),
): PlannedExercise[] {
  const candidates = library
    .filter(e => canonicalMuscle(e) === muscle)
    .map(e => ({ e, readiness: computeReadiness(e, assessment) }))

  // Rank: prefer Ready (100% or no ROM requirements on a measured assessment), then higher stretch emphasis,
  // then unused. At Risk (<90%) are deprioritized but kept as last resort if needed.
  const ranked = candidates.sort((a, b) => {
    const aWeek = isUsed(a.e, weekUsed) ? 1 : 0
    const bWeek = isUsed(b.e, weekUsed) ? 1 : 0
    const aGreen = isExerciseReady(a.e, assessment) ? 1 : 0
    const bGreen = isExerciseReady(b.e, assessment) ? 1 : 0
    if (aGreen !== bGreen) return bGreen - aGreen
    if (aWeek !== bWeek) return aWeek - bWeek
    const aStretch = STRETCH_RANK[a.e.stretch_emphasis ?? 'medium'] ?? 2
    const bStretch = STRETCH_RANK[b.e.stretch_emphasis ?? 'medium'] ?? 2
    if (aStretch !== bStretch) return bStretch - aStretch
    return (a.e.name ?? '').localeCompare(b.e.name ?? '')
  })

  const findSwap = (target: GenExercise): GenExercise | null => {
    const targetStretch = STRETCH_RANK[target.stretch_emphasis ?? 'medium'] ?? 2
    return library
      .filter(c =>
        c.id !== target.id &&
        canonicalMuscle(c) === canonicalMuscle(target) &&
        (STRETCH_RANK[c.stretch_emphasis ?? 'medium'] ?? 2) < targetStretch &&
        isExerciseReady(c, assessment) &&
        !isUsed(c, usedIds),
      )
      .sort((a, b) => (STRETCH_RANK[b.stretch_emphasis ?? 'low'] ?? 1) - (STRETCH_RANK[a.stretch_emphasis ?? 'low'] ?? 1))[0] ?? null
  }

  const picks: PlannedExercise[] = []
  for (const { e, readiness } of ranked) {
    if (picks.length >= count) break
    if (isUsed(e, usedIds)) continue

    let chosen = e
    let swappedFrom: string | null = null
    let note: string | null = null
    const isRed = isExerciseAtRisk(readiness)

    if (isRed) {
      const swap = findSwap(e)
      if (swap) {
        chosen = swap
        swappedFrom = e.name
        note = `ROM swap: ${e.name} needs more range than you have right now; this hits the same ${muscle} without the mobility tax.`
      } else {
        note = `Mobility-limited: reduce range to a pain-free depth and load the partial. ${e.rom_note ?? ''}`.trim()
      }
    } else if (e.stretch_emphasis === 'high') {
      note = 'High-stretch pick: drives growth through the lengthened position.'
    }

    if (isUsed(chosen, usedIds)) continue
    markUsed(chosen, usedIds)
    markUsed(chosen, weekUsed)

    const rr = repRange(chosen.category)
    picks.push({
      technique_id: chosen.id,
      exercise_name: chosen.name,
      primary_muscle: canonicalMuscle(chosen),
      sets: 0, // filled by volume allocation
      reps_min: rr.min,
      reps_max: rr.max,
      rest_min: rr.restMin,
      rest_max: rr.restMax,
      stretch_emphasis: chosen.stretch_emphasis,
      readiness: computeReadiness(chosen, assessment),
      status: exerciseStatus(chosen, assessment),
      swapped_from: swappedFrom,
      rom_note: chosen.rom_note,
      note,
    })
  }
  return picks
}

// ── Main entry ───────────────────────────────────────────────────────────────

export function generateProgram(
  prefs: GeneratorPrefs,
  library: GenExercise[],
  landmarks: VolumeLandmark[],
  assessment: Assessment | null,
): GeneratedProgram {
  const notes: string[] = []
  const activeEquipment = prefs.equipmentFilter
  const filteredLib = activeEquipment && activeEquipment.length > 0 && activeEquipment.length < 5
    ? library.filter(e => matchesEquipmentFilterLocal(e as GenExercise & { equipment?: string | null }, activeEquipment))
    : library
  const effectiveLibrary = filteredLib.length > 0 ? filteredLib : library
  const lmByMuscle: Record<string, VolumeLandmark> = {}
  for (const lm of landmarks) lmByMuscle[lm.muscle] = lm

  const schedule = buildSchedule(prefs.split, prefs.days)

  // 1) Weekly set target per muscle (clamped to what frequency allows: max
  //    ~ frequency * per-session ceiling of ~6 sets/muscle/session).
  const weeklyTarget: Record<string, number> = {}
  const allMuscles = [...PUSH_MUSCLES, ...PULL_MUSCLES, ...LOWER_MUSCLES, ...CORE_MUSCLES]
    .filter((m, i, arr) => arr.indexOf(m) === i)
  for (const muscle of allMuscles) {
    const lm = lmByMuscle[muscle]
    if (!lm) continue
    const freq = frequencyForMuscle(muscle, schedule)
    if (freq === 0) continue
    const emphasized = prefs.emphasis.includes(muscle)
    const raw = weeklyTargetSets(lm, prefs, emphasized)
    weeklyTarget[muscle] = Math.min(raw, freq * 6)
  }

  // 2) Per-session muscle allotments. Distribute the weekly target evenly
  //    across the sessions that train that muscle's category.
  // Build, for each muscle, the list of session indices that train it.
  const sessionsForMuscle: Record<string, number[]> = {}
  schedule.forEach((slot, idx) => {
    for (const muscle of allMuscles) {
      if (slot.categories.includes(MUSCLE_CATEGORY[muscle])) {
        (sessionsForMuscle[muscle] ??= []).push(idx)
      }
    }
  })

  // 3) Build bounded sessions: 5-8 unique lifts and 16-24 working sets each.
  const weekUsed = new Set<string>()
  const sessions: PlannedSession[] = schedule.map((slot, idx) => ({
    day_index: idx, day_label: slot.label, split_type: slot.split_type,
    focus_muscles: [], exercises: [],
  }))

  const deload = prefs.mesoWeeks >= 2 && prefs.mesoWeek === prefs.mesoWeeks
  const liftTarget = deload || prefs.experience === 'beginner' ? 5 : prefs.experience === 'intermediate' ? 6 : 7
  const hasPressing = effectiveLibrary.some(e => isPressingExercise(e.name, canonicalMuscle(e), false))

  schedule.forEach((slot, sIdx) => {
    const session = sessions[sIdx]
    const used = new Set<string>()
    let order: string[]
    if (slot.split_type === 'full_body') {
      order = sIdx % 2 === 0
        ? ['Quads', 'Chest', 'Back', 'Hamstrings', 'Side Delts', 'Biceps', 'Triceps', 'Glutes', 'Rear Delts', 'Calves', 'Traps', 'Abs', 'Front Delts']
        : ['Hamstrings', 'Back', 'Chest', 'Glutes', 'Quads', 'Triceps', 'Biceps', 'Rear Delts', 'Side Delts', 'Calves', 'Traps', 'Abs', 'Front Delts']
    } else if (slot.split_type === 'upper_lower' && slot.label === 'Upper Body') {
      order = (Math.floor(sIdx / 2) % 2 === 0)
        ? ['Chest', 'Back', 'Side Delts', 'Biceps', 'Triceps', 'Rear Delts', 'Traps', 'Abs', 'Front Delts']
        : ['Back', 'Chest', 'Rear Delts', 'Triceps', 'Biceps', 'Traps', 'Side Delts', 'Abs', 'Front Delts']
    } else if (slot.label === 'Lower Body' || slot.label === 'Legs') {
      order = ['Quads', 'Hamstrings', 'Glutes', 'Calves', 'Abs']
    } else if (slot.label === 'Push') {
      order = ['Chest', 'Side Delts', 'Triceps', 'Rear Delts', 'Front Delts']
    } else if (slot.label === 'Pull') {
      order = ['Back', 'Biceps', 'Rear Delts', 'Traps']
    } else {
      order = [...allMuscles]
    }

    const available = (muscle: string) =>
      Boolean(weeklyTarget[muscle]) && slot.categories.includes(MUSCLE_CATEGORY[muscle])
    order = [...new Set([...prefs.emphasis, ...order])].filter(available)
    order = order.filter(m => !(m === 'Front Delts' && hasPressing && !prefs.emphasis.includes('Front Delts')))

    const add = (muscle: string): boolean => {
      const picks = pickExercisesForMuscle(muscle, effectiveLibrary, assessment, 1, used, weekUsed)
      if (picks.length === 0) return false
      picks[0].sets = deload ? 2 : 3
      session.exercises.push(picks[0])
      return true
    }

    for (let pass = 0; pass < 8 && session.exercises.length < liftTarget; pass++) {
      let added = false
      for (const muscle of order) {
        if (session.exercises.length >= liftTarget) break
        if (add(muscle)) added = true
      }
      if (!added) break
    }

    // Small libraries: fill from any other unlocked muscle in this session.
    for (const muscle of [...allMuscles, 'Forearms']) {
      if (session.exercises.length >= 5) break
      if (!slot.categories.includes(MUSCLE_CATEGORY[muscle])) continue
      if (muscle === 'Front Delts' && hasPressing) continue
      while (session.exercises.length < 5 && add(muscle)) { /* fill */ }
    }

    if (!deload) {
      if (prefs.experience === 'advanced') {
        session.exercises.slice(0, 2).forEach(e => { e.sets = 4 })
      }
      for (const e of session.exercises) {
        if (e.primary_muscle && prefs.emphasis.includes(e.primary_muscle) && e.sets < 4) e.sets += 1
      }
    }
  })

  // Cap direct front delt work at 4 sets per week when pressing reaches 8 sets.
  const isPress = (e: PlannedExercise) => isPressingExercise(e.exercise_name, e.primary_muscle, false)
  const pressing = sessions.flatMap(s => s.exercises).filter(isPress).reduce((n, e) => n + e.sets, 0)
  if (pressing >= 8) {
    let remaining = 4
    for (const s of sessions) {
      s.exercises = s.exercises.filter(e => {
        if (e.primary_muscle !== 'Front Delts') return true
        if (remaining <= 0) return false
        e.sets = Math.min(e.sets, remaining)
        remaining -= e.sets
        return true
      })
    }
  }

  for (const s of sessions) {
    const slot = schedule[s.day_index]
    const used = new Set<string>()
    for (const e of s.exercises) {
      used.add(e.technique_id)
      used.add('name:' + exerciseNameKey(e.exercise_name))
    }
    for (const muscle of [...allMuscles, 'Forearms']) {
      if (s.exercises.length === 0 || s.exercises.length >= 5) break
      if (!slot.categories.includes(MUSCLE_CATEGORY[muscle])) continue
      if (muscle === 'Front Delts' && pressing >= 8) continue
      while (s.exercises.length < 5) {
        const picks = pickExercisesForMuscle(muscle, effectiveLibrary, assessment, 1, used, weekUsed)
        if (!picks.length) break
        picks[0].sets = 2
        s.exercises.push(picks[0])
      }
    }

    let total = s.exercises.reduce((n, e) => n + e.sets, 0)
    for (let i = s.exercises.length - 1; total > 24 && i >= 0; i--) {
      while (total > 24 && s.exercises[i].sets > 2) { s.exercises[i].sets--; total-- }
    }
    let changed = true
    while (total < 16 && changed) {
      changed = false
      for (const e of s.exercises) {
        if (total >= 16) break
        if (e.primary_muscle === 'Front Delts' && pressing >= 8) continue
        if (e.sets < 4) { e.sets++; total++; changed = true }
      }
    }
  }

  // Only warn when the unlocked library truly has no exercise for a muscle.
  // Exercises may repeat on different days, but never within the same session.
  for (const muscle of allMuscles) {
    if (!weeklyTarget[muscle]) continue
    if (effectiveLibrary.some(e => canonicalMuscle(e) === muscle)) continue
    const labels = [...new Set(schedule
      .filter(slot => slot.categories.includes(MUSCLE_CATEGORY[muscle]))
      .map(slot => slot.label))]
    notes.push('No unlocked ' + muscle + ' exercises available: skipped in ' + labels.join(', ') + '.')
  }

  const displayPriority = ['Quads', 'Chest', 'Back', 'Hamstrings', 'Glutes', 'Front Delts', 'Side Delts', 'Rear Delts', 'Triceps', 'Biceps', 'Traps', 'Calves', 'Abs', 'Forearms']
  for (const s of sessions) {
    s.exercises.sort((a, b) =>
      displayPriority.indexOf(a.primary_muscle ?? '') - displayPriority.indexOf(b.primary_muscle ?? ''))
    s.focus_muscles = [...new Set(s.exercises.map(e => e.primary_muscle).filter(Boolean) as string[])]
  }

  const finalSessions = prefs.timeCapMinutes
    ? applySessionTimeCapLocal(sessions, prefs.timeCapMinutes)
    : sessions
  if (prefs.timeCapMinutes) {
    notes.push(`Sessions capped to fit a ${prefs.timeCapMinutes}-minute window.`)
  }
  if (activeEquipment && activeEquipment.length > 0 && activeEquipment.length < 5) {
    notes.push(`Filtered to your gym equipment profile (${activeEquipment.join(', ')}).`)
  }

  // 4) Roll up planned weekly volume per muscle for the editor tally.
  const plannedByMuscle: Record<string, number> = {}
  for (const s of finalSessions) for (const e of s.exercises) {
    if (e.primary_muscle) plannedByMuscle[e.primary_muscle] = (plannedByMuscle[e.primary_muscle] ?? 0) + e.sets
  }
  const weekly_volume = landmarks
    .filter(lm => plannedByMuscle[lm.muscle] != null || frequencyForMuscle(lm.muscle, schedule) > 0)
    .map(lm => ({ muscle: lm.muscle, planned: plannedByMuscle[lm.muscle] ?? 0, lm }))
    .sort((a, b) => b.planned - a.planned || a.muscle.localeCompare(b.muscle))

  // Coaching summary note.
  const swapCount = finalSessions.flatMap(s => s.exercises).filter(e => e.swapped_from).length
  if (swapCount > 0) notes.unshift(`${swapCount} exercise${swapCount > 1 ? 's' : ''} auto-swapped to ROM-friendly variations based on your mobility.`)
  const blockNote = prefs.mesoWeeks >= 2
    ? (prefs.mesoWeek === prefs.mesoWeeks ? 'Deload week: volume pulled back to maintenance.' : `Mesocycle week ${prefs.mesoWeek}/${prefs.mesoWeeks}: volume set for this phase.`)
    : 'No active block: volume set to the productive middle of your MAV range.'
  notes.unshift(blockNote)

  const splitLabel = prefs.split === 'full_body' ? 'Full Body' : prefs.split === 'upper_lower' ? 'Upper/Lower' : 'Push/Pull/Legs'
  const program_key = `generated:${crypto.randomUUID()}`

  return {
    program_key,
    name: `${prefs.days}-Day ${splitLabel} (ROM-tuned)`,
    split: prefs.split,
    days: prefs.days,
    tier: prefs.experience,
    meso_week: prefs.mesoWeek,
    meso_weeks: prefs.mesoWeeks,
    sessions: finalSessions,
    weekly_volume,
    notes,
  }
}

// Recompute the weekly-volume tally after the user edits sets in the editor.
export function recomputeWeeklyVolume(
  sessions: PlannedSession[], landmarks: VolumeLandmark[],
): GeneratedProgram['weekly_volume'] {
  const plannedByMuscle: Record<string, number> = {}
  for (const s of sessions) for (const e of s.exercises) {
    if (e.primary_muscle) plannedByMuscle[e.primary_muscle] = (plannedByMuscle[e.primary_muscle] ?? 0) + e.sets
  }
  return landmarks
    .filter(lm => plannedByMuscle[lm.muscle] != null && plannedByMuscle[lm.muscle] > 0)
    .map(lm => ({ muscle: lm.muscle, planned: plannedByMuscle[lm.muscle] ?? 0, lm }))
    .sort((a, b) => b.planned - a.planned || a.muscle.localeCompare(b.muscle))
}
