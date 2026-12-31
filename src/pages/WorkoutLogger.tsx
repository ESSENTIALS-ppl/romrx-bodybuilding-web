import { bbPlanJoints } from '../lib/bbPlanJoints'
import { ExerciseImage, ExerciseImageRow } from '../components/ExerciseImage'
import { DisclosureChevron } from '../components/DisclosureChevron'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useAuth } from '../hooks/useAuth'
import { useProfile } from '../hooks/useProfile'
import { cleanTemplateText } from '../lib/templateDisplay'
import { workoutSetSync } from '../lib/workoutSetSync'
import { newLocalId, type QueuedSet } from '../lib/offlineSetQueue'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { localDateISO, localShortDate } from '../lib/dates'
import { PageHeader } from '../components/PageHeader'
import { BbReadinessCheckin } from '../components/BbReadinessCheckin'
import { BbReadinessGaugeCard } from '../components/BbReadinessGaugeCard'
import { createReadinessStorageAdapter } from '../lib/unifiedReadiness'
import { SectionCard } from '../components/SectionCard'
import { Spinner } from '../components/Spinner'
import {
  Plus, Check, Trash2, Timer, Calculator, ChevronRight, TrendingUp,
  ArrowRightLeft, Volume2, VolumeX, Clock, StickyNote, X, Sparkles,
} from 'lucide-react'
import { cn } from '../lib/utils'
import { exerciseStatusLabel, type ExerciseStatus } from '../lib/readiness'
import type { GenExercise } from '../lib/programGenerator'
import {
  computeProgressionTarget,
  customExerciseToGenExercise,
  defaultRestSeconds,
  formatElapsedClock,
  isCustomExerciseId,
  loadChimeMuted,
  loadExerciseRestOverrides,
  playRestChime,
  previousSetForIndex,
  rankSwapAlternatives,
  saveChimeMuted,
  saveExerciseRestOverride,
  type ExerciseHistoryEntry,
} from '../lib/bbTop10'
import {
  listCustomExercises,
  loadAllPinnedExerciseNotes,
  savePinnedExerciseNote,
  saveSessionFeedbackBatch,
} from '../lib/bbSupabaseExtras'

// ---------------------------------------------------------------------------
//  Types
// ---------------------------------------------------------------------------

interface Exercise extends GenExercise {
  equipment?: string | null
  isCustom?: boolean
}

type SetType = 'straight' | 'superset' | 'dropset' | 'myorep'

interface LoggedSet {
  id?: string
  set_index: number
  weight_kg: number | null
  reps: number | null
  rpe: number | null
  rir: number | null
  set_type: SetType
  is_warmup: boolean
  notes: string
  saved: boolean
  pending?: boolean
  queueId?: string
  pr?: boolean
  e1rm?: number | null
}

const SET_TYPE_ORDER: SetType[] = ['straight', 'superset', 'dropset', 'myorep']
const SET_TYPE_META: Record<SetType, { label: string; short: string; cls: string }> = {
  straight: { label: 'Straight set', short: '-',  cls: 'bg-miami-violet/15 text-miami-text/50' },
  superset: { label: 'Superset',     short: 'SS', cls: 'bg-miami/20 text-miami' },
  dropset:  { label: 'Drop set',     short: 'DS', cls: 'bg-yellow-tier-bg text-yellow-tier' },
  myorep:   { label: 'Myo-reps',     short: 'MR', cls: 'bg-miami-violet/25 text-miami-violet' },
}

const STATUS_BADGE: Record<ExerciseStatus, string> = {
  ready:      'bg-emerald-500/15 text-emerald-300',
  developing: 'bg-amber-500/15 text-amber-300',
  at_risk:    'bg-red-500/15 text-red-300',
  unrated:    'bg-white/10 text-miami-text/75',
}

const REST_PRESETS = [60, 90, 120, 180, 240] as const

interface ExerciseBlock {
  exercise: Exercise
  sets: LoggedSet[]
  history?: ExerciseHistoryEntry[]
}

function emptyExerciseMeta(base: { id: string; name: string; code: string; subcategory: string | null }): Exercise {
  return {
    ...base,
    category: null,
    tier: null,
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
    primary_muscle: base.subcategory,
    secondary_muscles: null,
    stretch_emphasis: null,
    limiting_joint: null,
    rom_note: null,
  }
}

// ---------------------------------------------------------------------------
//  Plate calculator (per side)
// ---------------------------------------------------------------------------

const KG_PLATES = [25, 20, 15, 10, 5, 2.5, 1.25, 0.5]
const LB_PLATES = [45, 35, 25, 10, 5, 2.5]

function platesForSide(targetKg: number, unit: 'kg' | 'lb'): { plate: number; count: number }[] {
  if (!targetKg || targetKg <= 0) return []
  const barKg = unit === 'kg' ? 20 : 20.4
  const perSideKg = (targetKg - barKg) / 2
  if (perSideKg <= 0) return []

  const plates = unit === 'kg' ? KG_PLATES : LB_PLATES.map(p => p * 0.453592)
  const labels = unit === 'kg' ? KG_PLATES : LB_PLATES

  let remaining = perSideKg
  const out: { plate: number; count: number }[] = []
  for (let i = 0; i < plates.length; i++) {
    let count = 0
    while (remaining >= plates[i] - 0.01) {
      remaining -= plates[i]
      count++
    }
    if (count > 0) out.push({ plate: labels[i], count })
  }
  return out
}

// ---------------------------------------------------------------------------
//  Rest Timer with Optional Web Audio Chime
// ---------------------------------------------------------------------------

