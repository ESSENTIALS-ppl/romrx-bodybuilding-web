// Readiness score for My Body, Results preview, Settings, My Training and Program Generator (FG-37 J1 + Decision 8).
// A sport pack is Base plus sport, so the pack shows the SAME /100 score and the SAME three Base bands
// (Steady, Building, Needs focus) for overall joint scores, and Ready / Developing / At Risk for individual exercises
// using one unified scale (stiffer side Math.min, >= 100% Ready, 90-99% Developing, < 90% At Risk).
// The Base joint math lives in ./mobilityBands.ts (Oct 21 Base targets, hip flexion target 120).
import { hipFlexScoredFor } from './hipFlexCutoverState'
import {
  JOINT_SCORE_TARGETS,
  jointUnit,
  mobilityScoreForAssessment,
  overallBandForAssessment,
  type BandScore,
} from './mobilityBands'

export interface BilateralJoint {
  key: string
  l: string
  r: string
  target: number
  unit: '°' | 'cm'
}

/**
 * Bilateral joint pairs aligned to Oct 21 Base targets (JOINT_SCORE_TARGETS).
 * Used to rank left/right asymmetries on a unit-normalized (% of target) basis.
 */
export const PRS_BILATERAL: readonly BilateralJoint[] = [
  { key: 'hip_er',        l: 'hip_er_l',        r: 'hip_er_r',        target: JOINT_SCORE_TARGETS.hip_er,        unit: jointUnit('hip_er') },
  { key: 'hip_ir',        l: 'hip_ir_l',        r: 'hip_ir_r',        target: JOINT_SCORE_TARGETS.hip_ir,        unit: jointUnit('hip_ir') },
  { key: 'hip_abd',       l: 'hip_abd_l',       r: 'hip_abd_r',       target: JOINT_SCORE_TARGETS.hip_abd,       unit: jointUnit('hip_abd') },
  { key: 'hip_flex',      l: 'hip_flex_l',      r: 'hip_flex_r',      target: JOINT_SCORE_TARGETS.hip_flex,      unit: jointUnit('hip_flex') },
  { key: 'shoulder_er',   l: 'shoulder_er_l',   r: 'shoulder_er_r',   target: JOINT_SCORE_TARGETS.shoulder_er,   unit: jointUnit('shoulder_er') },
  { key: 'shoulder_flex', l: 'shoulder_flex_l', r: 'shoulder_flex_r', target: JOINT_SCORE_TARGETS.shoulder_flex, unit: jointUnit('shoulder_flex') },
  { key: 'ankle_df',      l: 'ankle_df_l',      r: 'ankle_df_r',      target: JOINT_SCORE_TARGETS.ankle_df,      unit: jointUnit('ankle_df') },
  { key: 'cervical_rot',  l: 'cervical_rot_l',  r: 'cervical_rot_r',  target: JOINT_SCORE_TARGETS.cervical_rot,  unit: jointUnit('cervical_rot') },
  { key: 'cervical_lat',  l: 'cervical_lat_l',  r: 'cervical_lat_r',  target: JOINT_SCORE_TARGETS.cervical_lat,  unit: jointUnit('cervical_lat') },
]

const ASYMMETRY_JOINT_LABELS: Record<string, string> = {
  hip_er: 'Hip External Rotation',
  hip_ir: 'Hip Internal Rotation',
  hip_abd: 'Hip Abduction',
  hip_flex: 'Hip Flexion',
  shoulder_er: 'Shoulder External Rotation',
  shoulder_flex: 'Shoulder Flexion',
  ankle_df: 'Ankle Dorsiflexion',
  cervical_rot: 'Cervical Rotation',
  cervical_lat: 'Cervical Lateral Flexion',
}

export interface AsymmetryFlag {
  key: string
  joint: string
  gap: number
  gapPct: number
  unit: '°' | 'cm'
  left: number
  right: number
}

function toFiniteNum(v: unknown): number | null {
  if (v == null || v === '') return null
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : null
}

// Current knee-to-wall readings are in cm. Some stored readings are on the
// older angle scale (for example 48 and 47); values above 30 are not plausible cm.
export function ankleAsymmetryUnit(assessment: Record<string, unknown>, left: number, right: number): '°' | 'cm' {
  const explicit = assessment.ankle_df_unit
  if (explicit === 'cm') return 'cm'
  if (explicit === '°' || explicit === 'deg' || explicit === 'degrees') return '°'
  return Math.max(left, right) > 30 ? '°' : 'cm'
}

