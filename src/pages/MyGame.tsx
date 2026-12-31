import { ExerciseImage, ExerciseImageRow } from '../components/ExerciseImage'
// MyGame on the BB site renders as "My Training" (sport_config.game_label).
// This is the BB-native workout & exercise browser. The legacy BJJ MyGame
// implementation lives in git history; this file replaces it for the
// romrxbodybuilding.com build.

import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { BASE_ASSESSMENT_HREF } from '../lib/baseAssessment'
import { supabase } from '../lib/supabase'
import { useAuth } from '../hooks/useAuth'
import { useProfile, type Assessment } from '../hooks/useProfile'
import { PageHeader } from '../components/PageHeader'
import { ColorMovement } from '../components/ColorMovement'
import { SectionCard } from '../components/SectionCard'
import { VolumeLegend } from '../components/VolumeLegend'
import { classifyVolume } from '../lib/volume'
import { cleanTemplateText } from '../lib/templateDisplay'
import { EmptyState } from '../components/EmptyState'
import { Spinner } from '../components/Spinner'
import { cn, bbTierLabel } from '../lib/utils'
import {
  Dumbbell, Layers, BookOpen, Copy, Check, ChevronRight,
  Plus, Search, Sparkles, AlertTriangle, BarChart3, ArrowRightLeft, Activity, Wand2, Trash2, X,
} from 'lucide-react'
import {
  EQUIPMENT_TYPES,
  EQUIPMENT_LABELS,
  customExerciseToGenExercise,
  isCustomExerciseId,
  loadEquipmentProfile,
  matchesEquipmentFilter,
  saveEquipmentProfile,
  tuneVolumeLandmarks,
  type EquipmentType,
  type TunedVolumeLandmark,
} from '../lib/bbTop10'
import {
  createCustomExercise,
  deleteCustomExercise,
  listCustomExercises,
  listRecentSessionFeedback,
} from '../lib/bbSupabaseExtras'
import { ProgramGenerator } from '../components/ProgramGenerator'
import { BbTierPicker } from '../components/BbTierPicker'
import { needsBbTierPick } from '../lib/bbTier'
import {
  computeExerciseReadiness,
  exerciseStatus,
  exerciseStatusLabel,
  isExerciseAtRisk,
  isExerciseReady,
  type ExerciseStatus,
} from '../lib/readiness'

// ────────────────────────────────────────────────────────────────────────────
//  Types
// ────────────────────────────────────────────────────────────────────────────

function cleanDescription(d: string | null): string | null {
  return cleanTemplateText(d)
}

interface WorkoutTemplate {
  id: string
  sport: string
  tier: string | null
  name: string
  description: string | null
  day_label: string | null
  split_type: string | null
  source_program: string | null
  notes: string | null
  is_template: boolean
}

interface WorkoutExercise {
  id: string
  workout_id: string
  position: number
  exercise_name: string
  sets: number | null
  reps_min: number | null
  reps_max: number | null
  rest_seconds_min: number | null
  rest_seconds_max: number | null
  target_notes: string | null
  technique_id: string | null
}

interface UnlockedTechnique {
  id: string
  code: string
  name: string
  category: string | null
  subcategory: string | null
  sport: string
  tier: string | null
  // ROM minimums - used to compute traffic-light readiness vs user's assessment.
  hip_er_min: number | null
  hip_ir_min: number | null
  hip_abd_min: number | null
  hip_flex_min: number | null
  shoulder_er_min: number | null
  shoulder_flex_min: number | null
  ankle_df_min: number | null
  lumbar_flex_min: number | null
  lumbar_ext_min: number | null
  cervical_rot_min: number | null
  cervical_lat_min: number | null
  cervical_flex_min: number | null
  cervical_ext_min: number | null
  // Hypertrophy muscle / stretch metadata (BB build).
  primary_muscle: string | null
  secondary_muscles: string[] | null
  stretch_emphasis: string | null      // 'high' | 'medium' | 'low'
  limiting_joint: string | null        // 'ankle_df' | 'hip_flex' | 'shoulder_flex' | 'shoulder_er'
  rom_note: string | null
}

// Human-readable joint labels for ROM alerts.
const JOINT_LABEL: Record<string, string> = {
  ankle_df: 'ankle dorsiflexion',
  hip_flex: 'hip flexion',
  shoulder_flex: 'shoulder flexion',
  shoulder_er: 'shoulder external rotation',
  hip_er: 'hip external rotation',
  hip_ir: 'hip internal rotation',
  hip_abd: 'hip abduction',
  lumbar_flex: 'lumbar flexion',
  lumbar_ext: 'lumbar extension',
}

const STRETCH_LABEL: Record<string, string> = {
  high: 'High stretch',
  medium: 'Moderate stretch',
  low: 'Peak / short',
}

function computeReadiness(tech: UnlockedTechnique, a: Assessment | null): number | null {
  return computeExerciseReadiness(tech, a)
}

// Decision 2: status-aware styling. Unrated is neutral slate (never green).
const STATUS_BADGE: Record<ExerciseStatus, string> = {
  ready: 'bg-emerald-400/10 text-emerald-300',
  developing: 'bg-amber-400/10 text-amber-300',
  at_risk: 'bg-red-400/10 text-red-300',
  unrated: 'bg-slate-400/15 text-slate-300',
}

function uniqueMetadata(values: Array<string | null | undefined>): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const value of values) {
    const v = value?.trim()
    if (!v) continue
    const key = v.toLowerCase().replace(/[_-]+/g, ' ')
    if (seen.has(key)) continue
    seen.add(key)
    out.push(v)
  }
  return out
}

// ────────────────────────────────────────────────────────────────────────────
//  Helpers
// ────────────────────────────────────────────────────────────────────────────

const SPLIT_LABEL: Record<string, string> = {
  full_body: 'Full Body',
  upper_lower: 'Upper / Lower',
  ppl_specialization: 'Push / Pull / Legs',
}

const TIER_ORDINAL: Record<string, number> = {
  beginner: 1, intermediate: 2, advanced: 3,
}

function isImportedTemplate(description: string | null): boolean {
  return /^Template workout from\s+/i.test(description?.trim() ?? '')
}

function templateFocus(t: WorkoutTemplate): string {
  const title = cleanTemplateText(t.day_label ?? t.name) ?? ''
  const imported = isImportedTemplate(t.description) ? (t.description ?? '') : ''
  const source = (title + ' ' + imported.replace(/^Template workout from\s+\S+/i, '')).toLowerCase()
  let focus = SPLIT_LABEL[t.split_type ?? ''] ?? ''
  if (/full[ _-]?body/.test(source)) focus = 'Full Body'
  else if (/\bupper\b/.test(source)) focus = 'Upper'
  else if (/\blower\b/.test(source)) focus = 'Lower'
  else if (/\bpush\b/.test(source)) focus = 'Push'
  else if (/\bpull\b/.test(source)) focus = 'Pull'
  else if (/\blegs\b/.test(source)) focus = 'Legs'
  if (/heavier/.test(source)) focus = (focus ? focus + ' ' : '') + '(Heavier)'
  return focus
}

function workoutMetadata(t: WorkoutTemplate, ex?: WorkoutExercise[]): string {
  const parts: string[] = []
  const focus = templateFocus(t)
  if (focus) parts.push(focus)
  if (ex && ex.length > 0) {
    parts.push(ex.length + (ex.length === 1 ? ' lift' : ' lifts'))
    const seconds = ex.reduce((sum, e) => {
      const sets = e.sets ?? 3
      const rest = ((e.rest_seconds_min ?? 60) + (e.rest_seconds_max ?? e.rest_seconds_min ?? 60)) / 2
      return sum + sets * (45 + rest)
    }, 0)
    const minutes = Math.max(5, Math.round((seconds / 60 + 5) / 5) * 5)
    parts.push('~' + minutes + ' min')
  }
  return parts.join(' · ')
}

// ────────────────────────────────────────────────────────────────────────────
//  Main page
// ────────────────────────────────────────────────────────────────────────────

type TabKey = 'generate' | 'mesocycle' | 'templates' | 'mine' | 'library' | 'volume'

