import { useEffect, useMemo, useRef, useState } from 'react'
import { useAuth } from '../hooks/useAuth'
import { cleanTemplateText } from '../lib/templateDisplay'
import { workoutSetSync } from '../lib/workoutSetSync'
import { newLocalId, type QueuedSet } from '../lib/offlineSetQueue'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { localShortDate } from '../lib/dates'
import { PageHeader } from '../components/PageHeader'
import { SectionCard } from '../components/SectionCard'
import { Spinner } from '../components/Spinner'
import { Plus, Check, Trash2, Timer, Calculator, ChevronRight, TrendingUp } from 'lucide-react'
import { cn } from '../lib/utils'

// ────────────────────────────────────────────────────────────────────────────
//  Types
// ────────────────────────────────────────────────────────────────────────────

interface Exercise {
  id: string
  name: string
  code: string
  subcategory: string | null
}

type SetType = 'straight' | 'superset' | 'dropset' | 'myorep'

interface LoggedSet {
  id?: string
  set_index: number
  weight_kg: number | null
  reps: number | null
  rpe: number | null
  rir: number | null      // Reps in reserve: preferred proximity-to-failure metric for hypertrophy
  set_type: SetType
  is_warmup: boolean
  saved: boolean
  pending?: boolean
  queueId?: string
  pr?: boolean
  e1rm?: number | null
}

// Set-type cycle + display metadata. Tap the chip to advance through types.
const SET_TYPE_ORDER: SetType[] = ['straight', 'superset', 'dropset', 'myorep']
const SET_TYPE_META: Record<SetType, { label: string; short: string; cls: string }> = {
  straight: { label: 'Straight set', short: '-',  cls: 'bg-miami-violet/15 text-miami-text/50' },
  superset: { label: 'Superset',     short: 'SS', cls: 'bg-miami/20 text-miami' },
  dropset:  { label: 'Drop set',     short: 'DS', cls: 'bg-yellow-tier-bg text-yellow-tier' },
  myorep:   { label: 'Myo-reps',     short: 'MR', cls: 'bg-miami-violet/25 text-miami-violet' },
}

interface ExerciseBlock {
  exercise: Exercise
  sets: LoggedSet[]
  history?: { weight_kg: number; reps: number; estimated_1rm_kg: number; performed_at: string }[]
}

// ────────────────────────────────────────────────────────────────────────────
//  Plate calculator (per side)
// ────────────────────────────────────────────────────────────────────────────

const KG_PLATES = [25, 20, 15, 10, 5, 2.5, 1.25, 0.5]
const LB_PLATES = [45, 35, 25, 10, 5, 2.5]

