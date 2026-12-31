import { ExerciseImageRow } from './ExerciseImage'
// ────────────────────────────────────────────────────────────────────────────
//  ProgramGenerator - "auto-gen draft, then edit" hypertrophy program builder.
//
//  Flow:  Wizard (split / days / emphasis)  →  auto-generated draft  →
//         guided editor (±sets, remove, see ROM swaps + live volume tally)  →
//         Save (writes workouts + workout_exercises tagged with a program key,
//         which the Volume "Planned" view and ROMBot both read).
//
//  The heavy lifting lives in lib/programGenerator.ts. This component is the
//  UI shell + persistence.
// ────────────────────────────────────────────────────────────────────────────

import { useEffect, useMemo, useState } from 'react'
import { BASE_ASSESSMENT_HREF } from '../lib/baseAssessment'
import { supabase } from '../lib/supabase'
import { useAuth } from '../hooks/useAuth'
import type { Assessment } from '../hooks/useProfile'
import { SectionCard } from './SectionCard'
import { VolumeLegend } from './VolumeLegend'
import { classifyVolume } from '../lib/volume'
import { Spinner } from './Spinner'
import { cn } from '../lib/utils'
import {
  EXERCISE_DEVELOPING_PCT,
  EXERCISE_READY_PCT,
  exerciseReadinessLabel,
  exerciseStatusLabel,
  isExerciseAtRisk,
} from '../lib/readiness'
import {
  Trash2, Plus, Minus, ArrowRightLeft, AlertTriangle,
  Check, RefreshCw, Save, ChevronDown,
} from 'lucide-react'
import {
  generateProgram, recomputeWeeklyVolume,
  type GenExercise, type VolumeLandmark, type GeneratorPrefs,
  type GeneratedProgram, type PlannedSession, type SplitType,
} from '../lib/programGenerator'
import {
  EQUIPMENT_TYPES,
  EQUIPMENT_LABELS,
  TIME_CAP_OPTIONS,
  customExerciseToGenExercise,
  isCustomExerciseId,
  loadEquipmentProfile,
  saveEquipmentProfile,
  tuneVolumeLandmarks,
  type EquipmentType,
  type SessionTimeCap,
} from '../lib/bbTop10'
import { listCustomExercises, listRecentSessionFeedback } from '../lib/bbSupabaseExtras'

const SPLIT_OPTIONS: Array<{ key: SplitType; label: string; blurb: string }> = [
  { key: 'full_body', label: 'Full Body', blurb: 'Every muscle each session: great for 2-3 days' },
  { key: 'upper_lower', label: 'Upper / Lower', blurb: 'Balanced frequency: ideal for 4 days' },
  { key: 'ppl', label: 'Push / Pull / Legs', blurb: 'Max volume per muscle: best for 5-6 days' },
]

const EMPHASIS_MUSCLES = ['Chest', 'Back', 'Side Delts', 'Biceps', 'Triceps', 'Quads', 'Hamstrings', 'Glutes', 'Calves', 'Abs']