/** Difference between the two readings as a percentage of the larger reading. */
export function asymmetryPercent(left: number, right: number): number {
  const larger = Math.max(Math.abs(left), Math.abs(right))
  if (larger === 0) return 0
  return (Math.abs(left - right) / larger) * 100
}

/**
 * Top left/right asymmetries. Only flag differences of at least 10% that also
 * exceed normal measurement variation (5 degrees, or 2 cm for ankle distance).
 */
export function getTopAsymmetries(assessment: object | null | undefined, max = 3): AsymmetryFlag[] {
  if (!assessment) return []
  const rec = scoredView(assessment) as Record<string, unknown>
  const flags: AsymmetryFlag[] = []
  for (const j of PRS_BILATERAL) {
    const l0 = toFiniteNum(rec[j.l])
    const r0 = toFiniteNum(rec[j.r])
    if (l0 == null || r0 == null) continue
    const l = Math.round(l0 * 10) / 10
    const r = Math.round(r0 * 10) / 10
    const gap = Math.round(Math.abs(l - r) * 10) / 10
    if (gap <= 0) continue
    const unit = j.key === 'ankle_df' ? ankleAsymmetryUnit(rec, l, r) : j.unit
    const pct = asymmetryPercent(l, r)
    const minGap = unit === 'cm' ? 2 : 5
    if (gap < minGap || pct < 10) continue
    flags.push({
      key: j.key,
      joint: ASYMMETRY_JOINT_LABELS[j.key] ?? j.key,
      gap,
      gapPct: Math.round(pct * 10) / 10,
      unit,
      left: l,
      right: r,
    })
  }
  return flags
    .sort((a, b) => (b.gapPct - a.gapPct) || (b.gap - a.gap))
    .slice(0, max)
}

/** true when hip flexion counts for this assessment (see hipFlexCutoverState.ts: saved at or after scoring_cutovers.hip_flex_scored). */
export function hipFlexScored(a: object): boolean {
  return hipFlexScoredFor(a)
}

export function scoredView(a: object): object {
  if (hipFlexScored(a)) return a
  const { hip_flex_l: _l, hip_flex_r: _r, ...rest } = a as Record<string, unknown>
  void _l; void _r
  return rest
}

/** Base /100 score for one assessment (same function Base uses; 0 when no joints are measured). */
export function computePRS(a: object): number {
  return mobilityScoreForAssessment(scoredView(a))
}

/** Base band for one assessment: worst scored joint, 3 Steady, 2 Building, 1 Needs focus (1 when no joints are measured). */
export function readinessBand(a: object): BandScore {
  return overallBandForAssessment(scoredView(a)) ?? 1
}

// ---------------------------------------------------------------------------
// Unified per-exercise readiness (matches compute-tiers + recompute_user_eligibility)
// ---------------------------------------------------------------------------

/** Unified cutoff: >= 100% = Ready (GREEN), 90-99% = Developing (YELLOW), < 90% = At Risk (RED). */
export const EXERCISE_READY_PCT = 100
export const EXERCISE_DEVELOPING_PCT = 90

export type ExerciseReadinessTier = 'GREEN' | 'YELLOW' | 'RED'

export interface ExerciseRomMins {
  hip_er_min?: number | null
  hip_ir_min?: number | null
  hip_abd_min?: number | null
  hip_flex_min?: number | null
  shoulder_er_min?: number | null
  shoulder_flex_min?: number | null
  ankle_df_min?: number | null
  lumbar_flex_min?: number | null
  lumbar_ext_min?: number | null
  cervical_rot_min?: number | null
  cervical_lat_min?: number | null
  cervical_flex_min?: number | null
  cervical_ext_min?: number | null
}

/** Stiffer side (Math.min when both sides are measured; single measured side if only one; null if neither). */
export function stifferBilateral(l: number | null | undefined, r: number | null | undefined): number | null {
  const ln = toFiniteNum(l)
  const rn = toFiniteNum(r)
  if (ln != null && rn != null) return Math.min(ln, rn)
  if (ln != null) return ln
  if (rn != null) return rn
  return null
}