function platesForSide(targetKg: number, unit: 'kg' | 'lb'): { plate: number; count: number }[] {
  if (!targetKg || targetKg <= 0) return []
  const barKg = unit === 'kg' ? 20 : 20.4 // 45lb bar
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

// ────────────────────────────────────────────────────────────────────────────
//  Rest Timer
// ────────────────────────────────────────────────────────────────────────────

function RestTimer({ seconds, onDone }: { seconds: number; onDone: () => void }) {
  const [remaining, setRemaining] = useState(seconds)
  useEffect(() => {
    if (remaining <= 0) { onDone(); return }
    const t = setTimeout(() => setRemaining(r => r - 1), 1000)
    return () => clearTimeout(t)
  }, [remaining, onDone])

  const mm = Math.floor(remaining / 60)
  const ss = (remaining % 60).toString().padStart(2, '0')
  const pct = Math.max(0, (remaining / seconds) * 100)

  return (
    <div role="timer" aria-label="Rest timer" className="flex items-center gap-4 bg-miami-ink border border-white/15 rounded-xl px-4 py-3">
      <div className="flex items-center gap-2 text-miami-text/75 text-sm shrink-0">
        <Timer size={16} /> Rest
      </div>
      <div className="font-display font-bold text-2xl text-miami-text tabular-nums">{mm}:{ss}</div>
      <div className="flex-1 h-1.5 bg-white/10 rounded-full overflow-hidden">
        <div className="h-full bg-white/60 transition-all duration-1000" style={{ width: pct + '%' }} />
      </div>
      <button onClick={onDone} className="btn-secondary shrink-0">Skip</button>
    </div>
  )
}

// ────────────────────────────────────────────────────────────────────────────
//  Main page
// ────────────────────────────────────────────────────────────────────────────

export function WorkoutLogger() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const { user } = useAuth()
  const userId = user?.id
  const scope = params.get('w') || 'manual'

  const [loading, setLoading] = useState(true)
  // F-04: the old default 'manual-<ts>' is not a uuid, so every log_set failed with 22P02. A real
  // workouts row is created lazily on the first save (see ensureWorkout) when no ?w= id was passed.
  const workoutIdRef = useRef<string | null>(params.get('w'))
  const createWorkoutRef = useRef<boolean>(!params.get('w'))
  const savingRef = useRef(false)
  const restoredRef = useRef<string | null>(null)
  const [pendingCount, setPendingCount] = useState(0)
  const [syncMessage, setSyncMessage] = useState('')
  const [saveError, setSaveError] = useState<string | null>(null)
  const [workoutName] = useState<string>(cleanTemplateText(params.get('name')) || `Workout ${localShortDate()}`)
  const [exercises, setExercises] = useState<Exercise[]>([])
  const [blocks, setBlocks] = useState<ExerciseBlock[]>([])
  const [showExercisePicker, setShowExercisePicker] = useState(false)
  const [unit, setUnit] = useState<'kg' | 'lb'>('lb')
  const [restRunning, setRestRunning] = useState(false)
  const [restSeconds, setRestSeconds] = useState(180)
  const [showCalc, setShowCalc] = useState<number | null>(null)
  const [pickerSearch, setPickerSearch] = useState('')
  // Active mesocycle → drives the default RIR target for new sets.
  const [meso, setMeso] = useState<{ name: string; current_week: number; weeks: number } | null>(null)

  // Load all BB techniques as exercise picker source + the active mesocycle
  useEffect(() => {
    let alive = true
    ;(async () => {
      const [{ data: techs }, { data: mesoRows }] = await Promise.all([
        supabase
          .from('techniques')
          .select('id, name, code, subcategory, sport')
          .eq('sport', 'bodybuilding')
          .order('subcategory', { ascending: true, nullsFirst: false })
          .order('name'),
        supabase
          .from('mesocycles')
          .select('name, current_week, weeks')
          .eq('status', 'active')
          .order('created_at', { ascending: false })
          .limit(1),
      ])
      if (!alive) return
      if (techs) {
        setExercises(techs as Exercise[])
        try { localStorage.setItem('romrx.bb.workoutExercises.v1', JSON.stringify(techs)) } catch { /* cache is optional */ }
      } else {
        try {
          const cached = localStorage.getItem('romrx.bb.workoutExercises.v1')
          if (cached) setExercises(JSON.parse(cached) as Exercise[])
        } catch { /* cache is optional */ }
      }
      setMeso((mesoRows?.[0] as { name: string; current_week: number; weeks: number }) ?? null)
      setLoading(false)
    })()
    return () => { alive = false }
  }, [])

  // Default RIR target derived from the active mesocycle week (mirrors
  // MyGame's weekPlan): accumulation 3 → build 2 → overreach 1 → deload 4.
  const targetRir = useMemo<number | null>(() => {
    if (!meso) return null
    if (meso.current_week === meso.weeks) return 4 // deload
    const progress = (meso.current_week - 1) / Math.max(1, meso.weeks - 1)
    if (progress < 0.34) return 3
    if (progress < 0.67) return 2
    return 1
  }, [meso])

  const addExercise = async (ex: Exercise) => {
    // Load last 5 sessions for this exercise
    let history: unknown = null
    if (navigator.onLine !== false) {
      try {
        const response = await supabase.rpc('get_exercise_history', {
          p_exercise_name: ex.name,
          p_limit: 30,
        })
        history = response.data
      } catch { /* history is optional when offline */ }
    }
    setBlocks(b => [
      ...b,
      {
        exercise: ex,
        sets: [{ set_index: 1, weight_kg: null, reps: null, rpe: null, rir: targetRir, set_type: 'straight', is_warmup: false, saved: false }],
        history: (history ?? []) as ExerciseBlock['history'],
      },
    ])
    setShowExercisePicker(false)
    setPickerSearch('')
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
              group = { exercise: q.exercise, sets: [] }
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
      const item: QueuedSet = {
        id: newLocalId(),
        userId,
        workoutId: wid,
        createWorkout: createWorkoutRef.current,
        workoutName,
        scope,
        exercise: block.exercise,
        payload: {
          // exercise_id references workout_exercises (a template row), not techniques; the lift is identified by technique + name.
          p_exercise_id: null,
          p_exercise_name: block.exercise.name,
          p_set_index: set.set_index,
          p_weight_kg: weightKg,
          p_reps: set.reps,
          p_rpe: set.rpe,
          p_rir: set.rir,
          p_is_warmup: set.is_warmup,
          p_notes: null,
          p_technique_id: block.exercise.id,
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
      // Start rest timer if not warmup
      if (!set.is_warmup) setRestRunning(true)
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

  if (loading) return <Spinner />

  const filteredExercises = exercises.filter(e =>
    !pickerSearch || e.name.toLowerCase().includes(pickerSearch.toLowerCase()) ||
    (e.subcategory ?? '').toLowerCase().includes(pickerSearch.toLowerCase())
  )

  return (
    <div className="space-y-5 max-w-4xl">
      <PageHeader
        title={workoutName}
        subtitle={`${blocks.length} ${blocks.length === 1 ? 'exercise' : 'exercises'} · ${totalSets} working sets · ${Math.round(unit === 'lb' ? totalVolume / 0.453592 : totalVolume).toLocaleString()} ${unit} volume`}
        action={
          <div className="flex gap-2">
            <button
              type="button"
              aria-label={'Weight unit: ' + unit + '. Switch units'}
              onClick={() => setUnit(u => u === 'kg' ? 'lb' : 'kg')}
              className="btn-secondary min-w-[44px] uppercase"
            >
              {unit.toUpperCase()}
            </button>
            <button
              onClick={() => navigate('/dashboard/my-game')}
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
        // Most recent session for inline "last time" reference.
        const lastSession = block.history && block.history.length > 0
          ? [...block.history].sort((a, b) => +new Date(b.performed_at) - +new Date(a.performed_at))[0]
          : null
        const fmtW = (kg: number) => Math.round(unit === 'lb' ? kg / 0.453592 : kg)
        return (
          <SectionCard key={bi}>
            <div className="flex items-start justify-between mb-3">
              <div>
                <div className="text-base font-semibold text-miami-text">{block.exercise.name}</div>
                <div className="text-xs text-miami-text/60 mt-0.5">{block.exercise.subcategory ?? 'General'}</div>
                {lastSession && (
                  <div className="text-xs text-miami-text/75 mt-1 inline-flex items-center gap-1">
                    <TrendingUp size={11} /> Last time: {fmtW(lastSession.weight_kg)} {unit} × {lastSession.reps}
                  </div>
                )}
              </div>
              {lastBest != null && (
                <div className="text-right">
                  <div className="text-xs text-miami-text/70">Best e1RM</div>
                  <div className="text-sm font-bold text-miami-text tabular-nums">
                    {Math.round(unit === 'lb' ? lastBest / 0.453592 : lastBest)} {unit}
                  </div>
                </div>
              )}
            </div>

            <table className="workout-sets w-full text-sm">
              <thead>
                <tr className="text-xs font-medium text-miami-text/75">
                  <th className="text-left pb-2 w-8">#</th>
                  <th className="text-left pb-2 w-12">Type</th>
                  <th className="text-left pb-2">Weight ({unit})</th>
                  <th className="text-left pb-2">Reps</th>
                  <th className="text-left pb-2" title="Reps in reserve: how many reps you left in the tank">RIR</th>
                  <th className="text-left pb-2">RPE</th>
                  <th className="text-left pb-2 w-12"></th>
                  <th className="text-left pb-2 w-8"></th>
                </tr>
              </thead>
              <tbody>
                {block.sets.map((s, si) => (
                  <tr key={si} className={cn('border-t border-miami-violet/10', s.saved && 'bg-emerald-400/5')}>
                    <td className="py-2" data-label="Set">
                      <button
                        onClick={() => updateSet(bi, si, { is_warmup: !s.is_warmup })}
                        className={cn(
                          'w-11 h-11 rounded-full text-xs font-bold flex items-center justify-center',
                          s.is_warmup ? 'bg-amber-400/15 text-amber-300' : 'bg-white/10 text-miami-text'
                        )}
                        aria-label={'Set ' + s.set_index + (s.is_warmup ? ', warmup' : ', working set') + '. Toggle warmup'}
                        title={s.is_warmup ? 'Warmup' : 'Working set'}
                      >
                        {s.is_warmup ? 'W' : s.set_index}
                      </button>
                    </td>
                    <td className="py-2" data-label="Type">
                      <button
                        onClick={() => {
                          const idx = SET_TYPE_ORDER.indexOf(s.set_type)
                          const nextType = SET_TYPE_ORDER[(idx + 1) % SET_TYPE_ORDER.length]
                          updateSet(bi, si, { set_type: nextType, saved: false })
                        }}
                        disabled={s.saved}
                        title={SET_TYPE_META[s.set_type].label + ': tap to change'}
                        className={cn(
                          'min-h-[44px] px-1.5 py-1 rounded-lg text-xs font-semibold uppercase tracking-wide min-w-[44px]',
                          SET_TYPE_META[s.set_type].cls,
                          s.saved && 'opacity-70',
                        )}
                      >
                        <span className="sm:hidden">{SET_TYPE_META[s.set_type].label}</span>
                        <span className="hidden sm:inline">{SET_TYPE_META[s.set_type].short}</span>
                      </button>
                    </td>
                    <td className="py-2" data-label="Weight">
                      <input
                        type="number"
                        inputMode="decimal"
                        step="0.5"
                        value={s.weight_kg ?? ''}
                        onChange={e => updateSet(bi, si, { weight_kg: e.target.value === '' ? null : Number(e.target.value), saved: false })}
                        disabled={s.saved}
                        aria-label={'Weight' + ", set " + s.set_index} className="w-20 min-h-[44px] bg-miami-bg border border-white/15 rounded-lg px-2 py-1 text-miami-text tabular-nums outline-none disabled:opacity-60"
                      />
                    </td>
                    <td className="py-2" data-label="Reps">
                      <input
                        type="number"
                        inputMode="numeric"
                        value={s.reps ?? ''}
                        onChange={e => updateSet(bi, si, { reps: e.target.value === '' ? null : Number(e.target.value), saved: false })}
                        disabled={s.saved}
                        aria-label={'Reps' + ", set " + s.set_index} className="w-16 min-h-[44px] bg-miami-bg border border-white/15 rounded-lg px-2 py-1 text-miami-text tabular-nums outline-none disabled:opacity-60"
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
                        aria-label={'RIR' + ", set " + s.set_index} className="w-16 min-h-[44px] bg-miami-bg border border-white/15 rounded-lg px-2 py-1 text-miami-text tabular-nums outline-none disabled:opacity-60"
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
                        aria-label={'RPE' + ", set " + s.set_index} className="w-16 min-h-[44px] bg-miami-bg border border-white/15 rounded-lg px-2 py-1 text-miami-text tabular-nums outline-none disabled:opacity-60"
                      />
                    </td>
                    <td className="py-2">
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
                          onClick={() => saveSet(bi, si)}
                          disabled={s.weight_kg == null || s.reps == null}
                          className="min-h-[44px] min-w-[44px] px-3 py-1 rounded-lg bg-[#C81255] hover:bg-[#A80E47] text-white text-xs font-semibold disabled:opacity-40"
                        >
                          Save
                        </button>
                      )}
                    </td>
                    <td className="py-2">
                      {!s.saved && (
                        <button onClick={() => removeSet(bi, si)} aria-label={"Remove set " + s.set_index} className="w-11 h-11 inline-flex items-center justify-center rounded-lg text-miami-text/65 hover:text-red-300 hover:bg-white/5">
                          <Trash2 size={14} />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="flex gap-2 mt-3">
              <button
                onClick={() => addSet(bi)}
                className="btn-secondary inline-flex items-center gap-1.5"
              >
                <Plus size={12} /> Add set
              </button>
              <button
                onClick={() => setShowCalc(showCalc === bi ? null : bi)}
                className="btn-secondary inline-flex items-center gap-1.5"
              >
                <Calculator size={12} /> Plates
              </button>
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
                          {p.count} × {p.plate}{unit}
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
          onClick={() => setShowExercisePicker(true)}
          className="w-full min-h-[48px] py-3 rounded-xl border border-dashed border-white/25 text-miami-text/85 hover:border-white/40 hover:bg-white/5 transition-colors inline-flex items-center justify-center gap-2"
        >
          <Plus size={16} /> Add another exercise
        </button>
      )}

      {showExercisePicker && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-6" onClick={() => setShowExercisePicker(false)}>
          <div className="bg-miami-ink border border-miami-violet/30 rounded-t-2xl sm:rounded-2xl w-full max-w-2xl max-h-[80vh] flex flex-col" onClick={e => e.stopPropagation()}>
            <div className="p-4 border-b border-miami-violet/20">
              <input
                autoFocus
                placeholder="Search exercises..." aria-label="Search exercises"
                value={pickerSearch}
                onChange={e => setPickerSearch(e.target.value)}
                className="w-full bg-miami-bg border border-miami-violet/20 rounded-lg px-3 py-2 text-miami-text focus:border-miami-violet outline-none"
              />
            </div>
            <div className="flex-1 overflow-y-auto p-2">
              {filteredExercises.slice(0, 60).map(ex => (
                <button
                  key={ex.id}
                  onClick={() => addExercise(ex)}
                  className="w-full text-left p-3 hover:bg-miami-violet/10 rounded-lg flex items-center justify-between"
                >
                  <div>
                    <div className="text-miami-text font-medium">{ex.name}</div>
                    <div className="text-xs text-miami-text/50">{ex.subcategory ?? 'General'}</div>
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

      {restRunning && (
        <RestTimer seconds={restSeconds} onDone={() => setRestRunning(false)} />
      )}

      {/* Rest preset bar */}
      {blocks.length > 0 && (
        <div className="flex flex-wrap gap-2 items-center text-sm text-miami-text/75 pt-2">
          <span>Rest preset:</span>
          {[60, 90, 120, 180, 240].map(s => (
            <button
              key={s}
              onClick={() => { setRestSeconds(s); setRestRunning(true) }}
              className={cn(
                'min-h-[44px] min-w-[44px] px-2 rounded-lg border',
                restSeconds === s ? 'bg-white/15 border-white/30 text-white' : 'border-white/10 text-miami-text/80 hover:bg-white/5'
              )}
            >
              {s < 120 ? `${s}s` : `${s/60}m`}
            </button>
          ))}
          <span className="text-miami-text/70 sm:ml-2 inline-flex items-center gap-1"><TrendingUp size={12} /> volume {totalSets > 0 ? `${Math.round(unit === 'lb' ? totalVolume / 0.453592 : totalVolume).toLocaleString()} ${unit}` : '-'}</span>
        </div>
      )}
    </div>
  )
}