export function ProgramGenerator({
  assessment, onSaved,
}: { assessment: Assessment | null; onSaved?: () => void }) {
  const { user } = useAuth()
  const [step, setStep] = useState<'wizard' | 'draft'>('wizard')
  const [library, setLibrary] = useState<GenExercise[]>([])
  const [landmarks, setLandmarks] = useState<VolumeLandmark[]>([])
  const [loading, setLoading] = useState(true)
  const [tier, setTier] = useState<'beginner' | 'intermediate' | 'advanced'>('intermediate')
  const [mesoWeek, setMesoWeek] = useState(1)
  const [mesoWeeks, setMesoWeeks] = useState(0)

  // Wizard prefs
  const [split, setSplit] = useState<SplitType>('upper_lower')
  const [days, setDays] = useState(4)
  const [emphasis, setEmphasis] = useState<string[]>([])
  const [timeCap, setTimeCap] = useState<SessionTimeCap>(null)
  const [equipment, setEquipment] = useState<EquipmentType[]>(() => loadEquipmentProfile())
  const [tunedCount, setTunedCount] = useState(0)

  // Draft + persistence
  const [program, setProgram] = useState<GeneratedProgram | null>(null)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    ;(async () => {
      setLoading(true)
      const [{ data: lib }, { data: lm }, { data: prof }, { data: meso }, customRows, recentFb] = await Promise.all([
        supabase
          .from('unlocked_techniques_v')
          .select('id, code, name, category, subcategory, tier, hip_er_min, hip_ir_min, hip_abd_min, hip_flex_min, shoulder_er_min, shoulder_flex_min, ankle_df_min, lumbar_flex_min, lumbar_ext_min, cervical_rot_min, cervical_lat_min, cervical_flex_min, cervical_ext_min, primary_muscle, secondary_muscles, stretch_emphasis, limiting_joint, rom_note')
          .eq('sport', 'bodybuilding'),
        supabase.from('muscle_volume_landmarks').select('muscle, mv, mev, mav_low, mav_high, mrv'),
        user?.id
          ? supabase.from('users').select('active_bb_tier').eq('id', user.id).maybeSingle()
          : Promise.resolve({ data: null }),
        supabase.from('mesocycles').select('weeks, current_week, status').eq('status', 'active').order('created_at', { ascending: false }).limit(1),
        user?.id ? listCustomExercises(user.id) : Promise.resolve([]),
        user?.id ? listRecentSessionFeedback(user.id, 14) : Promise.resolve([]),
      ])
      if (!active) return
      const mergedLib: GenExercise[] = [
        ...((lib as GenExercise[]) ?? []),
        ...customRows.map(customExerciseToGenExercise),
      ]
      const baseLandmarks = (lm as VolumeLandmark[]) ?? []
      const tuned = tuneVolumeLandmarks(baseLandmarks, recentFb)
      setLibrary(mergedLib)
      setLandmarks(tuned)
      setTunedCount(tuned.filter(t => t.delta !== 0).length)
      const t = (prof as { active_bb_tier?: string } | null)?.active_bb_tier
      if (t === 'beginner' || t === 'intermediate' || t === 'advanced') setTier(t)
      const m = (meso as Array<{ weeks: number; current_week: number }> | null)?.[0]
      if (m) { setMesoWeeks(m.weeks); setMesoWeek(m.current_week) }
      setLoading(false)
    })()
    return () => { active = false }
  }, [user?.id])

  function toggleEquipment(eq: EquipmentType) {
    setEquipment(prev => {
      const next = prev.includes(eq)
        ? (prev.length > 1 ? prev.filter(x => x !== eq) : prev)
        : [...prev, eq]
      saveEquipmentProfile(next)
      return next
    })
  }

  function toggleEmphasis(m: string) {
    setEmphasis(prev => prev.includes(m) ? prev.filter(x => x !== m) : prev.length >= 3 ? prev : [...prev, m])
  }

  function runGenerate() {
    // Belt-and-suspenders: the Generate button is already disabled when the
    // assessment is empty, but block here too in case the wizard is ever
    // reached through a different code path (deep-link, retained state, etc).
    if (!assessment) {
      setError('Complete your ROM assessment before generating a program.')
      return
    }
    const prefs: GeneratorPrefs = { split, days, emphasis, mesoWeek, mesoWeeks, experience: tier, timeCapMinutes: timeCap, equipmentFilter: equipment }
    const prog = generateProgram(prefs, library, landmarks, assessment)
    setProgram(prog)
    setStep('draft')
    setSaved(false)
    setError(null)
  }

  // ── Editor mutations ──────────────────────────────────────────────────────
  function mutateSessions(fn: (sessions: PlannedSession[]) => PlannedSession[]) {
    setProgram(prev => {
      if (!prev) return prev
      const sessions = fn(prev.sessions.map(s => ({ ...s, exercises: s.exercises.map(e => ({ ...e })) })))
      return { ...prev, sessions, weekly_volume: recomputeWeeklyVolume(sessions, landmarks) }
    })
  }
  function changeSets(sIdx: number, exIdx: number, delta: number) {
    mutateSessions(sessions => {
      const ex = sessions[sIdx].exercises[exIdx]
      ex.sets = Math.max(1, Math.min(8, ex.sets + delta))
      return sessions
    })
  }
  function removeExercise(sIdx: number, exIdx: number) {
    mutateSessions(sessions => {
      sessions[sIdx].exercises.splice(exIdx, 1)
      sessions[sIdx].focus_muscles = [...new Set(sessions[sIdx].exercises.map(e => e.primary_muscle).filter(Boolean) as string[])]
      return sessions
    })
  }

  // ── Save: replace any existing generated program, write fresh ─────────────
  async function save() {
    if (!program || !user?.id) return
    setSaving(true); setError(null)
    try {
      // Remove previous generated workouts (their child rows cascade or are removed by FK).
      const { data: old } = await supabase
        .from('workouts')
        .select('id')
        .eq('user_id', user.id)
        .eq('is_template', false)
        .like('source_program', 'generated:%')
      if (old && old.length > 0) {
        const ids = old.map(o => o.id)
        await supabase.from('workout_exercises').delete().in('workout_id', ids)
        await supabase.from('workouts').delete().in('id', ids)
      }

      // Insert new workouts + exercises, session by session.
      for (const s of program.sessions) {
        const { data: w, error: wErr } = await supabase
          .from('workouts')
          .insert({
            user_id: user.id,
            sport: 'bodybuilding',
            tier: program.tier,
            name: `Day ${s.day_index + 1} · ${s.day_label}`,
            description: `${program.name} · ${s.focus_muscles.join(', ')}`,
            day_label: `Day ${s.day_index + 1} · ${s.day_label}`,
            split_type: s.split_type,
            is_template: false,
            source_program: program.program_key,
            notes: program.notes.join(' '),
          })
          .select('id')
          .single()
        if (wErr) throw wErr
        const rows = s.exercises.map((e, i) => ({
          workout_id: w.id,
          technique_id: isCustomExerciseId(e.technique_id) ? null : e.technique_id,
          exercise_name: e.exercise_name,
          position: i + 1,
          sets: e.sets,
          reps_min: e.reps_min,
          reps_max: e.reps_max,
          rest_seconds_min: e.rest_min,
          rest_seconds_max: e.rest_max,
          target_notes: e.note,
        }))
        if (rows.length > 0) {
          const { error: exErr } = await supabase.from('workout_exercises').insert(rows)
          if (exErr) throw exErr
        }
      }
      setSaved(true)
      onSaved?.()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save program')
    } finally {
      setSaving(false)
    }
  }

  if (loading) return <Spinner />

  // An assessment row can exist with every joint null (partial abandonment).
  // A program is only meaningful once the user has actually measured joints,
  // so require at least one non-null key joint before we let them Generate.
  // See incident 2026-07-02: users with all-null assessments were getting
  // programs with fabricated ROM-personalization annotations.
  const KEY_JOINTS: Array<keyof Assessment> = [
    'hip_er_l','hip_er_r','hip_ir_l','hip_ir_r','hip_abd_l','hip_abd_r',
    'hip_flex_l','hip_flex_r','shoulder_er_l','shoulder_er_r',
    'shoulder_flex_l','shoulder_flex_r','ankle_df_l','ankle_df_r',
    'lumbar_flex','lumbar_ext',
  ]
  const assessmentComplete = Boolean(
    assessment && KEY_JOINTS.some(k => (assessment[k] as number | null) != null),
  )
  const noAssessment = !assessmentComplete

  // ── Wizard ────────────────────────────────────────────────────────────────
  if (step === 'wizard') {
    return (
      <div className="space-y-4">
        <SectionCard
          title="Generate a program"
        >
          <p className="text-sm text-miami-text/75 mb-6">
            Build a week of training matched to your range of motion. Edit anything before saving.
          </p>

          {noAssessment && (
            <div className="rounded-lg bg-yellow-tier-bg border border-yellow-tier/40 px-3 py-2.5 mb-4 flex items-start gap-2">
              <AlertTriangle size={14} className="text-yellow-tier mt-0.5 shrink-0" />
              <div className="text-xs text-miami-text">
                <p className="font-semibold text-yellow-tier">Complete your ROM assessment first</p>
                <p className="text-miami-text/70 mt-0.5">
                  Programs are built <span className="font-semibold text-miami-text">around your body</span>, which means we need your joint measurements before we can pick exercises and set volume. Head to <a href={BASE_ASSESSMENT_HREF} className="text-miami font-semibold underline">My Assessment</a> to finish it, then come back.
                </p>
              </div>
            </div>
          )}

          {/* Split */}
          <p className="text-sm font-medium text-miami-text/85 mb-2">Split</p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mb-6" role="group" aria-label="Training split">
            {SPLIT_OPTIONS.map(o => (
              <button
                key={o.key}
                type="button"
                aria-pressed={split === o.key}
                onClick={() => { setSplit(o.key); if (o.key === 'ppl' && days < 5) setDays(6); if (o.key === 'full_body' && days > 3) setDays(3) }}
                className={cn(
                  'text-left rounded-xl border px-3 py-2.5 sm:p-4 min-h-[44px] transition-colors flex items-center justify-between gap-3 sm:block',
                  split === o.key
                    ? 'border-white/50 bg-white/10'
                    : 'border-white/10 bg-transparent hover:border-white/25',
                )}
              >
                <p className="text-sm font-semibold text-miami-text flex items-center gap-1.5 shrink-0">
                  {o.label}
                  {split === o.key && <Check size={14} aria-hidden="true" />}
                </p>
                <p className="text-xs text-miami-text/70 sm:mt-1 text-right sm:text-left">{o.blurb}</p>
              </button>
            ))}
          </div>

          {/* Days */}
          <p className="text-sm font-medium text-miami-text/85 mb-2">Training days per week</p>
          <div className="flex items-center gap-2 mb-6" role="group" aria-label="Training days per week">
            {[2, 3, 4, 5, 6].map(d => (
              <button
                key={d}
                type="button"
                aria-pressed={days === d}
                aria-label={d + ' training days per week'}
                onClick={() => setDays(d)}
                className={cn(
                  'w-11 h-11 rounded-lg border text-sm font-semibold transition-colors',
                  days === d ? 'bg-white/15 border-white/40 text-white' : 'border-white/10 bg-transparent text-miami-text/80 hover:bg-white/5',
                )}
              >
                {d}
              </button>
            ))}
          </div>

          {/* Session time cap */}
          <p className="text-sm font-medium text-miami-text/85 mb-2">Session time cap</p>
          <div className="flex flex-wrap items-center gap-2 mb-6" role="group" aria-label="Session time cap">
            <button
              type="button"
              aria-pressed={timeCap === null}
              onClick={() => setTimeCap(null)}
              className={cn(
                'min-h-[44px] px-3 rounded-lg border text-sm font-medium transition-colors',
                timeCap === null ? 'bg-white/15 border-white/40 text-white' : 'border-white/10 bg-transparent text-miami-text/80 hover:bg-white/5',
              )}
            >
              No cap
            </button>
            {TIME_CAP_OPTIONS.map(mins => (
              <button
                key={mins}
                type="button"
                aria-pressed={timeCap === mins}
                onClick={() => setTimeCap(mins)}
                className={cn(
                  'min-h-[44px] px-3 rounded-lg border text-sm font-medium transition-colors tabular-nums',
                  timeCap === mins ? 'bg-white/15 border-white/40 text-white' : 'border-white/10 bg-transparent text-miami-text/80 hover:bg-white/5',
                )}
              >
                {mins} min
              </button>
            ))}
          </div>

          {/* Gym equipment profile */}
          <p className="text-sm font-medium text-miami-text/85 mb-2">Gym equipment profile</p>
          <div className="flex flex-wrap items-center gap-2 mb-6" role="group" aria-label="Gym equipment profile">
            {EQUIPMENT_TYPES.map(eq => (
              <button
                key={eq}
                type="button"
                aria-pressed={equipment.includes(eq)}
                onClick={() => toggleEquipment(eq)}
                className={cn(
                  'min-h-[44px] px-3 rounded-lg border text-sm font-medium transition-colors',
                  equipment.includes(eq) ? 'bg-white/15 border-white/40 text-white' : 'border-white/10 bg-transparent text-miami-text/80 hover:bg-white/5',
                )}
              >
                {EQUIPMENT_LABELS[eq]}
              </button>
            ))}
          </div>

          {tunedCount > 0 && (
            <div className="mb-4 rounded-lg border border-miami-violet/25 bg-miami-violet/10 px-3 py-2 text-xs text-miami-text/85">
              Weekly volume targets tuned for {tunedCount} {tunedCount === 1 ? 'muscle' : 'muscles'} from your recent pump and soreness check-ins.
            </div>
          )}

          {/* Emphasis */}
          <details className="disclosure border-y border-white/10 mb-6">
          <summary className="min-h-[48px] flex items-center justify-between gap-3 cursor-pointer text-sm font-medium text-miami-text/85">
            <span className="min-w-0">
              Emphasis <span className="font-normal text-miami-text/70">· {emphasis.length ? emphasis.join(', ') : 'optional, up to 3 muscles'}</span>
            </span>
            <ChevronDown size={16} className="disclosure-chevron shrink-0" aria-hidden="true" />
          </summary>
          <div className="flex flex-wrap gap-2 pb-4 pt-1" role="group" aria-label="Emphasis muscles">
            {EMPHASIS_MUSCLES.map(m => (
              <button
                key={m}
                type="button"
                aria-pressed={emphasis.includes(m)}
                onClick={() => toggleEmphasis(m)}
                className={cn(
                  'min-h-[44px] text-sm font-medium px-3 rounded-lg border transition-colors',
                  emphasis.includes(m) ? 'bg-white/15 border-white/40 text-white' : 'border-white/10 bg-transparent text-miami-text/80 hover:bg-white/5',
                )}
              >
                {m}
              </button>
            ))}
          </div>
          </details>

          {mesoWeeks >= 2 && (
            <div className="mb-4 text-sm text-miami-text/75 flex flex-wrap items-center gap-2">
              Tuning volume for mesocycle week {mesoWeek} of {mesoWeeks}
              {mesoWeek === mesoWeeks && <span className="text-amber-300 font-semibold">· deload</span>}
            </div>
          )}

          <button
            onClick={runGenerate}
            disabled={noAssessment}
            className={cn(
              'w-full min-h-[48px] py-3 rounded-xl font-semibold text-sm transition-colors flex items-center justify-center gap-2',
              noAssessment
                ? 'bg-white/5 text-miami-text/60 cursor-not-allowed'
                : 'btn-primary',
            )}
          >
            {noAssessment ? 'Finish your assessment to unlock' : 'Generate my program'}
          </button>
        </SectionCard>
      </div>
    )
  }

  // ── Draft + editor ─────────────────────────────────────────────────────────
  if (!program) return null
  return (
    <div className="space-y-5">
      {/* Header / actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-lg font-semibold text-miami-text">{program.name}</p>
          <p className="text-sm text-miami-text/70">{program.days} days · edit sets and exercises, then save</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setStep('wizard')}
            className="btn-secondary flex items-center gap-1.5"
          >
            <RefreshCw size={13} /> Regenerate
          </button>
          <button
            onClick={save}
            disabled={saving}
            className={cn(
              'min-h-[44px] text-sm font-semibold px-4 py-2 rounded-xl flex items-center gap-1.5 transition-colors',
              saved ? 'bg-emerald-400/10 text-emerald-300 border border-emerald-300/30'
                : 'btn-primary disabled:opacity-50',
            )}
          >
            {saved ? <><Check size={14} /> Saved to My Workouts</> : saving ? 'Saving…' : <><Save size={14} /> Save program</>}
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg bg-red-tier-bg border border-red-tier/30 text-red-tier px-3 py-2 text-sm">{error}</div>
      )}

      {/* Generation notes */}
      {program.notes.length > 0 && (
        <div className="rounded-xl bg-white/[0.03] border border-white/10 px-4 py-3 space-y-1">
          {program.notes.map((n, i) => (
            <p key={i} className="text-sm text-miami-text/80">{n}</p>
          ))}
        </div>
      )}

      {/* Training days control */}
      <SectionCard title="Training days">
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Training days per week">
          {[2, 3, 4, 5, 6].map(d => (
            <button
              key={d}
              type="button"
              aria-pressed={program.days === d}
              disabled={saving}
              onClick={() => {
                if (program.days === d || !assessment) return
                setDays(d)
                setProgram(generateProgram({ split, days: d, emphasis, mesoWeek, mesoWeeks, experience: tier }, library, landmarks, assessment))
                setSaved(false)
                setError(null)
              }}
              className={cn(
                'min-w-[44px] min-h-[44px] rounded-lg text-sm font-bold transition-colors disabled:opacity-50',
                program.days === d ? 'bg-white/15 ring-1 ring-white/40 text-white' : 'bg-white/5 text-miami-text/80 hover:bg-white/10',
              )}
            >
              {d}
            </button>
          ))}
          <span className="text-xs text-miami-text/60">Changing days rebuilds this draft.</span>
        </div>
      </SectionCard>

      {/* Sessions */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
        {program.sessions.map((s, sIdx) => (
          <SessionCard
            key={sIdx}
            session={s}
            onSets={(exIdx, d) => changeSets(sIdx, exIdx, d)}
            onRemove={exIdx => removeExercise(sIdx, exIdx)}
          />
        ))}
      </div>
      {/* Live weekly volume tally */}
      <WeeklyVolumeTally program={program} />

    </div>
  )
}