const EXERCISE_JOINT_MAP: ReadonlyArray<{
  pick: (a: Record<string, unknown>) => number | null
  minKey: keyof ExerciseRomMins
}> = [
  { pick: a => stifferBilateral(a.hip_er_l as number | null, a.hip_er_r as number | null), minKey: 'hip_er_min' },
  { pick: a => stifferBilateral(a.hip_ir_l as number | null, a.hip_ir_r as number | null), minKey: 'hip_ir_min' },
  { pick: a => stifferBilateral(a.hip_abd_l as number | null, a.hip_abd_r as number | null), minKey: 'hip_abd_min' },
  { pick: a => stifferBilateral(a.hip_flex_l as number | null, a.hip_flex_r as number | null), minKey: 'hip_flex_min' },
  { pick: a => stifferBilateral(a.shoulder_er_l as number | null, a.shoulder_er_r as number | null), minKey: 'shoulder_er_min' },
  { pick: a => stifferBilateral(a.shoulder_flex_l as number | null, a.shoulder_flex_r as number | null), minKey: 'shoulder_flex_min' },
  { pick: a => stifferBilateral(a.ankle_df_l as number | null, a.ankle_df_r as number | null), minKey: 'ankle_df_min' },
  { pick: a => stifferBilateral(a.cervical_rot_l as number | null, a.cervical_rot_r as number | null), minKey: 'cervical_rot_min' },
  { pick: a => stifferBilateral(a.cervical_lat_l as number | null, a.cervical_lat_r as number | null), minKey: 'cervical_lat_min' },
  { pick: a => toFiniteNum(a.lumbar_flex), minKey: 'lumbar_flex_min' },
  { pick: a => toFiniteNum(a.lumbar_ext), minKey: 'lumbar_ext_min' },
  { pick: a => toFiniteNum(a.cervical_flex), minKey: 'cervical_flex_min' },
  { pick: a => toFiniteNum(a.cervical_ext), minKey: 'cervical_ext_min' },
]

/** True when at least one evaluable joint on the assessment has a finite numeric reading. */
export function hasAnyAssessmentMeasurement(a: object | null | undefined): boolean {
  if (!a) return false
  const rec = a as Record<string, unknown>
  return EXERCISE_JOINT_MAP.some(({ pick }) => pick(rec) != null)
}

/** True when the exercise defines at least one positive *_min requirement. */
export function exerciseHasRomRequirements(tech: ExerciseRomMins): boolean {
  return EXERCISE_JOINT_MAP.some(({ minKey }) => {
    const req = toFiniteNum(tech[minKey])
    return req != null && req > 0
  })
}

/**
 * True when the exercise has at least one positive *_min requirement AND at least one
 * of those required joints has no measurement on this assessment (null, missing or skipped).
 * A bilateral joint counts as measured when at least one side is measured (stiffer side rule).
 */
export function exerciseHasSkippedRequiredJoint(tech: ExerciseRomMins, a: object | null | undefined): boolean {
  if (!a) return exerciseHasRomRequirements(tech)
  const rec = a as Record<string, unknown>
  for (const { pick, minKey } of EXERCISE_JOINT_MAP) {
    const required = toFiniteNum(tech[minKey])
    if (required == null || required <= 0) continue
    if (pick(rec) == null) return true
  }
  return false
}

/**
 * Compute per-exercise readiness % using the stiffer side (Math.min) across all
 * required joints.
 * - Decision 2 (Jim, Dec 27 2026): if ANY required joint is null/unmeasured/skipped,
 *   returns null (the lift is Unrated, never Ready). A skipped joint is never ignored
 *   and never scored as 0% RED.
 * - Uses Math.floor so 89.6% stays 89 (At Risk) and 99.6% stays 99 (Developing),
 *   matching backend compute-tiers and recompute_user_eligibility ratio cutoffs.
 * - Returns null when the assessment is missing, the exercise has no ROM requirements,
 *   or any of its required joints was not measured.
 */
export function computeExerciseReadiness(tech: ExerciseRomMins, a: object | null | undefined): number | null {
  if (!a) return null
  const rec = a as Record<string, unknown>
  let worst = 100
  let requiredCount = 0
  for (const { pick, minKey } of EXERCISE_JOINT_MAP) {
    const required = toFiniteNum(tech[minKey])
    if (required == null || required <= 0) continue
    requiredCount++
    const userValue = pick(rec)
    if (userValue == null) return null
    const pct = Math.max(0, Math.min(100, Math.floor((userValue / required) * 100)))
    if (pct < worst) worst = pct
  }
  return requiredCount > 0 ? worst : null
}

export function exerciseReadinessTier(pct: number | null): ExerciseReadinessTier | null {
  if (pct == null) return null
  if (pct >= EXERCISE_READY_PCT) return 'GREEN'
  if (pct >= EXERCISE_DEVELOPING_PCT) return 'YELLOW'
  return 'RED'
}