export function MyGame() {
  const { user } = useAuth()
  const { profile, assessment, entitlements, loading: profileLoading, reload } = useProfile(user?.id)
  const [searchParams, setSearchParams] = useSearchParams()
  const requestedTab = searchParams.get('tab') as TabKey | null
  const tab: TabKey = requestedTab && ['generate', 'mesocycle', 'templates', 'mine', 'library', 'volume'].includes(requestedTab)
    ? requestedTab : 'generate'
  useEffect(() => {
    const container = document.querySelector<HTMLElement>('.training-tabs')
    const active = container?.querySelector<HTMLElement>('button[aria-pressed="true"]')
    if (!container || !active) return
    const c = container.getBoundingClientRect()
    const a = active.getBoundingClientRect()
    if (a.left < c.left) container.scrollLeft -= c.left - a.left
    else if (a.right > c.right) container.scrollLeft += a.right - c.right + 16
  }, [tab, profileLoading])

  const setTab = (next: TabKey) => {
    const params = new URLSearchParams(searchParams)
    if (next === 'generate') params.delete('tab')
    else params.set('tab', next)
    setSearchParams(params, { replace: true })
  }

  // Keep the footer below the viewport while the image library loads.
  if (profileLoading) return tab === 'library' ? <div className="min-h-screen"><Spinner /></div> : <Spinner />

  const userTier = profile?.active_bb_tier ?? null
  // Base-first pack owners have no tier yet: let them pick one here instead of a dead generator/library.
  const needsTier = needsBbTierPick(profile, entitlements)

  return (
    <div className="space-y-6">
      <PageHeader
        stacked
        title="My Training"
        subtitle="Programs matched to your range of motion."
        badge={userTier ? bbTierLabel(userTier) : undefined}
        action={
          <a
            href="/dashboard/workout"
            className={cn('btn-primary', 'min-h-[44px] px-4 py-2 text-sm inline-flex items-center justify-center gap-2 whitespace-nowrap')}
          >
            <Dumbbell size={14} /> Log Workout
          </a>
        }
      />

      <ColorMovement />

      {/* Tabs */}
      <div className="training-tabs flex gap-1 w-full min-w-0 border-b border-white/10 overflow-x-auto overflow-y-hidden pb-2 pr-4 scroll-px-1">
        <TabBtn active={tab === 'generate'} onClick={() => setTab('generate')} icon={Wand2}>
          Generate
        </TabBtn>
        <TabBtn active={tab === 'mesocycle'} onClick={() => setTab('mesocycle')} icon={Activity}>
          Mesocycle
        </TabBtn>
        <TabBtn active={tab === 'templates'} onClick={() => setTab('templates')} icon={Layers}>
          Templates
        </TabBtn>
        <TabBtn active={tab === 'mine'} onClick={() => setTab('mine')} icon={Dumbbell}>
          My Workouts
        </TabBtn>
        <TabBtn active={tab === 'library'} onClick={() => setTab('library')} icon={BookOpen}>
          Exercise Library
        </TabBtn>
        <TabBtn active={tab === 'volume'} onClick={() => setTab('volume')} icon={BarChart3}>
          Volume
        </TabBtn>
      </div>

      {tab === 'generate' && (needsTier
        ? <BbTierPicker onPicked={reload} />
        : <ProgramGenerator assessment={assessment} onSaved={() => setTab('mine')} />)}
      {tab === 'mesocycle' && <MesocyclePanel />}
      {tab === 'templates' && <TemplatesPanel userTier={userTier} />}
      {tab === 'mine' && <MyWorkoutsPanel userId={user?.id} onBrowseTemplates={() => setTab('templates')} />}
      {tab === 'library' && <ExerciseLibraryPanel assessment={assessment} needsTier={needsTier} onTierPicked={reload} />}
      {tab === 'volume' && <VolumePanel />}
    </div>
  )
}

function TabBtn({
  active, onClick, icon: Icon, children,
}: { active: boolean; onClick: () => void; icon: React.ComponentType<{ size?: number }>; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'flex items-center justify-center gap-1.5 px-1.5 md:px-3 py-2 min-h-[44px] shrink-0 whitespace-nowrap text-[13px] md:text-sm font-semibold border-b-2 transition-colors focus-visible:-outline-offset-2',
        active
          ? 'border-miami text-miami'
          : 'border-transparent text-miami-text/75 hover:text-white',
      )}
    >
      <span className="hidden md:inline-flex shrink-0" aria-hidden="true"><Icon size={14} /></span>
      {children}
    </button>
  )
}

// ────────────────────────────────────────────────────────────────────────────
//  Templates panel - browse + clone the 11 BB workout templates
// ────────────────────────────────────────────────────────────────────────────

