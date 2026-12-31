import { useEffect, useMemo, useState } from 'react'
import sportCopyData from '../data/readiness-sport-copy.json'
import {
  UNIFIED_QUESTIONS,
  UNIFIED_OPTION_SVGS,
  GAUGE_SUGGESTIONS,
  bbDayLabel,
  buildBbPrepPlan,
  localDateKey,
  lookupMatrixResult,
  selectDailySuggestions,
  suggestionDisplayText,
  shouldShowDailyCheckin,
  loadDailyChecklistTicks,
  toggleDailyChecklistTick,
  type QuestionKey,
  type QuestionScore,
  type UnifiedAnswers,
  type UnifiedCheckinRecord,
  type UnifiedReadinessStorageAdapter,
} from '../lib/unifiedReadiness'

const SPORT_COPY = sportCopyData as { rows: Record<string, { summary: string }> }

interface BbReadinessCheckinProps {
  userId?: string
  adapter: UnifiedReadinessStorageAdapter
  muscleGroups?: string[]
  workoutTitle?: string
  mesoWeekLabel?: string | null
  firstCompoundName?: string | null
  onSaved?: () => void
  onChangeLift?: () => void
}

type FlowStep = 'checkin' | 'result' | 'prep' | 'done'

export function BbReadinessCheckin({
  userId,
  adapter,
  muscleGroups = [],
  workoutTitle,
  firstCompoundName,
  onSaved,
  onChangeLift,
}: BbReadinessCheckinProps) {
  const today = useMemo(() => localDateKey(), [])
  const [loaded, setLoaded] = useState(false)
  const [todayRow, setTodayRow] = useState<UnifiedCheckinRecord | null>(null)
  const [skippedToday, setSkippedToday] = useState(false)
  const [step, setStep] = useState<FlowStep>('checkin')
  const [answers, setAnswers] = useState<Partial<UnifiedAnswers>>({})
  const [saving, setSaving] = useState(false)
  const [ticks, setTicks] = useState<string[]>([])

  useEffect(() => {
    if (!userId) {
      setLoaded(true)
      return
    }
    let active = true
    adapter.getToday(userId, today).then((row) => {
      if (!active) return
      setTodayRow(row)
      setTicks(loadDailyChecklistTicks('bodybuilding', userId, today))
      setLoaded(true)
    })
    return () => { active = false }
  }, [adapter, userId, today])

  if (!loaded || !userId || step === 'done') return null
  if (step === 'checkin' && !shouldShowDailyCheckin(userId, todayRow, skippedToday)) return null

  const allAnswered =
    answers.body != null && answers.energy != null && answers.sleep != null && answers.focus != null

  const handleSelect = (key: QuestionKey, score: QuestionScore) => {
    setAnswers((prev) => ({ ...prev, [key]: score }))
  }

  const handleSubmit = async () => {
    if (!allAnswered || saving) return
    setSaving(true)
    try {
      const extras = muscleGroups.length > 0 ? { muscle_groups: muscleGroups } : {}
      const rec = await adapter.saveToday(userId, answers as UnifiedAnswers, extras, today)
      setTodayRow(rec)
      onSaved?.()
      setStep('result')
    } finally {
      setSaving(false)
    }
  }

  const handleSkip = () => {
    // Skip writes NOTHING to localStorage or RPC and proceeds to Ramp-Up
    setSkippedToday(true)
    setStep('done')
  }

  const handleTick = (id: string) => {
    setTicks(toggleDailyChecklistTick('bodybuilding', userId, id, today))
  }

  if (step === 'checkin') {
    return (
      <section
        className="rounded-2xl border border-miami-border bg-miami-surface p-5 space-y-5 text-miami-text"
        data-testid="bb-readiness-checkin"
        aria-label="Daily check-in"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-miami-cyan">Before you lift</p>
            <h2 className="text-xl font-bold text-white mt-0.5">Daily check-in</h2>
          </div>
          <button
            type="button"
            onClick={handleSkip}
            className="text-xs font-medium text-miami-text/70 hover:text-white underline underline-offset-2 min-h-[36px] px-1"
            data-testid="bb-readiness-skip"
          >
            Skip prep and go to Ramp-Up
          </button>
        </div>

        <div className="space-y-4">
          {UNIFIED_QUESTIONS.map((q) => (
            <div key={q.key} className="space-y-2" role="radiogroup" aria-label={q.prompt}>
              <p className="text-sm font-semibold text-white">{q.prompt}</p>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {q.options.map((label, idx) => {
                  const score = (idx + 1) as QuestionScore
                  const selected = answers[q.key] === score
                  return (
                    <button
                      key={label}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => handleSelect(q.key, score)}
                      className={`flex flex-col items-center justify-center gap-1.5 rounded-xl border p-3 text-center transition min-h-[76px] ${
                        selected
                          ? 'border-miami-cyan bg-miami-cyan/15 text-miami-cyan ring-1 ring-miami-cyan'
                          : 'border-white/15 bg-white/5 text-miami-text hover:border-white/30'
                      }`}
                    >
                      <span
                        className="w-7 h-7 flex items-center justify-center"
                        dangerouslySetInnerHTML={{ __html: UNIFIED_OPTION_SVGS[q.key][idx] }}
                      />
                      <span className="text-xs font-medium leading-tight">{label}</span>
                    </button>
                  )
                })}
              </div>
            </div>
          ))}
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
          <button
            type="button"
            disabled={!allAnswered || saving}
            onClick={handleSubmit}
            data-testid="bb-readiness-submit"
            className="rounded-xl bg-miami-pink px-5 py-3 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-40"
          >
            {saving ? 'Saving...' : 'See your result'}
          </button>
          <a
            href="https://romrx.io/dashboard/fuel"
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs text-miami-cyan hover:underline sm:ml-auto"
          >
            My Fuel in ROMRx Base
          </a>
        </div>
      </section>
    )
  }

  if (!todayRow) return null
  const todayAnswers: UnifiedAnswers = {
    body: todayRow.body_score,
    energy: todayRow.energy_score,
    sleep: todayRow.sleep_score,
    focus: todayRow.focus_score,
  }
  const entry = lookupMatrixResult(todayRow.overall_level, todayRow.driver)
  const dayLabel = bbDayLabel(todayAnswers)
  const copySummary = SPORT_COPY.rows[entry.resultId]?.summary ?? entry.trainingAdjustment
  const prepPlan = buildBbPrepPlan(todayAnswers)
  const tips = selectDailySuggestions(
    GAUGE_SUGGESTIONS.entries,
    todayRow.overall_level,
    userId,
    today,
    3,
    todayRow.driver,
  )

  if (step === 'result') {
    return (
      <section className="rounded-2xl border border-miami-border bg-miami-surface p-5 space-y-5 text-miami-text" data-testid="bb-readiness-result">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-bold uppercase tracking-wider text-miami-cyan">{dayLabel}</p>
          <span className="rounded-full bg-white/10 px-3 py-1 text-xs font-semibold text-white">{entry.levelName}</span>
        </div>

        <div className="space-y-1">
          <h2 className="text-xl font-bold text-white">{entry.headline}</h2>
          <p className="text-sm text-miami-text/80">{entry.caption}</p>
        </div>

        <div className="rounded-xl border border-white/10 bg-white/5 p-4 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-white">{workoutTitle || "Today's lifting"}</h3>
            <span className="text-xs font-semibold text-miami-cyan">{prepPlan.totalMinutes} min</span>
          </div>
          <p className="text-xs text-miami-text/80">{copySummary}</p>
          {firstCompoundName && (
            <div className="flex items-center justify-between text-xs text-miami-text/60 pt-1">
              <span>First lift: {firstCompoundName}</span>
              {onChangeLift && (
                <button type="button" onClick={onChangeLift} className="text-miami-cyan hover:underline">
                  Change
                </button>
              )}
            </div>
          )}
        </div>

        {tips.length > 0 && (
          <div className="space-y-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-miami-text/60">Tips for today</h3>
            <ul className="space-y-2">
              {tips.map((tip) => {
                const checked = ticks.includes(tip.id)
                return (
                  <li key={tip.id}>
                    <label className="flex items-start gap-2.5 text-sm text-miami-text/90 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => handleTick(tip.id)}
                        className="mt-1 rounded border-white/30 bg-transparent text-miami-cyan focus:ring-miami-cyan"
                      />
                      <span className={checked ? 'line-through text-miami-text/40' : ''}>{suggestionDisplayText(tip)}</span>
                    </label>
                  </li>
                )
              })}
            </ul>
          </div>
        )}

        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
          <button
            type="button"
            onClick={() => setStep('prep')}
            data-testid="bb-readiness-to-prep"
            className="rounded-xl bg-miami-pink px-5 py-3 text-sm font-semibold text-white hover:opacity-90"
          >
            Get ready to lift ({prepPlan.totalMinutes} min)
          </button>
          <button
            type="button"
            onClick={() => setStep('done')}
            className="text-xs text-miami-text/70 hover:text-white underline underline-offset-2 sm:ml-auto"
          >
            Skip prep and go to Ramp-Up
          </button>
        </div>
      </section>
    )
  }

  return (
    <section className="rounded-2xl border border-miami-border bg-miami-surface p-5 space-y-4 text-miami-text" data-testid="bb-readiness-prep">
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-miami-cyan">Get ready to lift</p>
          <h2 className="text-lg font-bold text-white mt-0.5">{dayLabel} warm-up</h2>
        </div>
        <span className="text-xs font-semibold text-miami-cyan">{prepPlan.totalMinutes} min</span>
      </div>

      <div className="space-y-2.5">
        {prepPlan.blocks.map((block) => (
          <div key={block.id} className="rounded-xl border border-white/10 bg-white/5 p-3 space-y-1">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-white">{block.title}</h3>
              <span className="text-xs font-semibold text-miami-cyan">{block.minutes} min</span>
            </div>
            <p className="text-xs text-miami-text/80">{block.detail}</p>
          </div>
        ))}
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center gap-3 pt-1">
        <button
          type="button"
          onClick={() => setStep('done')}
          className="rounded-xl bg-miami-pink px-5 py-3 text-sm font-semibold text-white hover:opacity-90"
        >
          Go to Ramp-Up
        </button>
        <a
          href="https://romrx.io/dashboard/fuel"
          target="_blank"
          rel="noopener noreferrer"
          className="text-xs text-miami-cyan hover:underline sm:ml-auto"
        >
          My Fuel in ROMRx Base
        </a>
      </div>
    </section>
  )
}