export function exerciseReadinessLabel(pct: number | null): 'Ready' | 'Developing' | 'At Risk' | null {
  if (pct == null) return null
  if (pct >= EXERCISE_READY_PCT) return 'Ready'
  if (pct >= EXERCISE_DEVELOPING_PCT) return 'Developing'
  return 'At Risk'
}

export function isExerciseAtRisk(pct: number | null): boolean {
  return pct != null && pct < EXERCISE_DEVELOPING_PCT
}

/**
 * True when an exercise is Ready for this assessment:
 * - If scored (pct != null): pct >= 100.
 * - If unscored (pct == null): only when the exercise has NO ROM requirements AND
 *   the assessment has at least one measurement (skip-all guard prevents 0-measurement Ready).
 */
export function isExerciseReady(tech: ExerciseRomMins, a: object | null | undefined): boolean {
  if (!hasAnyAssessmentMeasurement(a)) return false
  const pct = computeExerciseReadiness(tech, a)
  if (pct != null) return pct >= EXERCISE_READY_PCT
  return !exerciseHasRomRequirements(tech)
}

// ---------------------------------------------------------------------------
// Decision 2 (Jim approved, Dec 27 2026): per-lift status contract
// ---------------------------------------------------------------------------
// Shared by My Game (Exercise Library) and Program Generator so both screens agree.
//   'unrated'    : the lift has one or more required mobility minimums and at least one
//                  required joint was not measured (skipped) on this assessment. Never Ready.
//   'ready'      : every required joint measured and worst ratio >= 100%, OR the lift has
//                  no mobility minimums at all (the 91 all-null isolation lifts).
//   'developing' : every required joint measured, worst ratio 90-99%.
//   'at_risk'    : every required joint measured, worst ratio < 90%.
//   null         : no assessment, or an assessment with 0 measured joints (skip-all guard).
// Backend alignment: tier 'unrated' (or null on a lift WITH requirements) maps to 'unrated';
// null on a lift with NO requirements maps to 'ready' once the assessment has a measurement.

export type ExerciseStatus = 'ready' | 'developing' | 'at_risk' | 'unrated'

export const EXERCISE_STATUS_LABEL: Record<ExerciseStatus, 'Ready' | 'Developing' | 'At Risk' | 'Unrated'> = {
  ready: 'Ready',
  developing: 'Developing',
  at_risk: 'At Risk',
  unrated: 'Unrated',
}

export function exerciseStatus(tech: ExerciseRomMins, a: object | null | undefined): ExerciseStatus | null {
  if (!hasAnyAssessmentMeasurement(a)) return null
  if (!exerciseHasRomRequirements(tech)) return 'ready'
  if (exerciseHasSkippedRequiredJoint(tech, a)) return 'unrated'
  const pct = computeExerciseReadiness(tech, a)
  if (pct == null) return 'unrated'
  if (pct >= EXERCISE_READY_PCT) return 'ready'
  if (pct >= EXERCISE_DEVELOPING_PCT) return 'developing'
  return 'at_risk'
}

export function exerciseStatusLabel(status: ExerciseStatus | null): 'Ready' | 'Developing' | 'At Risk' | 'Unrated' | null {
  return status == null ? null : EXERCISE_STATUS_LABEL[status]
}

/**
 * Map a backend tier value (compute-tiers / technique_eligibility, APE-41) to the FE status.
 * Accepts 'GREEN' | 'YELLOW' | 'RED' | 'unrated' (any case) and null.
 * null means Unrated when the lift has requirements, and Ready when it has none.
 * Returns null when the assessment has no measurements (skip-all guard).
 */
export function exerciseStatusFromBackendTier(
  tier: string | null | undefined,
  tech: ExerciseRomMins,
  a: object | null | undefined,
): ExerciseStatus | null {
  if (!hasAnyAssessmentMeasurement(a)) return null
  const t = (tier ?? '').trim().toLowerCase()
  if (t === 'green' || t === 'ready') return 'ready'
  if (t === 'yellow' || t === 'developing') return 'developing'
  if (t === 'red' || t === 'at_risk' || t === 'at risk') return 'at_risk'
  if (t === 'unrated') return 'unrated'
  // null, empty or unknown backend value: fall back to the lift's own requirements.
  return exerciseHasRomRequirements(tech) ? 'unrated' : 'ready'
}