function RestTimer({
  seconds,
  label,
  muted,
  onToggleMute,
  onDone,
}: {
  seconds: number
  label: string
  muted: boolean
  onToggleMute: () => void
  onDone: () => void
}) {
  const [total, setTotal] = useState(seconds)
  const [remaining, setRemaining] = useState(seconds)

  useEffect(() => {
    setTotal(seconds)
    setRemaining(seconds)
  }, [seconds])

  useEffect(() => {
    if (remaining <= 0) {
      if (!muted) playRestChime()
      onDone()
      return
    }
    const t = setTimeout(() => setRemaining(r => r - 1), 1000)
    return () => clearTimeout(t)
  }, [remaining, muted, onDone])

  const mm = Math.floor(remaining / 60)
  const ss = (remaining % 60).toString().padStart(2, '0')
  const pct = total > 0 ? Math.max(0, Math.min(100, (remaining / total) * 100)) : 0

  const adjust = (delta: number) => {
    setRemaining(r => Math.max(5, r + delta))
    setTotal(t => Math.max(5, t + delta))
  }

  return (
    <div role="timer" aria-label="Rest timer" className="flex flex-wrap items-center gap-3 bg-miami-ink border border-white/15 rounded-xl px-4 py-3">
      <div className="flex items-center gap-2 text-miami-text/75 text-sm shrink-0">
        <Timer size={16} />
        <span className="truncate max-w-[140px]">{label || 'Rest'}</span>
      </div>
      <div className="font-display font-bold text-2xl text-miami-text tabular-nums">{mm}:{ss}</div>
      <div className="flex-1 min-w-[80px] h-1.5 bg-white/10 rounded-full overflow-hidden">
        <div className="h-full bg-white/60 transition-all duration-1000" style={{ width: pct + '%' }} />
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        <button type="button" onClick={() => adjust(-30)} className="min-h-[38px] px-2 rounded-lg border border-white/15 text-xs text-miami-text/80 hover:bg-white/5">-30s</button>
        <button type="button" onClick={() => adjust(30)} className="min-h-[38px] px-2 rounded-lg border border-white/15 text-xs text-miami-text/80 hover:bg-white/5">+30s</button>
        <button
          type="button"
          onClick={onToggleMute}
          aria-label={muted ? 'Unmute rest chime' : 'Mute rest chime'}
          title={muted ? 'Chime muted' : 'Chime on'}
          className="w-10 h-10 inline-flex items-center justify-center rounded-lg border border-white/15 text-miami-text/80 hover:bg-white/5"
        >
          {muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
        </button>
        <button type="button" onClick={onDone} className="btn-secondary min-h-[38px]">Skip</button>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
//  Main page
// ---------------------------------------------------------------------------

export function WorkoutLogger() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const { user } = useAuth()
  const [readinessAdapter] = useState(() => createReadinessStorageAdapter('bodybuilding', supabase))
  const [readinessRefresh, setReadinessRefresh] = useState(0)
  useEffect(() => {
    if (!user?.id) return
  }, [user?.id])
  const { assessment } = useProfile(user?.id)
  const userId = user?.id
  const scope = params.get('w') || 'manual'

  const [loading, setLoading] = useState(true)
  const workoutIdRef = useRef<string | null>(params.get('w'))
  const createWorkoutRef = useRef<boolean>(!params.get('w'))
  const savingRef = useRef(false)
  const restoredRef = useRef<string | null>(null)
  const sessionStartRef = useRef<number>(Date.now())

  const [elapsedSec, setElapsedSec] = useState(0)
  const [pendingCount, setPendingCount] = useState(0)
  const [syncMessage, setSyncMessage] = useState('')
  const [saveError, setSaveError] = useState<string | null>(null)
  const [workoutName] = useState<string>(cleanTemplateText(params.get('name')) || `Workout ${localShortDate()}`)
  const [exercises, setExercises] = useState<Exercise[]>([])
  const [blocks, setBlocks] = useState<ExerciseBlock[]>([])
  const [showExercisePicker, setShowExercisePicker] = useState(false)
  const [swapBlockIdx, setSwapBlockIdx] = useState<number | null>(null)
  const [unit, setUnit] = useState<'kg' | 'lb'>('lb')
  const [restRunning, setRestRunning] = useState(false)
  const [restSeconds, setRestSeconds] = useState(120)
  const [restLabel, setRestLabel] = useState('Rest')
  const [restOverrides, setRestOverrides] = useState<Record<string, number>>(() => loadExerciseRestOverrides())
  const [chimeMuted, setChimeMuted] = useState<boolean>(() => loadChimeMuted())
  const [showCalc, setShowCalc] = useState<number | null>(null)
  const [openNoteRow, setOpenNoteRow] = useState<string | null>(null)
  const [pinnedNotes, setPinnedNotes] = useState<Record<string, string>>({})
  const [editingPinnedKey, setEditingPinnedKey] = useState<string | null>(null)
  const [pinnedDraft, setPinnedDraft] = useState('')
  const [pickerSearch, setPickerSearch] = useState('')
  const [meso, setMeso] = useState<{ name: string; current_week: number; weeks: number } | null>(null)

  // Fast 2-tap post-session pump/soreness check-in state
  const [showCheckIn, setShowCheckIn] = useState(false)
  const [checkInScores, setCheckInScores] = useState<Record<string, { pump: 1 | 2 | 3 | 4 | 5; soreness: 1 | 2 | 3 | 4 | 5 }>>({})
  const [checkInSaving, setCheckInSaving] = useState(false)

  // Live elapsed session duration clock
  useEffect(() => {
    const id = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - sessionStartRef.current) / 1000))
    }, 1000)
    return () => window.clearInterval(id)
  }, [])

  // Load BB techniques (with mobility minimums for ROM-aware swap) + custom exercises + pinned notes + active mesocycle
  useEffect(() => {
    let alive = true
    ;(async () => {
      const [{ data: techs }, { data: mesoRows }, customRows, notesMap] = await Promise.all([
        supabase
          .from('unlocked_techniques_v')
          .select('id, code, name, category, subcategory, tier, hip_er_min, hip_ir_min, hip_abd_min, hip_flex_min, shoulder_er_min, shoulder_flex_min, ankle_df_min, lumbar_flex_min, lumbar_ext_min, cervical_rot_min, cervical_lat_min, cervical_flex_min, cervical_ext_min, primary_muscle, secondary_muscles, stretch_emphasis, limiting_joint, rom_note')
          .eq('sport', 'bodybuilding')
          .order('subcategory', { ascending: true, nullsFirst: false })
          .order('name'),
        supabase
          .from('mesocycles')
          .select('name, current_week, weeks')
          .eq('status', 'active')
          .order('created_at', { ascending: false })
          .limit(1),
        userId ? listCustomExercises(userId) : Promise.resolve([]),
        userId ? loadAllPinnedExerciseNotes(userId) : Promise.resolve({}),
      ])
      if (!alive) return

      const customList: Exercise[] = customRows.map(customExerciseToGenExercise)
      if (techs && techs.length > 0) {
        const merged = [...customList, ...(techs as Exercise[])]
        setExercises(merged)
        try { localStorage.setItem('romrx.bb.workoutExercises.v1', JSON.stringify(merged)) } catch { /* optional */ }
      } else {
        // Fallback to techniques table or local cache
        const { data: fallbackTechs } = await supabase
          .from('techniques')
          .select('id, name, code, subcategory, sport')
          .eq('sport', 'bodybuilding')
          .order('subcategory', { ascending: true, nullsFirst: false })
          .order('name')
        if (!alive) return
        if (fallbackTechs && fallbackTechs.length > 0) {
          const merged = [
            ...customList,
            ...(fallbackTechs as Array<{ id: string; name: string; code: string; subcategory: string | null }>).map(emptyExerciseMeta),
          ]
          setExercises(merged)
        } else {
          try {
            const cached = localStorage.getItem('romrx.bb.workoutExercises.v1')
            if (cached) setExercises([...customList, ...(JSON.parse(cached) as Exercise[])])
            else setExercises(customList)
          } catch {
            setExercises(customList)
          }
        }
      }
      setPinnedNotes(notesMap)
      setMeso((mesoRows?.[0] as { name: string; current_week: number; weeks: number }) ?? null)
      setLoading(false)
    })()
    return () => { alive = false }
  }, [userId])

  const targetRir = useMemo<number | null>(() => {
    if (!meso) return null
    if (meso.current_week === meso.weeks) return 4
    const progress = (meso.current_week - 1) / Math.max(1, meso.weeks - 1)
    if (progress < 0.34) return 3
    if (progress < 0.67) return 2
    return 1
  }, [meso])

  // The check-in appears before lifts are logged, so read the planned lifts too.
  // A selected workout uses its own plan. On the default page, use the next saved program session.
  const [plannedLifts, setPlannedLifts] = useState<Array<{ exercise_name: string; technique_id: string | null }>>([])
  useEffect(() => {
    if (!userId) return
    let active = true
    ;(async () => {
      try {
        let workoutId: string | null = scope === 'manual' ? null : scope
        if (!workoutId) {
          const { data: saved, error: savedError } = await supabase
            .from('workouts')
            .select('id, created_at, source_program')
            .eq('user_id', userId)
            .eq('sport', 'bodybuilding')
            .eq('is_template', false)
            .like('source_program', 'generated:%')
            .order('created_at', { ascending: true })
          if (savedError || !saved || saved.length === 0) return
          const { data: sets } = await supabase
            .from('workout_sets')
            .select('workout_id')
            .eq('user_id', userId)
            .in('workout_id', saved.map((w: { id: string }) => w.id))
          const done = new Set(((sets ?? []) as Array<{ workout_id: string | null }>).map((row) => row.workout_id))
          const next = (saved as Array<{ id: string }>).find((w) => !done.has(w.id)) ?? (saved[0] as { id: string })
          workoutId = next.id
        }
        const { data, error } = await supabase
          .from('workout_exercises')
          .select('exercise_name, technique_id')
          .eq('workout_id', workoutId)
          .order('position')
        if (active && !error && data) setPlannedLifts(data as Array<{ exercise_name: string; technique_id: string | null }>)
      } catch { /* The joint label is optional when no plan can be read. */ }
    })()
    return () => { active = false }
  }, [userId, scope])

  const readinessPlanJoints = useMemo(() => {
    const resolve = (id: string | null | undefined, name: string) =>
      exercises.find((e) => id && e.id === id) ?? exercises.find((e) => e.name === name)
    const logged = blocks.map((b) => resolve(b.exercise.id, b.exercise.name) ?? b.exercise)
    const planned = plannedLifts.map((l) => resolve(l.technique_id, l.exercise_name)).filter((e): e is Exercise => Boolean(e))
    if (scope === 'manual' && blocks.length > 0) return bbPlanJoints([...blocks.map((b) => b.exercise), ...logged])
    return bbPlanJoints([...planned, ...blocks.map((b) => b.exercise), ...logged])
  }, [blocks, exercises, plannedLifts, scope])

  const fetchHistoryForExercise = async (name: string): Promise<ExerciseHistoryEntry[]> => {
    if (navigator.onLine === false) return []
    try {
      const response = await supabase.rpc('get_exercise_history', {
        p_exercise_name: name,
        p_limit: 30,
      })
      return ((response.data ?? []) as ExerciseHistoryEntry[])
    } catch {
      return []
    }
  }

  const restForExercise = (ex: Exercise): number => {
    return restOverrides[ex.id] ?? defaultRestSeconds(ex.name, ex.subcategory, ex.stretch_emphasis)
  }

  const handleSetExerciseRest = (ex: Exercise, seconds: number) => {
    const next = saveExerciseRestOverride(ex.id, seconds)
    setRestOverrides(next)
    setRestSeconds(seconds)
  }

  const toggleChime = () => {
    setChimeMuted(prev => {
      const next = !prev
      saveChimeMuted(next)
      return next
    })
  }

  const addExercise = async (ex: Exercise) => {
    const history = await fetchHistoryForExercise(ex.name)
    setBlocks(b => [
      ...b,
      {
        exercise: ex,
        sets: [{ set_index: 1, weight_kg: null, reps: null, rpe: null, rir: targetRir, set_type: 'straight', is_warmup: false, notes: '', saved: false }],
        history,
      },
    ])
    setShowExercisePicker(false)
    setPickerSearch('')
  }

  const swapExercise = async (bi: number, replacement: Exercise) => {
    const history = await fetchHistoryForExercise(replacement.name)
    setBlocks(prev => prev.map((b, idx) => (idx === bi ? { ...b, exercise: replacement, history } : b)))
    setSwapBlockIdx(null)
  }

  const addSet = (bi: number) => {
    setBlocks(prev => {
      const next = [...prev]
      const last = next[bi].sets[next[bi].sets.length - 1]
      next[bi] = {
        ...next[bi],
        sets: [
          ...next[bi].sets,
          {
            set_index: next[bi].sets.length + 1,
            weight_kg: last?.weight_kg ?? null,
            reps: last?.reps ?? null,
            rpe: null,
            rir: targetRir,
            set_type: last?.set_type ?? 'straight',
            is_warmup: false,
            notes: '',
            saved: false,
          },
        ],
      }
      return next
    })
  }

  const updateSet = (bi: number, si: number, patch: Partial<LoggedSet>) => {
    setBlocks(prev => {
      const next = [...prev]
      next[bi] = { ...next[bi], sets: next[bi].sets.map((s, i) => (i === si ? { ...s, ...patch } : s)) }
      return next
    })
  }

  const removeSet = (bi: number, si: number) => {
    setBlocks(prev => {
      const next = [...prev]
      next[bi] = { ...next[bi], sets: next[bi].sets.filter((_, i) => i !== si).map((s, i) => ({ ...s, set_index: i + 1 })) }
      return next
    })
  }

  const handleSavePinnedNote = async (exerciseKey: string) => {
    if (!userId) return
    const clean = pinnedDraft.trim()
    setPinnedNotes(prev => ({ ...prev, [exerciseKey]: clean }))
    setEditingPinnedKey(null)
    await savePinnedExerciseNote(userId, exerciseKey, clean)
  }

  useEffect(() => {
    if (!userId) return
    const refresh = (confirmed: Record<string, { set_id: string; pr?: boolean; estimated_1rm_kg?: number | null }> = {}) => {
      let pending: QueuedSet[] = []
      try { pending = workoutSetSync.list(userId) } catch { return }
      setPendingCount(pending.length)
      setBlocks(prev => prev.map(b => ({
        ...b,
        sets: b.sets.map(st => {
          if (!st.queueId) return st
          const done = confirmed[st.queueId]
          if (done) return { ...st, pending: false, id: done.set_id, pr: done.pr, e1rm: done.estimated_1rm_kg }
          if (st.pending && !pending.some(q => q.id === st.queueId) && !savingRef.current) {
            return { ...st, pending: false }
          }
          return st
        }),
      })))
      if (pending.length > 0) {
        if (!savingRef.current) setSyncMessage('Saved offline - will sync when back online')
      } else {
        setSyncMessage(prev => prev.startsWith('Saved offline') || prev.startsWith('Some sets') ? 'All sets synced.' : prev)
      }
    }

    if (restoredRef.current !== userId) {
      restoredRef.current = userId
      try {
        const pending = workoutSetSync.list(userId).filter(q =>
          scope === 'manual' ? q.scope === 'manual' : q.workoutId === scope)
        if (pending.length > 0) {
          const wid = pending[0].workoutId
          const restored = pending.filter(q => q.workoutId === wid)
          workoutIdRef.current = wid
          createWorkoutRef.current = restored[0].createWorkout
          const groups: ExerciseBlock[] = []
          for (const q of restored) {
            let group = groups.find(g => g.exercise.id === q.exercise.id)
            if (!group) {
              group = { exercise: emptyExerciseMeta(q.exercise), sets: [] }
              groups.push(group)
            }
            group.sets.push({
              set_index: q.payload.p_set_index,
              weight_kg: q.payload.p_weight_kg / 0.453592,
              reps: q.payload.p_reps,
              rpe: q.payload.p_rpe,
              rir: q.payload.p_rir,
              set_type: q.payload.p_set_type,
              is_warmup: q.payload.p_is_warmup,
              notes: q.payload.p_notes ?? '',
              saved: true,
              pending: true,
              queueId: q.id,
            })
          }
          setBlocks(prev => prev.length === 0 ? groups : prev)
        }
      } catch {
        setSaveError('Could not read sets saved on this device.')
      }
    }

    refresh()
    const unsubscribe = workoutSetSync.subscribe((uid, result) => {
      if (uid !== userId) return
      refresh(result?.confirmed)
      if (result?.error && !result.networkError) {
        setSyncMessage('Some sets are saved on this device but could not sync yet. We will try again.')
      }
    })
    const stop = workoutSetSync.startAutoSync(userId)
    return () => { unsubscribe(); stop() }
  }, [userId, scope])

  const saveSet = async (bi: number, si: number) => {
    const block = blocks[bi]
    const set = block.sets[si]
    if (set.saved || savingRef.current) return
    if (set.weight_kg == null || set.reps == null) {
      setSaveError('Enter weight and reps before saving this set.')
      return
    }
    if (!userId) {
      setSaveError('Please sign in again before saving this set.')
      return
    }
    setSaveError(null)
    savingRef.current = true
    try {
      if (!workoutIdRef.current) {
        workoutIdRef.current = newLocalId()
        createWorkoutRef.current = true
      }
      const wid = workoutIdRef.current
      const weightKg = unit === 'lb' ? set.weight_kg * 0.453592 : set.weight_kg
      const isCustom = isCustomExerciseId(block.exercise.id)
      const item: QueuedSet = {
        id: newLocalId(),
        userId,
        workoutId: wid,
        createWorkout: createWorkoutRef.current,
        workoutName,
        scope,
        exercise: {
          id: block.exercise.id,
          name: block.exercise.name,
          code: block.exercise.code,
          subcategory: block.exercise.subcategory,
        },
        payload: {
          p_exercise_id: null,
          p_exercise_name: block.exercise.name,
          p_set_index: set.set_index,
          p_weight_kg: weightKg,
          p_reps: set.reps,
          p_rpe: set.rpe,
          p_rir: set.rir,
          p_is_warmup: set.is_warmup,
          p_notes: set.notes.trim() || null,
          p_technique_id: isCustom ? null : block.exercise.id,
          p_set_type: set.set_type,
        },
        queuedAt: new Date().toISOString(),
        attempted: false,
      }

      const result = await workoutSetSync.save(item)
      if (result.status === 'failed') {
        setSaveError('Your set was not saved. Please try again. If it keeps happening, email hello@romrx.io.')
        return
      }
      if (result.status === 'saved' && result.confirmation) {
        updateSet(bi, si, {
          saved: true, pending: false, queueId: item.id,
          id: result.confirmation.set_id, pr: result.confirmation.pr,
          e1rm: result.confirmation.estimated_1rm_kg,
        })
      } else {
        updateSet(bi, si, { saved: true, pending: true, queueId: item.id })
        setPendingCount(workoutSetSync.list(userId).length)
        setSyncMessage('Saved offline - will sync when back online')
      }
      // Auto-start rest timer with per-exercise default if this is a working set
      if (!set.is_warmup) {
        const secs = restForExercise(block.exercise)
        setRestSeconds(secs)
        setRestLabel(block.exercise.name)
        setRestRunning(true)
      }
    } catch {
      setSaveError('Could not save this set on this device. Please try again.')
    } finally {
      savingRef.current = false
    }
  }

  const totalVolume = useMemo(() => {
    let v = 0
    for (const b of blocks) {
      for (const s of b.sets) {
        if (s.saved && s.weight_kg && s.reps && !s.is_warmup) {
          const wKg = unit === 'lb' ? s.weight_kg * 0.453592 : s.weight_kg
          v += wKg * s.reps
        }
      }
    }
    return v
  }, [blocks, unit])

  const totalSets = blocks.reduce((acc, b) => acc + b.sets.filter(s => s.saved && !s.is_warmup).length, 0)

  const trainedMuscles = useMemo(() => {
    const set = new Set<string>()
    for (const b of blocks) {
      if (b.sets.some(s => s.saved && !s.is_warmup)) {
        const m = b.exercise.primary_muscle || b.exercise.subcategory
        if (m) set.add(m)
      }
    }
    return [...set]
  }, [blocks])

  const handleFinishTap = () => {
    if (trainedMuscles.length > 0 && userId) {
      const initial: Record<string, { pump: 1 | 2 | 3 | 4 | 5; soreness: 1 | 2 | 3 | 4 | 5 }> = {}
      for (const m of trainedMuscles) initial[m] = { pump: 3, soreness: 2 }
      setCheckInScores(initial)
      setShowCheckIn(true)
    } else {
      navigate('/dashboard/my-game')
    }
  }

  const handleSaveCheckIn = async () => {
    if (!userId || checkInSaving) return
    setCheckInSaving(true)
    try {
      const today = localDateISO()
      const entries = Object.entries(checkInScores).map(([muscle_group, sc]) => ({
        session_date: today,
        muscle_group,
        pump_score: sc.pump,
        soreness_score: sc.soreness,
      }))
      await saveSessionFeedbackBatch(userId, entries)
      setShowCheckIn(false)
      navigate('/dashboard/my-game')
    } finally {
      setCheckInSaving(false)
    }
  }

  const swapCandidates = useMemo(() => {
    if (swapBlockIdx == null || !blocks[swapBlockIdx]) return []
    return rankSwapAlternatives(blocks[swapBlockIdx].exercise, exercises, assessment)
  }, [swapBlockIdx, blocks, exercises, assessment])

  if (loading) return <Spinner />

  const filteredExercises = exercises.filter(e =>
    !pickerSearch || e.name.toLowerCase().includes(pickerSearch.toLowerCase()) ||
    (e.primary_muscle ?? e.subcategory ?? '').toLowerCase().includes(pickerSearch.toLowerCase()),
  )

  return (
    <div className="space-y-5 max-w-4xl">
      <PageHeader
        title={workoutName}
        subtitle={`${blocks.length} ${blocks.length === 1 ? 'exercise' : 'exercises'} · ${totalSets} working sets · ${Math.round(unit === 'lb' ? totalVolume / 0.453592 : totalVolume).toLocaleString()} ${unit} volume`}
        action={
          <div className="flex items-center gap-2">
            <span
              aria-label="Session duration"
              className="inline-flex items-center gap-1.5 px-3 min-h-[44px] rounded-xl border border-white/15 bg-white/[0.03] text-xs font-semibold text-miami-text tabular-nums"
            >
              <Clock size={13} aria-hidden="true" />
              {formatElapsedClock(elapsedSec)}
            </span>
            <button
              type="button"
              aria-label={'Weight unit: ' + unit + '. Switch units'}
              onClick={() => setUnit(u => u === 'kg' ? 'lb' : 'kg')}
              className="btn-secondary min-w-[44px] uppercase"
            >
              {unit.toUpperCase()}
            </button>
            <button
              type="button"
              onClick={handleFinishTap}
              className="btn-secondary"
            >
              Finish
            </button>
          </div>
        }
      />

      {saveError && (
        <div role="alert" className="flex items-start justify-between gap-3 rounded-lg border border-red-tier/40 bg-red-tier-bg px-3 py-2 text-sm text-red-tier">
          <span>{saveError}</span>
          <button onClick={() => setSaveError(null)} className="min-h-[44px] px-2 text-xs font-bold uppercase tracking-wide" aria-label="Dismiss">Dismiss</button>
        </div>
      )}

      {syncMessage && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-miami-violet/30 bg-miami-ink px-3 py-3 text-sm text-miami-text">
          <span>{syncMessage}{pendingCount > 0 ? ' (' + pendingCount + ' pending)' : ''}</span>
          {pendingCount > 0 && userId && (
            <button type="button" className="min-h-[44px] px-2 text-xs font-bold underline"
              onClick={() => { void workoutSetSync.flush(userId).catch(() => undefined) }}>
              Sync now
            </button>
          )}
        </div>
      )}

      {user?.id && (
        <BbReadinessCheckin
          userId={user.id}
          adapter={readinessAdapter}
          planJoints={readinessPlanJoints}
          muscleGroups={Array.from(new Set(blocks.map((b) => b.exercise.primary_muscle).filter((m): m is string => Boolean(m))))}
          workoutTitle={meso?.name || "Today's workout"}
          mesoWeekLabel={meso ? `Mesocycle week ${meso.current_week}` : null}
          firstCompoundName={blocks[0]?.exercise.name ?? null}
          onSaved={() => setReadinessRefresh((n) => n + 1)}
          onChangeLift={() => setShowExercisePicker(true)}
        />
      )}

      {user?.id && (
        <BbReadinessGaugeCard
          userId={user.id}
          adapter={readinessAdapter}
          refreshKey={readinessRefresh}
        />
      )}

      {meso && targetRir != null && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-miami-violet/25 bg-miami-violet/10 px-3 py-2 text-xs">
          <span className="font-semibold text-miami-text">{meso.name}</span>
          <span className="text-miami-text/60">Week {meso.current_week}/{meso.weeks}</span>
          <span className="ml-auto inline-flex items-center gap-1.5">
            <span className="text-miami-text/60">Target RIR</span>
            <span className="font-bold text-miami-text bg-miami-violet/20 px-2 py-0.5 rounded">{targetRir}</span>
            {meso.current_week === meso.weeks && (
              <span className="font-semibold text-yellow-tier">· Deload</span>
            )}
          </span>
        </div>
      )}

      {blocks.length === 0 && (
        <SectionCard>
          <div className="text-center py-8">
            <div className="text-sm text-miami-text/75 mb-4">No exercises logged yet</div>
            <button
              onClick={() => setShowExercisePicker(true)}
              className="btn-primary inline-flex items-center gap-2 min-h-[44px]"
            >
              <Plus size={18} /> Add Exercise
            </button>
          </div>
        </SectionCard>
      )}

      {blocks.map((block, bi) => {
        const lastBest = block.history && block.history.length > 0
          ? Math.max(...block.history.map(h => h.estimated_1rm_kg))
          : null
        const fmtW = (kg: number) => Math.round((unit === 'lb' ? kg / 0.453592 : kg) * 2) / 2
        const progression = computeProgressionTarget(block.history, targetRir, unit, block.exercise.name)
        const exRest = restForExercise(block.exercise)
        const pinned = pinnedNotes[block.exercise.id] ?? ''
        const isEditingPinned = editingPinnedKey === block.exercise.id

        return (
          <SectionCard key={bi}>
            <div className="flex items-start justify-between gap-3 mb-3">
              <ExerciseImageRow name={block.exercise.name} custom={!!block.exercise.isCustom || isCustomExerciseId(block.exercise.id)} className="flex-1">
              <div className="min-w-0">
                <div className="text-base font-semibold text-miami-text">{block.exercise.name}</div>
                <div className="text-xs text-miami-text/60 mt-0.5">
                  {block.exercise.primary_muscle ?? block.exercise.subcategory ?? 'General'}
                  {block.exercise.isCustom && ' · Custom'}
                </div>
                {progression && (
                  <div className="mt-1.5 inline-flex flex-wrap items-center gap-2 text-xs text-emerald-300">
                    <span className="inline-flex items-center gap-1 font-medium">
                      <Sparkles size={11} aria-hidden="true" />
                      {progression.headline}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const nextUnsaved = block.sets.findIndex(s => !s.saved)
                        if (nextUnsaved >= 0) {
                          updateSet(bi, nextUnsaved, {
                            weight_kg: progression.suggestedWeight,
                            reps: progression.suggestedReps,
                          })
                        }
                      }}
                      className="inline-flex min-h-[36px] items-center justify-center whitespace-nowrap rounded-full border border-emerald-300/40 bg-emerald-300/10 px-3 text-xs font-semibold text-emerald-200 hover:bg-emerald-300/20"
                    >
                      Apply
                    </button>
                  </div>
                )}
              </div>
              </ExerciseImageRow>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setSwapBlockIdx(bi)}
                  className="btn-secondary min-h-[38px] text-xs inline-flex items-center gap-1.5"
                  title="Swap for a same-muscle ROM-friendly alternative"
                >
                  <ArrowRightLeft size={13} /> Swap
                </button>
                {lastBest != null && (
                  <div className="text-right hidden sm:block">
                    <div className="text-xs text-miami-text/70">Best e1RM</div>
                    <div className="text-sm font-bold text-miami-text tabular-nums">
                      {Math.round(unit === 'lb' ? lastBest / 0.453592 : lastBest)} {unit}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Pinned per-exercise cue / machine-setting note */}
            <div className="mb-3">
              {isEditingPinned ? (
                <div className="flex items-center gap-2">
                  <input
                    autoFocus
                    value={pinnedDraft}
                    onChange={e => setPinnedDraft(e.target.value)}
                    placeholder="Pinned cue or machine setup (e.g., Seat pin 4, slow eccentric)"
                    aria-label="Pinned exercise cue"
                    className="flex-1 min-h-[38px] rounded-lg bg-miami-bg border border-white/20 px-3 text-xs text-miami-text outline-none focus:border-white/40"
                  />
                  <button
                    type="button"
                    onClick={() => handleSavePinnedNote(block.exercise.id)}
                    className="btn-primary min-h-[38px] text-xs px-3"
                  >
                    Save
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingPinnedKey(null)}
                    className="btn-secondary min-h-[38px] text-xs px-2"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => { setEditingPinnedKey(block.exercise.id); setPinnedDraft(pinned) }}
                  className="text-left text-xs text-miami-text/70 hover:text-miami-text inline-flex items-center gap-1.5 py-1"
                >
                  <StickyNote size={12} aria-hidden="true" />
                  <span>{pinned ? pinned : 'Add pinned setup cue or machine note'}</span>
                </button>
              )}
            </div>

            <div className="overflow-x-auto">
              <table className="workout-sets w-full text-sm">
                <thead>
                  <tr className="text-xs font-medium text-miami-text/75">
                    <th className="text-left pb-2 w-8">#</th>
                    <th className="text-left pb-2 w-12">Type</th>
                    <th className="text-left pb-2">Prev</th>
                    <th className="text-left pb-2">Weight ({unit})</th>
                    <th className="text-left pb-2">Reps</th>
                    <th className="text-left pb-2" title="Reps in reserve: how many reps you left in the tank">RIR</th>
                    <th className="text-left pb-2">RPE</th>
                    <th className="text-left pb-2 w-12"></th>
                    <th className="text-left pb-2 w-8"></th>
                  </tr>
                </thead>
                <tbody>
                  {block.sets.map((s, si) => {
                    const prev = previousSetForIndex(block.history, si)
                    const noteKey = `${bi}-${si}`
                    const noteOpen = openNoteRow === noteKey || Boolean(s.notes)
                    return (
                      <tr key={si} className={cn('border-t border-miami-violet/10', s.saved && 'bg-emerald-400/5')}>
                        <td className="py-2" data-label="Set">
                          <button
                            type="button"
                            onClick={() => updateSet(bi, si, { is_warmup: !s.is_warmup })}
                            className={cn(
                              'w-10 h-10 rounded-full text-xs font-bold flex items-center justify-center',
                              s.is_warmup ? 'bg-amber-400/15 text-amber-300' : 'bg-white/10 text-miami-text',
                            )}
                            aria-label={'Set ' + s.set_index + (s.is_warmup ? ', warmup' : ', working set') + '. Toggle warmup'}
                            title={s.is_warmup ? 'Warmup' : 'Working set'}
                          >
                            {s.is_warmup ? 'W' : s.set_index}
                          </button>
                        </td>
                        <td className="py-2" data-label="Type">
                          <button
                            type="button"
                            onClick={() => {
                              const idx = SET_TYPE_ORDER.indexOf(s.set_type)
                              const nextType = SET_TYPE_ORDER[(idx + 1) % SET_TYPE_ORDER.length]
                              updateSet(bi, si, { set_type: nextType, saved: false })
                            }}
                            disabled={s.saved}
                            title={SET_TYPE_META[s.set_type].label + ': tap to change'}
                            className={cn(
                              'inline-flex items-center justify-center min-h-[40px] px-1.5 py-1 rounded-lg text-xs font-semibold uppercase tracking-wide min-w-[40px]',
                              SET_TYPE_META[s.set_type].cls,
                              s.saved && 'opacity-70',
                            )}
                          >
                            <span className="sm:hidden">{SET_TYPE_META[s.set_type].label}</span>
                            <span className="hidden sm:inline">{SET_TYPE_META[s.set_type].short}</span>
                          </button>
                        </td>
                        <td className="py-2 pr-2" data-label="Previous">
                          {prev ? (
                            <button
                              type="button"
                              disabled={s.saved}
                              onClick={() => updateSet(bi, si, { weight_kg: fmtW(prev.weight_kg), reps: prev.reps })}
                              title="Tap to prefill previous weight and reps"
                              className="text-xs tabular-nums text-miami-text/75 hover:text-white underline decoration-dotted underline-offset-4 disabled:no-underline disabled:opacity-60 whitespace-nowrap"
                            >
                              {fmtW(prev.weight_kg)} x {prev.reps}
                            </button>
                          ) : (
                            <span className="text-xs text-miami-text/40">-</span>
                          )}
                        </td>
                        <td className="py-2" data-label="Weight">
                          <input
                            type="number"
                            inputMode="decimal"
                            step="0.5"
                            value={s.weight_kg ?? ''}
                            onChange={e => updateSet(bi, si, { weight_kg: e.target.value === '' ? null : Number(e.target.value), saved: false })}
                            disabled={s.saved}
                            aria-label={'Weight, set ' + s.set_index}
                            className="w-20 min-h-[40px] bg-miami-bg border border-white/15 rounded-lg px-2 py-1 text-miami-text tabular-nums outline-none disabled:opacity-60"
                          />
                        </td>
                        <td className="py-2" data-label="Reps">
                          <input
                            type="number"
                            inputMode="numeric"
                            value={s.reps ?? ''}
                            onChange={e => updateSet(bi, si, { reps: e.target.value === '' ? null : Number(e.target.value), saved: false })}
                            disabled={s.saved}
                            aria-label={'Reps, set ' + s.set_index}
                            className="w-16 min-h-[40px] bg-miami-bg border border-white/15 rounded-lg px-2 py-1 text-miami-text tabular-nums outline-none disabled:opacity-60"
                          />
                        </td>
                        <td className="py-2" data-label="RIR">
                          <input
                            type="number"
                            inputMode="numeric"
                            step="1"
                            min="0"
                            max="10"
                            placeholder="RIR"
                            value={s.rir ?? ''}
                            onChange={e => updateSet(bi, si, { rir: e.target.value === '' ? null : Number(e.target.value), saved: false })}
                            disabled={s.saved}
                            aria-label={'RIR, set ' + s.set_index}
                            className="w-14 min-h-[40px] bg-miami-bg border border-white/15 rounded-lg px-2 py-1 text-miami-text tabular-nums outline-none disabled:opacity-60"
                          />
                        </td>
                        <td className="py-2" data-label="RPE">
                          <input
                            type="number"
                            inputMode="decimal"
                            step="0.5"
                            min="1"
                            max="10"
                            value={s.rpe ?? ''}
                            onChange={e => updateSet(bi, si, { rpe: e.target.value === '' ? null : Number(e.target.value), saved: false })}
                            disabled={s.saved}
                            aria-label={'RPE, set ' + s.set_index}
                            className="w-14 min-h-[40px] bg-miami-bg border border-white/15 rounded-lg px-2 py-1 text-miami-text tabular-nums outline-none disabled:opacity-60"
                          />
                        </td>
                        <td className="py-2">
                          <div className="flex items-center gap-1">
                            {!s.saved && (
                              <button
                                type="button"
                                onClick={() => setOpenNoteRow(openNoteRow === noteKey ? null : noteKey)}
                                aria-label={'Note for set ' + s.set_index}
                                title="Set note"
                                className={cn(
                                  'w-9 h-9 inline-flex items-center justify-center rounded-lg text-miami-text/65 hover:text-white hover:bg-white/5',
                                  noteOpen && 'text-miami-text bg-white/10',
                                )}
                              >
                                <StickyNote size={13} />
                              </button>
                            )}
                            {s.saved ? (
                              <div className="flex items-center gap-1">
                                {s.pending
                                  ? <span className="text-xs font-bold text-miami-text" title="Saved offline - will sync when back online">Offline</span>
                                  : <Check size={14} className="text-green-tier" />}
                                {s.pr && (
                                  <span className="text-[10px] font-bold text-miami-gold uppercase tracking-wide">PR</span>
                                )}
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => saveSet(bi, si)}
                                disabled={s.weight_kg == null || s.reps == null}
                                className="min-h-[40px] min-w-[44px] px-3 py-1 rounded-lg bg-[#C81255] hover:bg-[#A80E47] text-white text-xs font-semibold disabled:opacity-40"
                              >
                                Save
                              </button>
                            )}
                          </div>
                        </td>
                        <td className="py-2">
                          {!s.saved && (
                            <button type="button" onClick={() => removeSet(bi, si)} aria-label={'Remove set ' + s.set_index} className="w-10 h-10 inline-flex items-center justify-center rounded-lg text-miami-text/65 hover:text-red-300 hover:bg-white/5">
                              <Trash2 size={14} />
                            </button>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            {/* Inline per-set note input when opened for a set */}
            {block.sets.map((s, si) => {
              const noteKey = `${bi}-${si}`
              if (openNoteRow !== noteKey && !s.notes) return null
              return (
                <div key={'note-' + si} className="mt-2 flex items-center gap-2">
                  <span className="text-xs text-miami-text/60 shrink-0">Set {s.set_index} note:</span>
                  <input
                    type="text"
                    value={s.notes}
                    disabled={s.saved}
                    onChange={e => updateSet(bi, si, { notes: e.target.value })}
                    placeholder="Tempo, grip, feel, or form cue"
                    aria-label={'Set ' + s.set_index + ' note'}
                    className="flex-1 min-h-[36px] rounded-lg bg-miami-bg border border-white/15 px-2.5 text-xs text-miami-text outline-none focus:border-white/40 disabled:opacity-60"
                  />
                </div>
              )
            })}

            <div className="flex flex-wrap items-center justify-between gap-2 mt-3 pt-2 border-t border-white/5">
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => addSet(bi)}
                  className="btn-secondary inline-flex items-center gap-1.5"
                >
                  <Plus size={12} /> Add set
                </button>
                <button
                  type="button"
                  onClick={() => setShowCalc(showCalc === bi ? null : bi)}
                  aria-expanded={showCalc === bi}
                  className="btn-secondary inline-flex items-center gap-1.5"
                >
                  <Calculator size={12} /> Plates <DisclosureChevron open={showCalc === bi} />
                </button>
              </div>
              <div className="flex items-center gap-1.5 text-xs text-miami-text/70">
                <Timer size={12} aria-hidden="true" />
                <span>Rest:</span>
                <select
                  aria-label={'Default rest for ' + block.exercise.name}
                  value={exRest}
                  onChange={e => handleSetExerciseRest(block.exercise, Number(e.target.value))}
                  className="min-h-[36px] rounded-lg bg-miami-bg border border-white/15 px-2 text-xs text-miami-text outline-none"
                >
                  {REST_PRESETS.map(sec => (
                    <option key={sec} value={sec}>{sec < 120 ? `${sec}s` : `${sec / 60}m`}</option>
                  ))}
                </select>
              </div>
            </div>

            {showCalc === bi && block.sets.length > 0 && (
              <div className="mt-3 p-3 rounded-lg bg-miami-bg border border-miami-violet/20">
                <div className="text-[10px] uppercase tracking-wide text-miami-text/50 mb-1">
                  Per side for {block.sets[block.sets.length - 1].weight_kg ?? 0} {unit}
                </div>
                {(() => {
                  const w = block.sets[block.sets.length - 1].weight_kg ?? 0
                  const wKg = unit === 'lb' ? w * 0.453592 : w
                  const plates = platesForSide(wKg, unit)
                  if (plates.length === 0) return <div className="text-xs text-miami-text/60">Bar only or invalid</div>
                  return (
                    <div className="flex flex-wrap gap-1.5">
                      {plates.map((p, i) => (
                        <span key={i} className="px-2 py-1 rounded bg-miami-violet/20 text-miami-text font-bold text-xs tabular-nums">
                          {p.count} x {p.plate}{unit}
                        </span>
                      ))}
                    </div>
                  )
                })()}
              </div>
            )}
          </SectionCard>
        )
      })}

      {blocks.length > 0 && (
        <button
          type="button"
          onClick={() => setShowExercisePicker(true)}
          className="w-full min-h-[48px] py-3 rounded-xl border border-dashed border-white/25 text-miami-text/85 hover:border-white/40 hover:bg-white/5 transition-colors inline-flex items-center justify-center gap-2"
        >
          <Plus size={16} /> Add another exercise
        </button>
      )}

      {/* Exercise Picker Modal */}
      {showExercisePicker && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-6" onClick={() => setShowExercisePicker(false)}>
          <div className="bg-miami-ink border border-miami-violet/30 rounded-t-2xl sm:rounded-2xl w-full max-w-2xl max-h-[80vh] flex flex-col" onClick={e => e.stopPropagation()}>
            <div className="p-4 border-b border-miami-violet/20 flex items-center gap-2">
              <input
                autoFocus
                placeholder="Search exercises..."
                aria-label="Search exercises"
                value={pickerSearch}
                onChange={e => setPickerSearch(e.target.value)}
                className="flex-1 bg-miami-bg border border-miami-violet/20 rounded-lg px-3 py-2 text-miami-text focus:border-miami-violet outline-none"
              />
              <button type="button" onClick={() => setShowExercisePicker(false)} aria-label="Close" className="w-10 h-10 inline-flex items-center justify-center rounded-lg text-miami-text/70 hover:text-white">
                <X size={16} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-2">
              {filteredExercises.slice(0, 60).map(ex => (
                <button
                  key={ex.id}
                  type="button"
                  onClick={() => addExercise(ex)}
                  className="w-full text-left p-3 hover:bg-miami-violet/10 rounded-lg flex items-center justify-between"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <ExerciseImage name={ex.name} custom={!!ex.isCustom || isCustomExerciseId(ex.id)} />
                    <div className="min-w-0">
                      <div className="text-miami-text font-medium">{ex.name}</div>
                      <div className="text-xs text-miami-text/50">
                        {ex.primary_muscle ?? ex.subcategory ?? 'General'}
                        {ex.isCustom ? ' · Custom' : ''}
                      </div>
                    </div>
                  </div>
                  <ChevronRight size={16} className="text-miami-text/65" />
                </button>
              ))}
              {filteredExercises.length === 0 && (
                <div className="text-center text-miami-text/50 py-8">No exercises match</div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 1-Tap Mid-Workout ROM-Aware Swap Modal */}
      {swapBlockIdx != null && blocks[swapBlockIdx] && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-6" onClick={() => setSwapBlockIdx(null)}>
          <div className="bg-miami-ink border border-white/15 rounded-t-2xl sm:rounded-2xl w-full max-w-lg max-h-[80vh] flex flex-col" onClick={e => e.stopPropagation()}>
            <div className="p-4 border-b border-white/10 flex items-center justify-between gap-2">
              <div>
                <h3 className="font-display font-bold text-base text-miami-text">Swap {blocks[swapBlockIdx].exercise.name}</h3>
                <p className="text-xs text-miami-text/65">Same-muscle alternatives ranked by your ROM readiness</p>
              </div>
              <button type="button" onClick={() => setSwapBlockIdx(null)} aria-label="Close" className="w-10 h-10 inline-flex items-center justify-center rounded-lg text-miami-text/70 hover:text-white">
                <X size={16} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-2 space-y-1">
              {swapCandidates.slice(0, 30).map(c => (
                <button
                  key={c.exercise.id}
                  type="button"
                  onClick={() => swapExercise(swapBlockIdx, c.exercise)}
                  className="w-full text-left p-3 hover:bg-white/5 rounded-xl flex items-center justify-between gap-3"
                >
                  <ExerciseImage name={c.exercise.name} custom={!!c.exercise.isCustom || isCustomExerciseId(c.exercise.id)} />
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium text-miami-text truncate">{c.exercise.name}</div>
                    <div className="text-xs text-miami-text/60 capitalize">
                      {c.equipment}{c.exercise.isCustom ? ' · Custom' : ''}
                    </div>
                  </div>
                  <span className={cn('text-xs font-medium px-2 py-0.5 rounded-md shrink-0', STATUS_BADGE[c.status])}>
                    {exerciseStatusLabel(c.status)}
                  </span>
                </button>
              ))}
              {swapCandidates.length === 0 && (
                <div className="text-center text-sm text-miami-text/60 py-8">
                  No same-muscle alternatives found in your library.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Fast 2-Tap Post-Session Pump / Soreness Check-In Modal */}
      {showCheckIn && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-6">
          <div className="bg-miami-ink border border-white/15 rounded-t-2xl sm:rounded-2xl w-full max-w-md p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-display font-bold text-base text-miami-text">Quick session check-in</h3>
                <p className="text-xs text-miami-text/65">Tunes your weekly MEV/MAV/MRV targets automatically.</p>
              </div>
              <button
                type="button"
                onClick={() => { setShowCheckIn(false); navigate('/dashboard/my-game') }}
                className="text-xs text-miami-text/70 hover:text-white min-h-[36px] px-2"
              >
                Skip
              </button>
            </div>
            <div className="space-y-4 max-h-[55vh] overflow-y-auto pr-1">
              {trainedMuscles.map(muscle => {
                const sc = checkInScores[muscle] ?? { pump: 3, soreness: 2 }
                return (
                  <div key={muscle} className="rounded-xl border border-white/10 bg-white/[0.02] p-3 space-y-2.5">
                    <div className="text-sm font-semibold text-miami-text">{muscle}</div>
                    <div>
                      <div className="text-xs text-miami-text/70 mb-1">Pump (1 low to 5 huge)</div>
                      <div className="grid grid-cols-5 gap-1.5">
                        {([1, 2, 3, 4, 5] as const).map(v => (
                          <button
                            key={v}
                            type="button"
                            onClick={() => setCheckInScores(prev => ({ ...prev, [muscle]: { ...sc, pump: v } }))}
                            className={cn(
                              'min-h-[38px] rounded-lg border text-xs font-semibold',
                              sc.pump === v ? 'bg-white/15 border-white/40 text-white' : 'border-white/10 text-miami-text/75 hover:bg-white/5',
                            )}
                          >
                            {v}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-miami-text/70 mb-1">Soreness (1 fresh to 5 wrecked)</div>
                      <div className="grid grid-cols-5 gap-1.5">
                        {([1, 2, 3, 4, 5] as const).map(v => (
                          <button
                            key={v}
                            type="button"
                            onClick={() => setCheckInScores(prev => ({ ...prev, [muscle]: { ...sc, soreness: v } }))}
                            className={cn(
                              'min-h-[38px] rounded-lg border text-xs font-semibold',
                              sc.soreness === v ? 'bg-white/15 border-white/40 text-white' : 'border-white/10 text-miami-text/75 hover:bg-white/5',
                            )}
                          >
                            {v}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
            <button
              type="button"
              disabled={checkInSaving}
              onClick={handleSaveCheckIn}
              className="btn-primary w-full min-h-[46px] disabled:opacity-50"
            >
              {checkInSaving ? 'Saving check-in...' : 'Save check-in & finish'}
            </button>
          </div>
        </div>
      )}

      {restRunning && (
        <RestTimer
          seconds={restSeconds}
          label={restLabel}
          muted={chimeMuted}
          onToggleMute={toggleChime}
          onDone={() => setRestRunning(false)}
        />
      )}

      {/* Rest preset bar */}
      {blocks.length > 0 && (
        <div className="flex flex-wrap gap-2 items-center text-sm text-miami-text/75 pt-2">
          <span>Quick rest:</span>
          {REST_PRESETS.map(s => (
            <button
              key={s}
              type="button"
              onClick={() => { setRestSeconds(s); setRestLabel('Rest'); setRestRunning(true) }}
              className={cn(
                'min-h-[44px] min-w-[44px] px-2 rounded-lg border',
                restSeconds === s ? 'bg-white/15 border-white/30 text-white' : 'border-white/10 text-miami-text/80 hover:bg-white/5',
              )}
            >
              {s < 120 ? `${s}s` : `${s / 60}m`}
            </button>
          ))}
          <span className="text-miami-text/70 sm:ml-2 inline-flex items-center gap-1">
            <TrendingUp size={12} /> volume {totalSets > 0 ? `${Math.round(unit === 'lb' ? totalVolume / 0.453592 : totalVolume).toLocaleString()} ${unit}` : '-'}
          </span>
        </div>
      )}
    </div>
  )
}
