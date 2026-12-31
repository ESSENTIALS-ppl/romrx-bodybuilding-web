import { ReadinessPlanIcon, ReadinessArrow } from './ReadinessPlanIcon'
import { ReadinessPrepIcon } from './ReadinessPrepIcon'
import questionConfig from '../data/readiness-questions.json'
import { ReadinessTipText } from './ReadinessTipText'
import { useEffect, useMemo, useState } from 'react'
import sportCopyData from '../data/readiness-sport-copy.json'
import {
  UNIFIED_QUESTIONS,
  mapConfiguredAnswers,
  GAUGE_SUGGESTIONS,
  bbDayLabel,
  buildBbPrepPlan,
  localDateKey,
  lookupMatrixResult,
  selectDailySuggestions,
  shouldShowDailyCheckin,
  type QuestionScore,
  type UnifiedAnswers,
  type UnifiedCheckinRecord,
  type UnifiedReadinessStorageAdapter,
} from '../lib/unifiedReadiness'

const SPORT_COPY = sportCopyData as {
  rows: Record<string, {
    dayFocus: string; headline: string; caption: string; levelName: string;
    displayTraining: string; getReady: string; standardDay?: {
      dayFocus?: string; headline: string; caption: string; levelName?: string;
      displayTraining: string; getReady: string
    }
  }>
  prepBlocks: Record<string, { title: string; detail: string; extraLightDetail?: string }>
  dayLabels?: Record<string, string>
}

interface BbReadinessCheckinProps {
  userId?: string
  adapter: UnifiedReadinessStorageAdapter
  muscleGroups?: string[]
  planJoints?: string[]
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
  planJoints = [],