// ── Weekly volume tally (planned sets vs landmarks) ──────────────────────────

function WeeklyVolumeTally({ program }: { program: GeneratedProgram }) {
  const rows = program.weekly_volume
  const counts = new Map<string, number>()
  for (const row of rows) {
    const c = classifyVolume(row.planned, row.lm)
    const label = c.zone === 'under' ? 'Below maintenance' : c.label
    counts.set(label, (counts.get(label) ?? 0) + 1)
  }
  const order = ['Productive', 'Growth', 'Maintenance', 'Below maintenance', 'High', 'Over MRV']
  const summary = order.filter(label => counts.has(label)).map(label => counts.get(label) + ' ' + label).join(' · ')
  return (
    <details className="disclosure rounded-2xl border border-white/10 bg-miami-ink p-5 sm:p-6">
      <summary className="min-h-[44px] flex items-center justify-between gap-3 cursor-pointer">
        <span className="min-w-0">
          <span className="block text-base font-semibold text-miami-text">Planned weekly volume</span>
          <span className="block text-sm text-miami-text/70 mt-1">{summary}</span>
        </span>
        <span className="inline-flex items-center gap-1 text-sm text-miami-text/75 shrink-0">
          <span className="disclosure-open">Expand</span>
          <span className="disclosure-close">Collapse</span>
          <ChevronDown size={16} className="disclosure-chevron" aria-hidden="true" />
        </span>
      </summary>
      <div className="mt-5 pt-5 border-t border-white/10">
      <VolumeLegend />
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-5">
        {rows.map(({ muscle, planned, lm }) => {
          const c = classifyVolume(planned, lm)
          const scaleMax = Math.max(lm.mrv * 1.1, planned)
          const pct = scaleMax > 0 ? Math.min(100, (planned / scaleMax) * 100) : 0
          const mavLowPct = scaleMax > 0 ? (lm.mav_low / scaleMax) * 100 : 0
          const mavHighPct = scaleMax > 0 ? (lm.mav_high / scaleMax) * 100 : 0
          return (
            <div key={muscle}>
              <div className="flex flex-wrap items-center justify-between gap-x-2 text-xs mb-2">
                <span className="font-semibold text-miami-text">{muscle}</span>
                <span className="tabular-nums">
                  <span className="font-bold text-miami-text">{planned}</span>
                  <span className="text-miami-text/70"> / {lm.mav_low}-{lm.mav_high}</span>
                  <span className={cn('ml-1.5 font-semibold', c.cls)}>{c.label}</span>
                </span>
              </div>
              <div className="relative h-2.5 rounded-full bg-miami-bg overflow-hidden">
                <div className="absolute inset-y-0 bg-green-tier/10" style={{ left: `${mavLowPct}%`, width: `${Math.max(0, mavHighPct - mavLowPct)}%` }} />
                <div className={cn('absolute inset-y-0 left-0 rounded-full', c.bar)} style={{ width: `${pct}%` }} />
              </div>
            </div>
          )
        })}
      </div>
      </div>
    </details>
  )
}