function TemplatesPanel({ userTier }: { userTier: string | null }) {
  const [templates, setTemplates] = useState<WorkoutTemplate[]>([])
  const [loading, setLoading] = useState(true)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [exercises, setExercises] = useState<Record<string, WorkoutExercise[]>>({})
  const [cloning, setCloning] = useState<string | null>(null)
  const [cloned, setCloned] = useState<Record<string, boolean>>({})
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    setLoading(true)
    supabase
      .from('workouts')
      .select('id, sport, tier, name, description, day_label, split_type, source_program, notes, is_template')
      .eq('sport', 'bodybuilding')
      .eq('is_template', true)
      .then(async ({ data, error }) => {
        if (!active) return
        if (error) setError(error.message)
        else {
          const list = (data as WorkoutTemplate[]) ?? []
          setTemplates(list)
          if (list.length > 0) {
            const { data: rows, error: exError } = await supabase
              .from('workout_exercises')
              .select('id, workout_id, position, exercise_name, sets, reps_min, reps_max, rest_seconds_min, rest_seconds_max, target_notes, technique_id')
              .in('workout_id', list.map(t => t.id))
              .order('position')
            if (active && !exError && rows) {
              const groupedRows: Record<string, WorkoutExercise[]> = {}
              for (const t of list) groupedRows[t.id] = []
              for (const row of rows as WorkoutExercise[]) {
                ;(groupedRows[row.workout_id] ??= []).push(row)
              }
              setExercises(prev => ({ ...groupedRows, ...prev }))
            }
          }
        }
        if (active) setLoading(false)
      })
    return () => { active = false }
  }, [])

  const grouped = useMemo(() => {
    const order = ['beginner', 'intermediate', 'advanced']
    const map: Record<string, WorkoutTemplate[]> = {}
    for (const t of templates) {
      const k = t.tier ?? 'other'
      if (!map[k]) map[k] = []
      map[k].push(t)
    }
    Object.values(map).forEach(arr => arr.sort(
      (a, b) => (a.day_label ?? '').localeCompare(b.day_label ?? '')
    ))
    return order.filter(k => map[k]?.length).map(k => [k, map[k]] as const)
  }, [templates])

  async function loadExercises(workoutId: string) {
    if (exercises[workoutId]) return
    const { data, error } = await supabase
      .from('workout_exercises')
      .select('id, workout_id, position, exercise_name, sets, reps_min, reps_max, rest_seconds_min, rest_seconds_max, target_notes, technique_id')
      .eq('workout_id', workoutId)
      .order('position')
    if (error) {
      console.error('Failed loading exercises:', error.message)
      return
    }
    setExercises(prev => ({ ...prev, [workoutId]: (data as WorkoutExercise[]) ?? [] }))
  }

  function toggle(id: string) {
    if (expanded === id) {
      setExpanded(null)
    } else {
      setExpanded(id)
      loadExercises(id)
    }
  }

  async function clone(templateId: string) {
    setCloning(templateId)
    setError(null)
    const { data, error } = await supabase.rpc('clone_workout_template', { p_template_id: templateId })
    setCloning(null)
    if (error) {
      setError(error.message)
      return
    }
    if (data) {
      setCloned(prev => ({ ...prev, [templateId]: true }))
      setTimeout(() => setCloned(prev => ({ ...prev, [templateId]: false })), 2500)
    }
  }

  if (loading) return <Spinner />

  if (templates.length === 0) {
    return (
      <EmptyState
        icon={Layers}
        title="No templates yet"
        description="Bodybuilding workout templates haven't been loaded into your database."
      />
    )
  }

  return (
    <div className="space-y-5">
      {error && (
        <div className="rounded-lg bg-red-tier-bg border border-red-tier/30 text-red-tier px-3 py-2 text-sm">
          {error}
        </div>
      )}

      {grouped.map(([tier, list]) => {
        const locked = userTier
          ? (TIER_ORDINAL[tier] ?? 99) > (TIER_ORDINAL[userTier] ?? 0)
          : false
        return (
          <SectionCard
            key={tier}
            title={
              <span className="flex items-center gap-2">
                <span className="capitalize">{tier} hypertrophy</span>
                <span className="text-xs font-normal text-miami-text/60">
                  · {SPLIT_LABEL[list[0]?.split_type ?? ''] ?? '-'}
                </span>
                {locked && <span className="text-xs bg-miami-violet/15 text-miami-text/70 px-2 py-0.5 rounded-full">Above your tier</span>}
              </span>
            }
          >
            <div className="divide-y divide-white/10">
              {list.map(t => {
                const isOpen = expanded === t.id
                const ex = exercises[t.id]
                return (
                  <div key={t.id}>
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() => toggle(t.id)}
                      className="w-full text-left py-3.5 px-2 flex items-center gap-3 hover:bg-white/5 transition-colors rounded-lg"
                    >
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold text-miami-text">{cleanTemplateText(t.day_label ?? t.name)}</p>
                        {(isImportedTemplate(t.description) ? workoutMetadata(t, ex) : cleanDescription(t.description)) && (
                          <p className="text-xs text-miami-text/70 mt-1">{isImportedTemplate(t.description) ? workoutMetadata(t, ex) : cleanDescription(t.description)}</p>
                        )}
                      </div>
                      <span className="w-11 h-11 -my-2 inline-flex items-center justify-center shrink-0" aria-hidden="true">
                        <ChevronRight
                          size={18}
                          className={cn('text-miami-text/70 transition-transform', isOpen && 'rotate-90')}
                        />
                      </span>
                    </button>

                    {isOpen && (
                      <div className="bg-white/[0.03] px-3 py-4 mb-2 space-y-3 rounded-lg">
                        {!ex && <Spinner />}
                        {ex && ex.length === 0 && (
                          <p className="text-xs text-miami-text/60 italic">No exercises in this template.</p>
                        )}
                        {ex && ex.length > 0 && (
                          <ol className="space-y-3 text-sm">
                            {ex.map(e => (
                              <li key={e.id} className="flex items-start gap-2">
                                <span className="text-miami-text/60 font-medium w-5 shrink-0 tabular-nums">{e.position}.</span>
                                <ExerciseImageRow name={e.exercise_name} custom={e.technique_id ? isCustomExerciseId(e.technique_id) : false} className="flex-1">
                                <div className="flex-1 min-w-0">
                                  <p className="font-medium text-miami-text">{e.exercise_name}</p>
                                  <p className="text-xs text-miami-text/60">
                                    {e.sets ?? '?'} × {e.reps_min ?? '?'}-{e.reps_max ?? '?'}
                                    {e.rest_seconds_min && e.rest_seconds_max
                                      ? ` · ${e.rest_seconds_min}-${e.rest_seconds_max}s rest`
                                      : ''}
                                    {e.target_notes ? ` · ${cleanTemplateText(e.target_notes)}` : ''}
                                  </p>
                                </div>
                                </ExerciseImageRow>
                              </li>
                            ))}
                          </ol>
                        )}
                        <div className="pt-2 flex justify-end">
                          <button
                            onClick={() => clone(t.id)}
                            disabled={cloning === t.id || locked}
                            className={cn(
                              'flex items-center gap-1.5 min-h-[44px] text-sm font-semibold px-4 py-2 rounded-lg transition-colors',
                              locked
                                ? 'bg-white/5 text-miami-text/50 cursor-not-allowed'
                                : cloned[t.id]
                                ? 'bg-green-tier-bg text-green-tier'
                                : 'btn-primary',
                            )}
                          >
                            {locked
                              ? 'Tier locked'
                              : cloned[t.id]
                              ? (<><Check size={12} /> Added to My Workouts</>)
                              : cloning === t.id
                              ? 'Adding…'
                              : (<><Copy size={12} /> Add to My Workouts</>)
                            }
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </SectionCard>
        )
      })}
    </div>
  )
}

// ────────────────────────────────────────────────────────────────────────────
//  My Workouts - user-owned clones
// ────────────────────────────────────────────────────────────────────────────

function MyWorkoutsPanel({ userId, onBrowseTemplates }: { userId: string | undefined; onBrowseTemplates: () => void }) {
  const [items, setItems] = useState<WorkoutTemplate[]>([])
  const [loading, setLoading] = useState(true)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [exercises, setExercises] = useState<Record<string, WorkoutExercise[]>>({})
  // Logged-set totals per workout (sets and volume), so a logged session is not a bare name with a dash.
  const [logged, setLogged] = useState<Record<string, { sets: number; volumeLb: number }>>({})

  useEffect(() => {
    if (!userId) return
    let active = true
    setLoading(true)
    supabase
      .from('workouts')
      .select('id, sport, tier, name, description, day_label, split_type, source_program, notes, is_template')
      .eq('user_id', userId)
      .eq('is_template', false)
      .order('created_at', { ascending: false })
      .then(({ data }) => {
        if (!active) return
        setItems((data as WorkoutTemplate[]) ?? [])
        setLoading(false)
      })
    supabase
      .from('workout_sets')
      .select('workout_id, weight_kg, reps, is_warmup')
      .eq('user_id', userId)
      .then(({ data }) => {
        if (!active) return
        const agg: Record<string, { sets: number; volumeLb: number }> = {}
        for (const r of (data ?? []) as Array<{ workout_id: string | null; weight_kg: number | null; reps: number | null; is_warmup: boolean | null }>) {
          if (!r.workout_id || r.is_warmup) continue
          const a = agg[r.workout_id] ?? { sets: 0, volumeLb: 0 }
          a.sets += 1
          a.volumeLb += (Number(r.weight_kg ?? 0) / 0.453592) * Number(r.reps ?? 0)
          agg[r.workout_id] = a
        }
        setLogged(agg)
      })
    return () => { active = false }
  }, [userId])

  async function loadExercises(workoutId: string) {
    if (exercises[workoutId]) return
    const { data } = await supabase
      .from('workout_exercises')
      .select('id, workout_id, position, exercise_name, sets, reps_min, reps_max, rest_seconds_min, rest_seconds_max, target_notes, technique_id')
      .eq('workout_id', workoutId)
      .order('position')
    setExercises(prev => ({ ...prev, [workoutId]: (data as WorkoutExercise[]) ?? [] }))
  }

  function toggle(id: string) {
    if (expanded === id) { setExpanded(null) }
    else { setExpanded(id); loadExercises(id) }
  }

  // Group generated-program sessions together so a program reads as one block.
  const groups = useMemo(() => {
    const gen: WorkoutTemplate[] = []
    const other: WorkoutTemplate[] = []
    for (const w of items) {
      if ((w.source_program ?? '').startsWith('generated:')) gen.push(w)
      else other.push(w)
    }
    return { gen, other }
  }, [items])

  if (loading) return <Spinner />

  if (items.length === 0) {
    return (
      <EmptyState
        icon={Dumbbell}
        title="No workouts yet"
        description="Build a program or pick a template."
        action={
          <button onClick={onBrowseTemplates} className="btn-primary min-h-[44px] text-sm">
            <Plus size={14} className="inline mr-1" /> Browse templates
          </button>
        }
      />
    )
  }

  const renderCard = (w: WorkoutTemplate) => {
    const isOpen = expanded === w.id
    const ex = exercises[w.id]
    return (
      <div
        key={w.id}
        className={cn(
          'rounded-2xl border border-white/10 bg-miami-ink overflow-hidden transition-colors',
          isOpen && 'border-white/25',
        )}
      >
        <button
          type="button"
          aria-expanded={isOpen}
          onClick={() => toggle(w.id)}
          className="w-full text-left p-5 flex items-start justify-between gap-3 hover:bg-white/5 transition-colors"
        >
          <div className="flex-1 min-w-0">
            <p className="font-semibold text-miami-text text-sm">{cleanTemplateText(w.name)}</p>
            {(isImportedTemplate(w.description) ? workoutMetadata(w, ex) : cleanDescription(w.description)) && (
              <p className="text-xs text-miami-text/70 mt-1 line-clamp-2">
                {isImportedTemplate(w.description) ? workoutMetadata(w, ex) : cleanDescription(w.description)}
              </p>
            )}
            {logged[w.id] && (
              <p className="text-xs text-miami-text/60 mt-1 tabular-nums">
                {logged[w.id].sets} {logged[w.id].sets === 1 ? 'set' : 'sets'} · {Math.round(logged[w.id].volumeLb).toLocaleString()} lb volume
              </p>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {w.tier && <span className="text-xs capitalize text-miami-text/70">{w.tier}</span>}
            <ChevronRight size={16} className={cn('text-miami-text/60 transition-transform', isOpen && 'rotate-90')} />
          </div>
        </button>

        {isOpen && (
          <div className="bg-white/[0.03] px-5 pb-5 pt-4 space-y-3">
            {!ex && <Spinner />}
            {ex && ex.length === 0 && <p className="text-xs text-miami-text/60 italic">No exercises in this workout.</p>}
            {ex && ex.length > 0 && (
              <ol className="space-y-3 text-sm">
                {ex.map(e => (
                  <li key={e.id} className="flex items-start gap-2">
                    <span className="text-miami-text/60 font-medium w-5 shrink-0 tabular-nums">{e.position}.</span>
                    <ExerciseImageRow name={e.exercise_name} custom={e.technique_id ? isCustomExerciseId(e.technique_id) : false} className="flex-1">
                    <div className="flex-1 min-w-0">
                      <p className="font-medium text-miami-text">{e.exercise_name}</p>
                      <p className="text-xs text-miami-text/60">
                        {e.sets ?? '?'} × {e.reps_min ?? '?'}-{e.reps_max ?? '?'}
                        {e.rest_seconds_min && e.rest_seconds_max ? ` · ${e.rest_seconds_min}-${e.rest_seconds_max}s rest` : ''}
                        {e.target_notes ? ` · ${cleanTemplateText(e.target_notes)}` : ''}
                      </p>
                    </div>
                    </ExerciseImageRow>
                  </li>
                ))}
              </ol>
            )}
            <div className="pt-2 flex justify-end">
              <a
                href={`/dashboard/workout?w=${w.id}&name=${encodeURIComponent(cleanTemplateText(w.name) ?? w.name)}`}
                className="btn-primary flex items-center gap-1.5 min-h-[44px] text-sm"
              >
                <Dumbbell size={12} /> Log this workout
              </a>
            </div>
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="space-y-5">
      {groups.gen.length > 0 && (
        <div>
          <p className="text-xs font-bold uppercase tracking-wide text-miami-text/50 mb-2">Your generated program</p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">{groups.gen.map(renderCard)}</div>
        </div>
      )}
      {groups.other.length > 0 && (
        <div>
          {groups.gen.length > 0 && <p className="text-xs font-bold uppercase tracking-wide text-miami-text/50 mb-2">Other workouts</p>}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">{groups.other.map(renderCard)}</div>
        </div>
      )}
    </div>
  )
}

// ────────────────────────────────────────────────────────────────────────────
//  Exercise Library - unlocked_techniques_v filtered to BB techs at user's tier
// ────────────────────────────────────────────────────────────────────────────

const BB_CATEGORIES = ['Push', 'Pull', 'Lower', 'Core'] as const
type Category = typeof BB_CATEGORIES[number] | 'All'

const CUSTOM_MUSCLE_GROUPS = [
  'Chest', 'Back', 'Side Delts', 'Front Delts', 'Rear Delts', 'Traps',
  'Biceps', 'Triceps', 'Forearms', 'Quads', 'Hamstrings', 'Glutes', 'Calves', 'Abs',
] as const

function ExerciseLibraryPanel({
  assessment, needsTier, onTierPicked,
}: { assessment: Assessment | null; needsTier: boolean; onTierPicked: () => void }) {
  const { user } = useAuth()
  const [items, setItems] = useState<Array<UnlockedTechnique & { equipment?: string | null; isCustom?: boolean }>>([])
  const [loading, setLoading] = useState(true)
  const [cat, setCat] = useState<Category>('All')
  const [q, setQ] = useState('')
  const [readinessFilter, setReadinessFilter] = useState<ExerciseStatus | 'all'>('all')
  const [equipmentFilter, setEquipmentFilter] = useState<EquipmentType[]>(() => loadEquipmentProfile())
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [visibleCount, setVisibleCount] = useState(24)
  const [loadError, setLoadError] = useState(false)
  const [showLegend, setShowLegend] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [showCustomModal, setShowCustomModal] = useState(false)
  const [customName, setCustomName] = useState('')
  const [customMuscle, setCustomMuscle] = useState<string>('Chest')
  const [customEquip, setCustomEquip] = useState<EquipmentType>('machine')
  const [customNotes, setCustomNotes] = useState('')
  const [customSaving, setCustomSaving] = useState(false)

  const toggleEquipment = (eq: EquipmentType) => {
    setEquipmentFilter(prev => {
      const next = prev.includes(eq)
        ? (prev.length > 1 ? prev.filter(x => x !== eq) : prev)
        : [...prev, eq]
      saveEquipmentProfile(next)
      return next
    })
  }

  const handleCreateCustom = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!user?.id || !customName.trim() || customSaving) return
    setCustomSaving(true)
    try {
      const { row } = await createCustomExercise(user.id, {
        name: customName.trim(),
        muscle_group: customMuscle,
        equipment: customEquip,
        notes: customNotes.trim() || null,
      })
      const gen = customExerciseToGenExercise(row)
      setItems(prev => [{ ...(gen as unknown as UnlockedTechnique), sport: 'bodybuilding', equipment: row.equipment, isCustom: true }, ...prev])
      setCustomName('')
      setCustomNotes('')
      setShowCustomModal(false)
    } finally {
      setCustomSaving(false)
    }
  }

  const handleDeleteCustom = async (id: string) => {
    if (!user?.id) return
    await deleteCustomExercise(user.id, id)
    setItems(prev => prev.filter(it => it.id !== id))
  }

  useEffect(() => {
    let active = true
    setLoading(true)
    setLoadError(false)
    // unlocked_techniques_v is already filtered server-side by the user's
    // active_sport + active_bb_tier (see fix in PR #1).
    // We also pull *_min columns so we can compute traffic-light readiness
    // client-side using the user's assessment.
    Promise.all([
      supabase
        .from('unlocked_techniques_v')
        .select('id, code, name, category, subcategory, sport, tier, hip_er_min, hip_ir_min, hip_abd_min, hip_flex_min, shoulder_er_min, shoulder_flex_min, ankle_df_min, lumbar_flex_min, lumbar_ext_min, cervical_rot_min, cervical_lat_min, cervical_flex_min, cervical_ext_min, primary_muscle, secondary_muscles, stretch_emphasis, limiting_joint, rom_note')
        .eq('sport', 'bodybuilding')
        .order('category')
        .order('name'),
      user?.id ? listCustomExercises(user.id) : Promise.resolve([]),
    ]).then(([{ data, error }, customRows]) => {
      if (!active) return
      if (error) setLoadError(true)
      else {
        const customMapped = customRows.map(row => ({
          ...(customExerciseToGenExercise(row) as unknown as UnlockedTechnique),
          sport: 'bodybuilding',
          equipment: row.equipment,
          isCustom: true,
        }))
        setItems([...customMapped, ...((data as UnlockedTechnique[]) ?? [])])
      }
      setLoading(false)
    }, () => {
      if (!active) return
      setLoadError(true)
      setLoading(false)
    })
    return () => { active = false }
  }, [attempt, user?.id])

  useEffect(() => {
    setVisibleCount(24)
  }, [cat, q, readinessFilter, equipmentFilter])

  // Decorate items with their readiness pct (computed once when items or
  // assessment changes), then filter.
  const decorated = useMemo(
    () => items.map(it => ({ it, pct: computeReadiness(it, assessment), status: exerciseStatus(it, assessment) })),
    [items, assessment],
  )

  // Find a same-muscle substitution with a LOWER stretch demand (and ideally
  // no requirement on the limiting joint). This is the ROM differentiator:
  // when a lifter can't reach the stretch, route them to a movement that hits
  // the same muscle without the mobility tax.
  const findSubstitution = useMemo(() => {
    const stretchRank: Record<string, number> = { high: 3, medium: 2, low: 1 }
    return (target: UnlockedTechnique): UnlockedTechnique | null => {
      if (!target.primary_muscle) return null
      const targetStretch = stretchRank[target.stretch_emphasis ?? 'medium'] ?? 2
      const candidates = items
        .filter(c =>
          c.id !== target.id &&
          c.primary_muscle === target.primary_muscle &&
          // Lower stretch demand than the target
          (stretchRank[c.stretch_emphasis ?? 'medium'] ?? 2) < targetStretch &&
          // And readiness is green/neutral for the user
          isExerciseReady(c, assessment),
        )
        // Prefer the candidate that still keeps the most stretch (closest below)
        .sort((a, b) =>
          (stretchRank[b.stretch_emphasis ?? 'low'] ?? 1) - (stretchRank[a.stretch_emphasis ?? 'low'] ?? 1),
        )
      return candidates[0] ?? null
    }
  }, [items, assessment])

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return decorated.filter(({ it, status }) => {
      if (cat !== 'All' && it.category !== cat) return false
      if (needle && ![it.name, it.primary_muscle, it.category, it.subcategory].some(v => v?.toLowerCase().includes(needle))) return false
      if (readinessFilter !== 'all' && (status ?? 'unrated') !== readinessFilter) return false
      if (!matchesEquipmentFilter(it, equipmentFilter)) return false
      return true
    })
  }, [decorated, cat, q, readinessFilter, equipmentFilter])

  if (loading) return <div className="min-h-screen"><Spinner /></div>

  if (loadError) {
    return (
      <div role="alert">
        <EmptyState
          icon={AlertTriangle}
          title="Could not load exercises"
          description="Check your connection and try again."
          action={<button type="button" className="btn-primary min-h-[44px] text-sm" onClick={() => setAttempt(a => a + 1)}>Try again</button>}
        />
      </div>
    )
  }

  if (items.length === 0) {
    // Pack owner with no tier: pick it right here (replaces the "go to Settings" text).
    if (needsTier) return <BbTierPicker onPicked={onTierPicked} />
    return (
      <EmptyState
        icon={Sparkles}
        title="Set your tier to unlock exercises"
        description="Pick beginner, intermediate, or advanced in Settings to see your exercise library."
      />
    )
  }

  return (
    <div className="space-y-4">
      {/* Filters */}
      <div className="flex flex-col lg:flex-row lg:items-center gap-3">
        <div className="relative flex-1 min-w-0">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-miami-text/70" aria-hidden="true" />
          <input
            type="search"
            aria-label="Search exercises"
            value={q}
            onChange={e => setQ(e.target.value)}
            placeholder="Search exercises or muscles"
            className="w-full min-h-[44px] pl-10 pr-3 py-2 text-base sm:text-sm rounded-xl border border-white/15 focus:outline-none focus:border-white/40 transition-colors bg-miami-ink text-miami-text"
          />
        </div>
        <div className="grid grid-cols-5 gap-1 rounded-xl border border-white/10 bg-white/[0.03] p-1" role="group" aria-label="Exercise category">
          {(['All', ...BB_CATEGORIES] as Category[]).map(c => (
            <button
              key={c}
              type="button"
              aria-pressed={cat === c}
              onClick={() => setCat(c)}
              className={cn(
                'min-h-[44px] min-w-0 px-1 sm:px-3 text-sm font-medium rounded-lg transition-colors',
                cat === c ? 'bg-white/15 text-white' : 'text-miami-text/75 hover:bg-white/5 hover:text-white',
              )}
            >
              {c}
            </button>
          ))}
        </div>
      </div>

      {/* Equipment profile filters + Custom exercise button */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Equipment filter">
          {EQUIPMENT_TYPES.map(eq => (
            <button
              key={eq}
              type="button"
              aria-pressed={equipmentFilter.includes(eq)}
              onClick={() => toggleEquipment(eq)}
              className={cn(
                'min-h-[38px] px-3 rounded-lg border text-xs font-medium transition-colors',
                equipmentFilter.includes(eq)
                  ? 'bg-white/15 border-white/35 text-white'
                  : 'border-white/10 text-miami-text/70 hover:bg-white/5 hover:text-white',
              )}
            >
              {EQUIPMENT_LABELS[eq]}
            </button>
          ))}
        </div>
        {user?.id && (
          <button
            type="button"
            onClick={() => setShowCustomModal(true)}
            className="btn-secondary min-h-[38px] text-xs inline-flex items-center gap-1.5"
          >
            <Plus size={14} /> Custom exercise
          </button>
        )}
      </div>

      <div>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1 min-w-0">
            <p className="text-sm text-miami-text/75 whitespace-nowrap" aria-live="polite">
              {filtered.length} {filtered.length === 1 ? 'exercise' : 'exercises'}
            </p>
            <button type="button" aria-expanded={showLegend} aria-controls="readiness-legend" aria-label="What these readiness labels mean" title="What these readiness labels mean" onClick={() => setShowLegend(v => !v)} className="inline-flex items-center justify-center gap-2 min-h-[44px] min-w-[44px] text-sm text-miami-text/75 hover:text-white cursor-pointer">
              <span className="w-5 h-5 rounded-full border border-white/25 inline-flex items-center justify-center text-xs" aria-hidden="true">?</span>
              <span className="hidden sm:inline">What these mean</span>
            </button>
          </div>
          <select
            aria-label="Readiness"
            value={readinessFilter}
            onChange={e => setReadinessFilter(e.target.value as ExerciseStatus | 'all')}
            className="min-h-[44px] rounded-xl border border-white/15 px-3 text-sm text-miami-text"
          >
            <option value="all">Readiness: All</option>
            <option value="ready">Ready</option>
            <option value="developing">Developing</option>
            <option value="at_risk">At Risk</option>
            <option value="unrated">Unrated</option>
          </select>
        </div>
        {showLegend && (
        <ul id="readiness-legend" className="grid grid-cols-1 sm:grid-cols-2 gap-2 py-3 text-sm text-miami-text/80">
          <li><span className="font-semibold text-emerald-300">Ready</span>: 100% of the required range, or no mobility minimum</li>
          <li><span className="font-semibold text-amber-300">Developing</span>: 90-99% of the required range</li>
          <li><span className="font-semibold text-red-300">At Risk</span>: below 90% of the required range</li>
          <li><span className="font-semibold text-slate-300">Unrated</span>: a required joint was not measured</li>
        </ul>
        )}
      </div>
      {!assessment && (
        <p className="text-sm text-amber-300">Complete your assessment to see exercise readiness.</p>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5 items-start">
        {filtered.slice(0, visibleCount).map(({ it, pct, status }) => {
          const stretch = it.stretch_emphasis ? STRETCH_LABEL[it.stretch_emphasis] : null
          const isRed = status === 'at_risk' || isExerciseAtRisk(pct)
          const isExpanded = expandedId === it.id
          const sub = isRed && isExpanded ? findSubstitution(it) : null
          const limiting = it.limiting_joint
          const jointLabel = limiting ? (JOINT_LABEL[limiting] ?? limiting) : null
          const displayStatus: ExerciseStatus = status ?? 'unrated'
          const metadata = uniqueMetadata([it.primary_muscle, it.category, it.subcategory])
          const detailId = 'exercise-detail-' + it.id
          return (
            <div
              key={it.id}
              data-testid="exercise-card"
              className="rounded-xl bg-miami-ink border border-white/10 min-w-0"
            >
              {isExpanded && <ExerciseImage name={it.name} custom={isCustomExerciseId(it.id)} variant="card" />}
              <button
                type="button"
                aria-expanded={isExpanded}
                aria-controls={isExpanded ? detailId : undefined}
                aria-label={(isExpanded ? 'Hide details for ' : 'Show details for ') + it.name}
                onClick={() => setExpandedId(isExpanded ? null : it.id)}
                className="block w-full min-h-[44px] text-left p-0 rounded-xl hover:bg-white/[0.03] transition-colors"
              >
                {!isExpanded && <ExerciseImage name={it.name} custom={isCustomExerciseId(it.id)} variant="card" />}
                <span className="block px-4 py-3.5">
                <span className="flex items-start justify-between gap-3">
                  <span className="text-sm font-semibold text-miami-text leading-snug min-w-0">{it.name}</span>
                  <span
                    className={cn('text-xs font-medium px-2 py-0.5 rounded-md shrink-0 whitespace-nowrap', STATUS_BADGE[displayStatus])}
                    data-readiness-status={status ?? 'unrated'}
                  >
                    {exerciseStatusLabel(displayStatus)}
                  </span>
                </span>
                <span className="flex items-center justify-between gap-2 mt-1.5">
                  <span className="text-xs text-miami-text/70 min-w-0">
                    {metadata.join(' · ')}
                    {isRed && <span className="text-red-300"> · Reduced stretch stimulus</span>}
                  </span>
                  <ChevronRight size={15} aria-hidden="true" className={cn('shrink-0 text-miami-text/70 transition-transform', isExpanded && 'rotate-90')} />
                </span>
                </span>
              </button>

              {isExpanded && (
                <div id={detailId} className="mx-4 pb-4 pt-3 border-t border-white/10 space-y-3 text-sm text-miami-text/80 leading-relaxed">
                  {isCustomExerciseId(it.id) && (
                    <div className="flex items-center justify-between gap-2 text-xs text-miami-text/70">
                      <span>Custom exercise ({it.equipment ?? 'machine'})</span>
                      <button
                        type="button"
                        onClick={() => handleDeleteCustom(it.id)}
                        className="inline-flex items-center gap-1 text-red-300 hover:text-red-200 min-h-[36px] px-2"
                      >
                        <Trash2 size={12} /> Delete
                      </button>
                    </div>
                  )}
                  <p>
                    {pct != null
                      ? 'Readiness: ' + pct + '%'
                      : displayStatus === 'ready'
                        ? 'No mobility minimum for this exercise.'
                        : 'Not measured: a required joint has no measurement.'}
                    {stretch ? ' · ' + stretch : ''}
                  </p>
                  {displayStatus === 'unrated' && (
                    <a href={BASE_ASSESSMENT_HREF} className="inline-flex items-center min-h-[44px] underline underline-offset-4 text-miami-text">
                      Update your assessment
                    </a>
                  )}
                  {isRed && (
                    <>
                      <p>
                        Your{jointLabel ? ' ' + jointLabel : ' mobility'} limits the bottom of <span className="font-semibold text-miami-text">{it.name}</span>.
                      </p>
                      {sub ? (
                        <p className="flex items-center gap-3 text-emerald-300">
                          <ExerciseImage name={sub.name} custom={isCustomExerciseId(sub.id)} />
                          <span><span className="font-semibold">Swap to:</span> {sub.name}, which targets the same muscle{it.primary_muscle ? ' (' + it.primary_muscle + ')' : ''}.</span>
                        </p>
                      ) : (
                        <p className="flex items-start gap-1.5 text-miami-text/75">
                          <ArrowRightLeft size={14} className="mt-1 shrink-0" aria-hidden="true" />
                          <span>Use a comfortable range or choose another exercise for the same muscle.</span>
                        </p>
                      )}
                    </>
                  )}
                  {it.rom_note && <p>{it.rom_note}</p>}
                </div>
              )}
            </div>
          )
        })}
      </div>

      {filtered.length > visibleCount && (
        <div className="flex flex-col items-center gap-2 pt-3">
          <p className="text-xs text-miami-text/70">Showing {visibleCount} of {filtered.length}</p>
          <button
            type="button"
            onClick={() => setVisibleCount(n => n + 24)}
            className="btn-secondary w-full sm:w-auto"
          >
            Show more exercises
          </button>
        </div>
      )}

      {showCustomModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-6" onClick={() => setShowCustomModal(false)}>
          <form
            onSubmit={handleCreateCustom}
            onClick={e => e.stopPropagation()}
            className="bg-miami-ink border border-white/15 rounded-t-2xl sm:rounded-2xl w-full max-w-md p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-base text-miami-text">Add custom exercise</h3>
              <button type="button" onClick={() => setShowCustomModal(false)} aria-label="Close" className="w-10 h-10 inline-flex items-center justify-center rounded-lg text-miami-text/70 hover:text-white">
                <X size={16} />
              </button>
            </div>
            <p className="text-xs text-miami-text/70">
              Custom exercises default to Ready isolation and appear in your Workout Logger and Program Generator.
            </p>
            <div>
              <label htmlFor="custom-ex-name" className="block text-xs font-medium text-miami-text/80 mb-1">Exercise name</label>
              <input
                id="custom-ex-name"
                required
                value={customName}
                onChange={e => setCustomName(e.target.value)}
                placeholder="e.g., Pendulum Squat or Cable Y-Raise"
                className="w-full min-h-[44px] rounded-xl bg-miami-bg border border-white/15 px-3 text-sm text-miami-text outline-none focus:border-white/40"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="custom-ex-muscle" className="block text-xs font-medium text-miami-text/80 mb-1">Muscle group</label>
                <select
                  id="custom-ex-muscle"
                  value={customMuscle}
                  onChange={e => setCustomMuscle(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl bg-miami-bg border border-white/15 px-3 text-sm text-miami-text outline-none"
                >
                  {CUSTOM_MUSCLE_GROUPS.map(m => <option key={m} value={m}>{m}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="custom-ex-equip" className="block text-xs font-medium text-miami-text/80 mb-1">Equipment</label>
                <select
                  id="custom-ex-equip"
                  value={customEquip}
                  onChange={e => setCustomEquip(e.target.value as EquipmentType)}
                  className="w-full min-h-[44px] rounded-xl bg-miami-bg border border-white/15 px-3 text-sm text-miami-text outline-none"
                >
                  {EQUIPMENT_TYPES.map(eq => <option key={eq} value={eq}>{EQUIPMENT_LABELS[eq]}</option>)}
                </select>
              </div>
            </div>
            <div>
              <label htmlFor="custom-ex-notes" className="block text-xs font-medium text-miami-text/80 mb-1">Setup cue or note (optional)</label>
              <input
                id="custom-ex-notes"
                value={customNotes}
                onChange={e => setCustomNotes(e.target.value)}
                placeholder="e.g., Seat pin 4, control the eccentric"
                className="w-full min-h-[44px] rounded-xl bg-miami-bg border border-white/15 px-3 text-sm text-miami-text outline-none focus:border-white/40"
              />
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setShowCustomModal(false)} className="btn-secondary min-h-[44px]">Cancel</button>
              <button type="submit" disabled={customSaving || !customName.trim()} className="btn-primary min-h-[44px] disabled:opacity-50">
                {customSaving ? 'Saving...' : 'Save exercise'}
              </button>
            </div>
          </form>
        </div>
      )}

      {filtered.length === 0 && (
        <EmptyState
          icon={Search}
          title="No exercises match your filters"
          description="Try another search or clear your filters."
          action={
            <button
              type="button"
              className="btn-secondary"
              onClick={() => { setQ(''); setCat('All'); setReadinessFilter('all'); setEquipmentFilter([...EQUIPMENT_TYPES]); saveEquipmentProfile([...EQUIPMENT_TYPES]) }}
            >
              Clear filters
            </button>
          }
        />
      )}
    </div>
  )
}

// ────────────────────────────────────────────────────────────────────────────
//  Volume panel - weekly sets/muscle vs MEV/MAV/MRV landmarks
//  This is the #1 unmet need in hypertrophy apps (per research): per-muscle
//  weekly volume tracked against scientific landmarks.
// ────────────────────────────────────────────────────────────────────────────

interface VolumeLandmark {
  muscle: string
  mv: number
  mev: number
  mav_low: number
  mav_high: number
  mrv: number
}

type VolumeMode = 'logged' | 'planned'

function VolumePanel() {
  const [landmarks, setLandmarks] = useState<VolumeLandmark[]>([])
  const [volume, setVolume] = useState<Record<string, number>>({})
  const [loading, setLoading] = useState(true)
  const [days, setDays] = useState(7)
  const [mode, setMode] = useState<VolumeMode>('logged')

  return (
    <div className="space-y-4">
      <VolumeBoard
        landmarks={landmarks} setLandmarks={setLandmarks}
        volume={volume} setVolume={setVolume}
        loading={loading} setLoading={setLoading}
        days={days} setDays={setDays}
        mode={mode} setMode={setMode}
      />
    </div>
  )
}

// ────────────────────────────────────────────────────────────────────────────
//  Mesocycle builder (light v1) - progressive volume → deload, autoregulated
// ────────────────────────────────────────────────────────────────────────────

interface Mesocycle {
  id: string
  name: string
  weeks: number
  current_week: number
  status: string
  created_at: string
}

// Weekly target as % of your MAV range - ramp volume, then deload on the final week.
function weekPlan(week: number, weeks: number): { rir: string; volume: string; note: string; deload: boolean } {
  const isDeload = week === weeks
  if (isDeload) return { rir: '4-5', volume: '~50%', note: 'Deload: halve sets, keep the bar moving', deload: true }
  const progress = (week - 1) / Math.max(1, weeks - 1) // 0 .. 1 across accumulation
  if (progress < 0.34) return { rir: '3-4', volume: 'MEV → low MAV', note: 'Accumulation: add 1-2 sets/muscle from last week', deload: false }
  if (progress < 0.67) return { rir: '2-3', volume: 'mid MAV', note: 'Build: push sets toward your MAV ceiling', deload: false }
  return { rir: '1-2', volume: 'high MAV → MRV', note: 'Overreach: near MRV, RIR 1-2, then deload next', deload: false }
}

function MesocycleCard() {
  const [meso, setMeso] = useState<Mesocycle | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [weeks, setWeeks] = useState(5)
  const [name, setName] = useState('')

  useEffect(() => {
    let active = true
    ;(async () => {
      const { data } = await supabase
        .from('mesocycles')
        .select('id, name, weeks, current_week, status, created_at')
        .eq('status', 'active')
        .order('created_at', { ascending: false })
        .limit(1)
      if (!active) return
      setMeso((data?.[0] as Mesocycle) ?? null)
      setLoading(false)
    })()
    return () => { active = false }
  }, [])

  async function start() {
    setBusy(true)
    const { data: u } = await supabase.auth.getUser()
    // Only one active block at a time - retire any prior active mesocycle first.
    await supabase.from('mesocycles').update({ status: 'complete' }).eq('user_id', u.user?.id).eq('status', 'active')
    const { data, error } = await supabase
      .from('mesocycles')
      .insert({
        user_id: u.user?.id,
        name: name.trim() || `${weeks}-Week Hypertrophy Block`,
        sport: 'bodybuilding',
        weeks,
        current_week: 1,
        status: 'active',
      })
      .select('id, name, weeks, current_week, status, created_at')
      .single()
    setBusy(false)
    if (!error && data) setMeso(data as Mesocycle)
  }

  async function advance(dir: 1 | -1) {
    if (!meso) return
    const next = Math.min(meso.weeks, Math.max(1, meso.current_week + dir))
    setMeso({ ...meso, current_week: next })
    await supabase.from('mesocycles').update({ current_week: next }).eq('id', meso.id)
  }

  async function complete() {
    if (!meso) return
    setBusy(true)
    await supabase.from('mesocycles').update({ status: 'complete' }).eq('id', meso.id)
    setMeso(null)
    setBusy(false)
  }

  if (loading) return null

  if (!meso) {
    return (
      <SectionCard title={<span className="flex items-center gap-2"><Activity size={16} className="text-miami-text/75" aria-hidden="true" /> Start a mesocycle</span>}>
        <p className="text-sm text-miami-text/75 mb-5 leading-relaxed">
          Build weekly sets over several weeks, finish each set closer to failure, and deload in the final week.
        </p>

        <label htmlFor="mesocycle-name" className="block text-sm font-medium text-miami-text/80 mb-2">Block name (optional)</label>
        <input
          id="mesocycle-name"
          value={name}
          onChange={e => setName(e.target.value)}
          placeholder={`${weeks}-Week Hypertrophy Block`}
          className="w-full min-h-[44px] border rounded-lg px-3 py-2 mb-5"
        />

        <div className="flex flex-wrap items-center gap-2">
          <span className="w-full sm:w-auto text-sm text-miami-text/75">Length</span>
          {[3, 4, 5, 6, 8].map(w => (
            <button
              key={w}
              type="button"
              aria-pressed={weeks === w}
              onClick={() => setWeeks(w)}
              className={cn(
                'min-h-[44px] min-w-[44px] text-sm font-medium px-3 rounded-lg border transition-colors',
                weeks === w ? 'bg-white/15 border-white/30 text-white' : 'bg-transparent border-white/10 text-miami-text/80 hover:bg-white/5',
              )}
            >
              {w} wk
            </button>
          ))}
          <button
            onClick={start}
            disabled={busy}
            className="btn-primary w-full sm:w-auto sm:ml-auto mt-2 sm:mt-0 min-h-[44px] text-sm"
          >
            {busy ? 'Starting…' : 'Start block'}
          </button>
        </div>
        <p className="text-sm text-miami-text/70 mt-4">The last week is always a deload at about half the volume. A {weeks}-week block = {weeks - 1} working weeks + 1 deload.</p>
      </SectionCard>
    )
  }

  const plan = weekPlan(meso.current_week, meso.weeks)
  return (
    <SectionCard
      title={
        <span className="flex items-center gap-2">
          <Activity size={16} className="text-miami-text/75" aria-hidden="true" /> {meso.name}
          <span className="text-xs font-normal text-miami-text/60">· Week {meso.current_week} of {meso.weeks}</span>
        </span>
      }
    >
      {/* Week dots */}
      <div className="flex items-center gap-1.5 mb-3">
        {Array.from({ length: meso.weeks }).map((_, i) => {
          const wk = i + 1
          const isDeload = wk === meso.weeks
          return (
            <div
              key={wk}
              className={cn(
                'flex-1 h-2 rounded-full',
                wk < meso.current_week ? 'bg-emerald-400/70'
                : wk === meso.current_week ? (isDeload ? 'bg-amber-300' : 'bg-miami-text')
                : isDeload ? 'bg-amber-300/25' : 'bg-white/10',
              )}
              title={isDeload ? `Week ${wk} · Deload` : `Week ${wk}`}
            />
          )
        })}
      </div>

      <div className={cn(
        'rounded-lg px-3 py-2 mb-3 border',
        plan.deload ? 'bg-amber-400/10 border-amber-300/20' : 'bg-white/[0.03] border-white/10',
      )}>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
          <span className="text-miami-text/60">Target RIR <span className="font-bold text-miami-text">{plan.rir}</span></span>
          <span className="text-miami-text/60">Volume <span className="font-bold text-miami-text">{plan.volume}</span></span>
        </div>
        <p className={cn('text-xs mt-1 font-medium', plan.deload ? 'text-amber-300' : 'text-miami-text/80')}>{plan.note}</p>
      </div>

      <div className="flex items-center gap-2">
        <button
          onClick={() => advance(-1)}
          disabled={meso.current_week <= 1}
          className="btn-secondary disabled:opacity-40"
        >
          ← Prev week
        </button>
        {meso.current_week < meso.weeks ? (
          <button
            onClick={() => advance(1)}
            className="btn-primary min-h-[44px] text-sm"
          >
            Next week →
          </button>
        ) : (
          <button
            onClick={complete}
            disabled={busy}
            className="btn-primary min-h-[44px] text-sm"
          >
            {busy ? 'Finishing…' : 'Complete block'}
          </button>
        )}
        <button
          onClick={complete}
          className="ml-auto min-h-[44px] px-2 text-sm text-miami-text/70 hover:text-red-300"
        >
          End early
        </button>
      </div>
    </SectionCard>
  )
}

// Mesocycle tab content: the block manager + a short explainer of how the
// phases drive RIR and volume across the program.
function MesocyclePanel() {
  const phases = [
    ['Early weeks', 'Leave 3-4 reps in reserve. Add 1-2 sets per muscle each week.'],
    ['Middle weeks', 'Leave 2-3 reps in reserve. Build toward your target weekly sets.'],
    ['Late weeks', 'Leave 1-2 reps in reserve. This is the hardest phase before the deload.'],
    ['Final week', 'Leave 4-5 reps in reserve and cut volume by about half.'],
  ]
  return (
    <div className="space-y-4">
      <MesocycleCard />
      <details className="disclosure rounded-2xl border border-white/10 bg-miami-ink px-5">
        <summary className="min-h-[52px] flex items-center justify-between gap-3 cursor-pointer text-sm font-semibold text-miami-text">
          How your block progresses
          <ChevronRight size={16} className="disclosure-chevron shrink-0" aria-hidden="true" />
        </summary>
        <div className="pb-5 space-y-4 text-sm text-miami-text/80">
          <dl className="divide-y divide-white/10">
            {phases.map(([name, text]) => (
              <div key={name} className="py-3 sm:grid sm:grid-cols-[8rem_1fr] sm:gap-4">
                <dt className="font-semibold text-miami-text">{name}</dt>
                <dd>{text}</dd>
              </div>
            ))}
          </dl>
          <p className="text-miami-text/70">When you log a workout, the target reps in reserve (RIR) are filled in from your current week.</p>
        </div>
      </details>
    </div>
  )
}

function VolumeBoard({
  landmarks, setLandmarks, volume, setVolume, loading, setLoading, days, setDays, mode, setMode,
}: {
  landmarks: VolumeLandmark[]; setLandmarks: (v: VolumeLandmark[]) => void
  volume: Record<string, number>; setVolume: (v: Record<string, number>) => void
  loading: boolean; setLoading: (v: boolean) => void
  days: number; setDays: (v: number) => void
  mode: VolumeMode; setMode: (v: VolumeMode) => void
}) {
  const { user } = useAuth()
  const [tunedMap, setTunedMap] = useState<Record<string, TunedVolumeLandmark>>({})

  useEffect(() => {
    let active = true
    setLoading(true)
    ;(async () => {
      const [{ data: lm }, volRes, recentFb] = await Promise.all([
        supabase.from('muscle_volume_landmarks').select('muscle, mv, mev, mav_low, mav_high, mrv'),
        mode === 'planned'
          ? supabase.rpc('program_planned_volume', { p_program: null })
          : supabase.rpc('weekly_muscle_volume', { p_days: days }),
        user?.id ? listRecentSessionFeedback(user.id, 14) : Promise.resolve([]),
      ])
      if (!active) return
      const baseLm = (lm as VolumeLandmark[]) ?? []
      const tuned = tuneVolumeLandmarks(baseLm, recentFb)
      const nextTunedMap: Record<string, TunedVolumeLandmark> = {}
      for (const t of tuned) nextTunedMap[t.muscle] = t
      setTunedMap(nextTunedMap)
      setLandmarks(tuned)
      const map: Record<string, number> = {}
      const setsKey = mode === 'planned' ? 'planned_sets' : 'working_sets'
      for (const row of (volRes.data as Record<string, unknown>[]) ?? []) {
        map[row.muscle as string] = Number(row[setsKey])
      }
      setVolume(map)
      setLoading(false)
    })()
    return () => { active = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [days, mode, user?.id])

  const rows = useMemo(() => {
    return [...landmarks]
      .map(lm => ({ lm, sets: volume[lm.muscle] ?? 0 }))
      .sort((a, b) => b.sets - a.sets || a.lm.muscle.localeCompare(b.lm.muscle))
  }, [landmarks, volume])

  const totalSets = useMemo(() => Object.values(volume).reduce((s, v) => s + v, 0), [volume])

  if (loading) return <Spinner />

  return (
    <div className="space-y-4">
      {/* Logged vs Planned toggle */}
      <div className="flex items-center gap-1 p-1 rounded-xl border border-white/10 bg-white/[0.03] w-fit" role="group" aria-label="Volume view">
        {(['logged', 'planned'] as VolumeMode[]).map(m => (
          <button
            key={m}
            type="button"
            aria-pressed={mode === m}
            onClick={() => setMode(m)}
            className={cn(
              'min-h-[44px] text-sm font-medium px-4 rounded-lg transition-colors capitalize',
              mode === m ? 'bg-white/15 text-white' : 'text-miami-text/75 hover:text-white',
            )}
          >
            {m === 'logged' ? 'Logged' : 'Planned (program)'}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-miami-text/70">
          <span className="font-bold text-miami-text">{totalSets}</span>{' '}
          {mode === 'planned' ? 'planned sets/week in your program' : `working sets in the last ${days} days`}
        </p>
        {mode === 'logged' && (
          <div className="flex items-center gap-1">
            {[7, 14].map(d => (
              <button
                key={d}
                type="button"
                aria-pressed={days === d}
                onClick={() => setDays(d)}
                className={cn(
                  'min-h-[44px] text-sm font-medium px-3 rounded-lg border transition-colors',
                  days === d ? 'bg-white/15 border-white/30 text-white' : 'border-white/10 text-miami-text/75 hover:bg-white/5',
                )}
              >
                {d} days
              </button>
            ))}
          </div>
        )}
      </div>

      {totalSets === 0 ? (
        mode === 'logged' ? (
          <EmptyState
            icon={BarChart3}
            title="No sets logged yet."
            description="Log a workout to see your weekly sets per muscle."
            action={<a href="/dashboard/workout" className="btn-primary inline-flex items-center justify-center min-h-[44px] text-sm">Log Workout</a>}
          />
        ) : (
          <EmptyState
            icon={BarChart3}
            title="No planned program yet"
            description="Generate a program to see your planned weekly sets per muscle."
            action={<a href="/dashboard/my-game" className="btn-primary inline-flex items-center justify-center min-h-[44px] text-sm">Generate a program</a>}
          />
        )
      ) : (
        <>
      {/* Legend */}
      <VolumeLegend />

      <SectionCard>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-x-8 gap-y-6">
          {rows.map(({ lm, sets }) => {
            const c = classifyVolume(sets, lm)
            // Scale the bar to MRV (with a little headroom).
            const scaleMax = Math.max(lm.mrv * 1.1, sets)
            const pct = scaleMax > 0 ? Math.min(100, (sets / scaleMax) * 100) : 0
            const mevPct = scaleMax > 0 ? (lm.mev / scaleMax) * 100 : 0
            const mavLowPct = scaleMax > 0 ? (lm.mav_low / scaleMax) * 100 : 0
            const mavHighPct = scaleMax > 0 ? (lm.mav_high / scaleMax) * 100 : 0
            const mrvPct = scaleMax > 0 ? (lm.mrv / scaleMax) * 100 : 0
            return (
              <div key={lm.muscle} className="min-w-0">
                <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-sm mb-2">
                  <span className="font-semibold text-miami-text">
                      {lm.muscle}
                      {tunedMap[lm.muscle]?.reason && (
                        <span className="ml-2 text-xs font-normal text-miami-text/65">({tunedMap[lm.muscle].reason})</span>
                      )}
                    </span>
                  <span className="tabular-nums">
                    <span className="font-bold text-miami-text">{sets}</span>
                    <span className="text-miami-text/70"> / {lm.mav_low}-{lm.mav_high} sets</span>
                    <span className={cn('ml-2 font-semibold', c.cls)}>{c.label}</span>
                  </span>
                </div>
                <div className="relative h-3 rounded-full bg-miami-bg overflow-hidden">
                  {/* MAV productive band shading */}
                  <div
                    className="absolute inset-y-0 bg-green-tier/10"
                    style={{ left: `${mavLowPct}%`, width: `${Math.max(0, mavHighPct - mavLowPct)}%` }}
                  />
                  {/* Actual volume fill */}
                  <div className={cn('absolute inset-y-0 left-0 rounded-full', c.bar)} style={{ width: `${pct}%` }} />
                  {/* Landmark tick marks */}
                  {[mevPct, mavLowPct, mavHighPct, mrvPct].map((p, i) => (
                    <div key={i} className="absolute inset-y-0 w-px bg-miami-text/30" style={{ left: `${p}%` }} />
                  ))}
                </div>
                <div className="flex justify-between gap-1 text-[11px] text-miami-text/70 mt-1.5 tabular-nums">
                  <span>MV {lm.mv}</span>
                  <span>MEV {lm.mev}</span>
                  <span>MAV {lm.mav_low}-{lm.mav_high}</span>
                  <span>MRV {lm.mrv}</span>
                </div>
              </div>
            )
          })}
        </div>
      </SectionCard>
        </>
      )}
    </div>
  )
}