  firstCompoundName,
  onSaved,
  onChangeLift,
}: BbReadinessCheckinProps) {
  const today = useMemo(() => localDateKey(), [])
  const [loaded, setLoaded] = useState(false)
  const [todayRow, setTodayRow] = useState<UnifiedCheckinRecord | null>(null)
  const [skippedToday, setSkippedToday] = useState(false)
  const [step, setStep] = useState<FlowStep>('checkin')
  const [answers, setAnswers] = useState<Partial<Record<string, QuestionScore>>>({})
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!userId) return
    let active = true
    adapter.getToday(userId, today).then((row) => {
      if (!active) return
      setTodayRow(row)
      setLoaded(true)
    })
    return () => { active = false }
  }, [adapter, userId, today])

  if (!loaded || !userId || step === 'done') return null
  if (step === 'checkin' && !shouldShowDailyCheckin(userId, todayRow, skippedToday)) return null

  const mappedAnswers = mapConfiguredAnswers(answers)
  const allAnswered = mappedAnswers !== null

  const handleSelect = (key: string, score: QuestionScore) => {
    setAnswers((prev) => ({ ...prev, [key]: score }))
  }

  const handleSubmit = async () => {
    if (!mappedAnswers || saving) return
    setSaving(true)
    try {
      const extras = muscleGroups.length > 0 ? { muscle_groups: muscleGroups } : {}
      const rec = await adapter.saveToday(userId, mappedAnswers, extras, today)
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


  if (step === 'checkin') {
    return (
      <section
        className="rounded-2xl border border-white/15 bg-miami-ink p-3 sm:p-5 space-y-5 text-miami-text"
        data-testid="bb-readiness-checkin"
        aria-label="Daily check-in"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-miami-teal">Start Workout</p>
            <h2 className="font-display text-[36px] leading-none uppercase text-white mt-1">Today's check-in</h2>
          </div>
          <span className="ml-auto shrink-0 text-xs text-miami-text/60">{questionConfig.ui.frequency}</span>
          
        </div>

        <div className="space-y-4">
          {UNIFIED_QUESTIONS.map((q) => (
            <div key={q.id} className="space-y-2" role="radiogroup" aria-label={q.prompt}>
              <div className="flex items-baseline justify-between gap-x-3 gap-y-1">
                <p className="text-sm font-semibold text-white">{q.prompt}</p>
                {q.showPlanJoints && planJoints.length > 0 && (
                  <p className="ml-auto shrink-0 whitespace-nowrap text-right text-[13px] font-medium text-miami-teal" data-testid="bb-plan-joints">{planJoints.join(', ')}</p>
                )}
              </div>
              <div className="grid grid-cols-4 gap-1.5 sm:gap-2">
                {q.choices.map(({ label, icon, score }) => {
                  
                  const selected = answers[q.id] === score
                  return (
                    <button
                      key={label}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => handleSelect(q.id, score)}
                      className={`flex flex-col items-center justify-center gap-1.5 rounded-xl border px-1 py-3 sm:p-3 min-w-0 text-center transition min-h-[76px] ${
                        selected
                          ? 'border-miami bg-miami text-white ring-1 ring-miami'
                          : 'border-white/15 bg-white/5 text-miami-text hover:border-white/30'
                      }`}
                    >
                      <span
                        className={'w-[34px] h-[34px] shrink-0 flex items-center justify-center [&>svg]:w-full [&>svg]:h-full ' + (selected ? 'text-white' : 'text-miami-teal')}
                        dangerouslySetInnerHTML={{ __html: icon }}
                      />
                      <span className="text-xs font-medium leading-tight">{label}</span>
                    </button>
                  )
                })}
              </div>
            </div>
          ))}
        </div>

        <div className="flex flex-col items-center gap-2">
          <button
            type="button"
            disabled={!allAnswered || saving}
            onClick={handleSubmit}
            data-testid="bb-readiness-submit"
            className="w-full rounded-xl bg-miami px-5 py-3 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-40 inline-flex items-center justify-center gap-2"
          >
            {saving ? 'Saving...' : questionConfig.ui.submit}
          <ReadinessArrow />
          </button>
          <button
            type="button"
            onClick={handleSkip}
            className="text-xs font-medium text-miami-teal hover:text-white underline underline-offset-2 min-h-[36px] px-1 text-center text-center font-semibold"
            data-testid="bb-readiness-skip"
          >
            {questionConfig.ui.skip}
          </button>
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
  const configuredCopy = SPORT_COPY.rows[entry.resultId]
  const copy = dayLabel === 'Standard Day' && configuredCopy.standardDay
    ? { ...configuredCopy, ...configuredCopy.standardDay }
    : configuredCopy
  const prepPlan = buildBbPrepPlan(todayAnswers)
  const dayLabelName = SPORT_COPY.dayLabels?.[dayLabel === 'Pump Day' ? 'pump' : dayLabel === 'Push Day' ? 'push' : 'standard'] ?? dayLabel
  // Result card plan name, as in the approved v4b mockup. Other rows have no approved plan name, so the warm-up block title is shown.
  const bbPlanName = entry.resultId === 'l2-sleep'
    ? 'Easy Build and Ramp-Up'
    : prepPlan.blocks.length === 1 && prepPlan.blocks[0].id === 'bb-ramp-up'
      ? 'Ramp-Up Sets'
      : (prepPlan.blocks.find((block) => block.kind === 'warmup') ?? prepPlan.blocks[0]).title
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
      <section className="rounded-2xl border border-white/15 bg-miami-ink p-3 sm:p-5 space-y-5 text-miami-text" data-testid="bb-readiness-result">
        <div className="flex items-center justify-between gap-2">
          <p className="font-display text-[36px] leading-none uppercase text-white">Your results</p>
          <span className="rounded-full bg-[#351326] px-3 py-1 text-xs font-semibold text-white">{copy.levelName}</span>
        </div>

        <div className="rounded-xl border border-white/10 bg-white/5 p-4 space-y-2">
          <h2 data-result-part="headline" className="font-display text-[36px] leading-none uppercase text-[#FF5C98] [text-wrap:balance]">{copy.headline}</h2>
          <p className="text-sm text-miami-text/80" data-result-part="caption">{copy.caption}</p>
        </div>

        <div className="rounded-xl border border-transparent bg-[#2B1025] p-4 space-y-3" data-result-part="prep">
          <div className="flex items-center gap-3" data-result-part="plan-row">
            <ReadinessPlanIcon name={bbPlanName === 'Ramp-Up Sets' ? 'bb-barbell' : 'bb-prep-stairs'} />
            <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display text-[21px] leading-tight uppercase font-bold text-white">{bbPlanName}</h3>
            <span className="text-xs font-semibold text-[#FF8DB4]">{prepPlan.totalMinutes} min</span>
          </div>
          <p className="text-xs text-miami-text/80" data-result-part="prep-detail">{copy.getReady.replace(' Add the extra light ramp set only if Sleep is Trash.', '')}</p>

          </div>
          </div>

          <div className="border-t border-white/10 pt-3 space-y-1" data-result-part="training-row">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold uppercase tracking-wider text-miami-text/60">Today's lifting</span>
            <h3 className="font-display text-[21px] leading-tight uppercase font-bold text-white">{dayLabelName}</h3>
          </div>
          <p className="text-xs text-miami-text/80" data-result-part="training">{copy.displayTraining.startsWith(dayLabelName + '. ') ? copy.displayTraining.slice(dayLabelName.length + 2) : copy.displayTraining}</p>
          {firstCompoundName && (
            <div className="flex items-center justify-between text-xs text-miami-text/60 pt-1">
              <span>First lift: {firstCompoundName}</span>
              {onChangeLift && (
                <button type="button" onClick={onChangeLift} className="text-miami-teal hover:underline">
                  Change
                </button>
              )}
            </div>
          )}
        </div>
        </div>

        {tips.length > 0 && (
          <div className="space-y-2">
            <h3 className="font-display text-[23px] leading-tight uppercase font-bold text-white">Tips for today</h3>
            <ul className="rounded-xl border border-white/10 divide-y divide-white/10 bg-white/5">
              {tips.map((tip) => {
                return (
                  <li key={tip.id} className="px-3.5 py-2.5">
                    <div className="text-sm text-miami-text"><ReadinessTipText entry={tip} /></div>
                  </li>
                )
              })}
            </ul>
          </div>
        )}

        <div className="flex flex-col items-center gap-2">
          <button
            type="button"
            onClick={() => setStep('prep')}
            data-testid="bb-readiness-to-prep"
            className="w-full rounded-xl bg-miami px-5 py-3 text-sm font-semibold text-white hover:opacity-90 inline-flex items-center justify-center gap-2"
          >
            Get ready to lift
          <ReadinessArrow />
          </button>
          <button
            type="button"
            onClick={() => setStep('done')}
            className="text-[13px] text-miami-text/70 text-center min-h-[28px]"
          >
            <span><span className="text-miami-teal font-semibold underline underline-offset-2">Skip prep</span> and go to Ramp-Up</span>
          </button>
        </div>
      </section>
    )
  }

  return (
    <section className="rounded-2xl border border-white/15 bg-miami-ink p-5 space-y-4 text-miami-text" data-testid="bb-readiness-prep">
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-miami-teal">Get ready to lift</p>
          <h2 className="text-lg font-bold text-white mt-0.5">{dayLabelName} warm-up</h2>
        </div>
        <span className="text-xs font-semibold text-[#FF8DB4]">{prepPlan.totalMinutes} min</span>
      </div>

      <div className="space-y-2.5">
        {prepPlan.blocks.map((block) => (
          <div key={block.id} className="rounded-xl border border-white/10 bg-white/5 p-3 space-y-1">
            <div className="flex items-center justify-between gap-2">
              <h3 className="flex items-center gap-2 text-sm font-bold text-white"><ReadinessPrepIcon id={block.id} />{SPORT_COPY.prepBlocks[block.id].title}</h3>
              <span className="text-xs font-semibold text-miami-teal">{block.minutes} min</span>
            </div>
            <p className="text-xs text-miami-text/80">{block.id === 'bb-ramp-up' && todayRow.sleep_score === 1 ? SPORT_COPY.prepBlocks[block.id].extraLightDetail : SPORT_COPY.prepBlocks[block.id].detail}</p>
          </div>
        ))}
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center gap-3 pt-1">
        <button
          type="button"
          onClick={() => setStep('done')}
          className="rounded-xl bg-miami px-5 py-3 text-sm font-semibold text-white hover:opacity-90"
        >
          Go to Ramp-Up
        </button>
        <a
          href="https://romrx.io/dashboard/fuel"
          target="_blank"
          rel="noopener noreferrer"
          className="text-xs text-miami-teal hover:underline sm:ml-auto"
        >
          My Fuel in ROMRx Base
        </a>
      </div>
    </section>
  )
}