// ── Session card with inline editing ─────────────────────────────────────────

function SessionCard({
  session, onSets, onRemove,
}: {
  session: PlannedSession
  onSets: (exIdx: number, delta: number) => void
  onRemove: (exIdx: number) => void
}) {
  const totalSets = useMemo(() => session.exercises.reduce((s, e) => s + e.sets, 0), [session])
  return (
    <div className="rounded-2xl border border-white/10 bg-miami-ink p-4 sm:p-5 min-w-0">
      <div className="mb-2">
        <p className="text-base font-semibold text-miami-text">Day {session.day_index + 1} <span className="text-miami-text/70 font-normal">· {session.day_label}</span></p>
        <p className="text-xs text-miami-text/70 mt-1.5 leading-relaxed" title={[...session.focus_muscles, session.exercises.length + ' lifts', totalSets + ' sets'].join(' · ')}>
          <span className="tabular-nums">{session.exercises.length} lifts · {totalSets} sets</span>
          {session.focus_muscles.length > 0 && <span> · {session.focus_muscles.join(', ')}</span>}
        </p>
      </div>
      <div className="divide-y divide-white/10">
        {session.exercises.map((e, exIdx) => {
          const isRed = isExerciseAtRisk(e.readiness)
          return (
                          <div key={exIdx} className="py-3 last:pb-0">
              <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                <ExerciseImageRow name={e.exercise_name} custom={isCustomExerciseId(e.technique_id)} className="flex-1">
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-miami-text leading-snug">{e.exercise_name}</p>
                  <p className="text-xs text-miami-text/70 mt-1 leading-relaxed">
                    {e.primary_muscle} · {e.reps_min}-{e.reps_max} reps
                    {!e.swapped_from && !isRed && e.stretch_emphasis === 'high' && <span> · High stretch</span>}
                    {e.readiness != null && (
                      <span
                        className={cn('ml-1 font-semibold', e.readiness >= EXERCISE_READY_PCT ? 'text-emerald-300' : e.readiness >= EXERCISE_DEVELOPING_PCT ? 'text-amber-300' : 'text-red-300')}
                        data-readiness-status={e.status ?? undefined}
                      >
                        · {exerciseReadinessLabel(e.readiness)}
                      </span>
                    )}
                    {e.readiness == null && e.status === 'unrated' && (
                      <span className="ml-1 font-semibold text-slate-300" data-readiness-status="unrated">
                        · {exerciseStatusLabel('unrated')}
                      </span>
                    )}
                    {e.readiness == null && e.status === 'ready' && (
                      <span className="ml-1 font-semibold text-[#4ade80]" data-readiness-status="ready">
                        · Ready
                      </span>
                    )}
                  </p>
                </div>
                </ExerciseImageRow>
                {/* Set stepper */}
                <div className="flex items-center gap-1 shrink-0">
                  <button type="button" aria-label={'Decrease sets for ' + e.exercise_name + ', day ' + (session.day_index + 1)} disabled={e.sets <= 1} onClick={() => onSets(exIdx, -1)} className="w-11 h-11 rounded-lg border border-white/10 text-miami-text/85 hover:bg-white/5 flex items-center justify-center disabled:opacity-40">
                    <Minus size={15} />
                  </button>
                  <span className="min-w-[3.5rem] text-center text-sm font-semibold text-miami-text tabular-nums">{e.sets} <span className="text-xs font-normal text-miami-text/70">{e.sets === 1 ? 'set' : 'sets'}</span></span>
                  <button type="button" aria-label={'Increase sets for ' + e.exercise_name + ', day ' + (session.day_index + 1)} disabled={e.sets >= 8} onClick={() => onSets(exIdx, 1)} className="w-11 h-11 rounded-lg border border-white/10 text-miami-text/85 hover:bg-white/5 flex items-center justify-center disabled:opacity-40">
                    <Plus size={15} />
                  </button>
                  <button type="button" aria-label={'Remove ' + e.exercise_name + ', day ' + (session.day_index + 1)} onClick={() => onRemove(exIdx)} className="w-11 h-11 ml-auto sm:ml-0 rounded-lg text-miami-text/65 hover:text-red-300 hover:bg-white/5 flex items-center justify-center">
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>
              {/* ROM swap / mobility note */}
              {e.swapped_from && (
                <p className="mt-2 text-xs text-miami-text/75 flex items-start gap-1.5">
                  <ArrowRightLeft size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
                  <span>Swapped from <span className="font-semibold">{e.swapped_from}</span> for the same target muscle.</span>
                </p>
              )}
              {!e.swapped_from && isRed && (
                <p className="mt-2 text-xs text-red-300 flex items-start gap-1.5">
                  <AlertTriangle size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
                  <span>{e.note ?? 'Use a comfortable range for this exercise.'}</span>
                </p>
              )}
            </div>
          )
        })}
        {session.exercises.length === 0 && (
          <p className="text-xs text-miami-text/50 italic py-2">No exercises: regenerate or pick from the library.</p>
        )}
      </div>
    </div>
  )
}
