import { ReadinessTipText } from './ReadinessTipText'
import { ReadinessTipIcon } from './ReadinessTipIcon'
import { useEffect, useState } from 'react'
import {
  GAUGE_SUGGESTIONS,
  gaugeStateFromSummary,
  localDateKey,
  selectGaugeSuggestions,
  type UnifiedCheckinRecord,
  type GaugeLevel,
  type ReadinessAveragesSummary,
  type UnifiedReadinessStorageAdapter,
} from '../lib/unifiedReadiness'
import { BB_READINESS_ICONS, type BbReadinessIconName } from '../lib/bbReadinessIcons'

function halfDialPoint(v: number, r = 80, cx = 100, cy = 100) {
  const a = Math.PI * (1 - Math.max(0, Math.min(100, v)) / 100)
  return { x: cx + r * Math.cos(a), y: cy - r * Math.sin(a) }
}

const BB_DIAL_STOPS: readonly (readonly [number, string])[] = [
  [0, '#FF8AB5'],
  [1, '#FF2D78'],
]
const DIAL_TICKS = Array.from({ length: 11 }, (_, i) => i * 10)
const LEVEL_NAMES: Record<GaugeLevel, string> = {
  1: "Running on Empty",
  2: "Grinding",
  3: "On Track",
  4: "Firing",
}
const GAUGE_CAPTIONS: Partial<Record<GaugeLevel, string>> = {
  1: "You've been walking in drained. Fix the basics first.",
  2: "Getting it done, but you're leaving gains on the table.",
  3: "Solid habits. Your sessions are showing it.",
  4: "You're showing up ready. Keep stacking it.",
}

export function BbOutlineIcon({ name, size = 24, className = '' }: { name: BbReadinessIconName; size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
      dangerouslySetInnerHTML={{ __html: BB_READINESS_ICONS[name] }}
    />
  )
}

export function BbReadinessGaugeCard({
  userId,
  adapter,
  refreshKey = 0,
}: {
  userId?: string
  adapter: UnifiedReadinessStorageAdapter
  refreshKey?: number
}) {
  const today = localDateKey()
  const [summary, setSummary] = useState<ReadinessAveragesSummary | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [todayRow, setTodayRow] = useState<UnifiedCheckinRecord | null>(null)
  const [tipsKey, setTipsKey] = useState<string | null>(null)
  const requestKey = JSON.stringify([userId, today, refreshKey])

  useEffect(() => {
    if (!userId) return
    let active = true
    const averages = adapter.getAverages(userId, today)
    Promise.all([averages, adapter.getToday(userId, today).then(
      (row) => ({ ok: true as const, row }),
      () => ({ ok: false as const, row: null }),
    )]).then(([res, current]) => {
      if (!active) return
      setSummary(res)
      setTodayRow(current.row)
      setTipsKey(current.ok ? requestKey : null)
      setLoaded(true)
    })
    return () => { active = false }
  }, [userId, adapter, today, refreshKey, requestKey])

  if (!userId) return null
  const state = loaded ? gaugeStateFromSummary(summary, '7d') : { empty: true as const }
  const tips = !state.empty && tipsKey === requestKey
    ? selectGaugeSuggestions(GAUGE_SUGGESTIONS.entries, state.level, userId, today, todayRow, 3, state.driver)
    : []

  return (
    <section
      className="rounded-2xl border border-white/15 bg-miami-ink p-5 space-y-4 text-miami-text"
      data-testid="bb-readiness-gauge"
      aria-label={"How You've Been Showing Up"}
    >
      <div className="flex flex-col items-center gap-1 text-center">
        <h2 className="font-display text-[32px] uppercase leading-tight text-white whitespace-nowrap">{"How You've Been Showing Up"}</h2>
        <p className="text-sm text-miami-text/60">{"Based on your recent check-ins."}</p>
      </div>

      {!state.empty ? (
        <div className="space-y-4">
          <div className="text-center space-y-1">
            <svg viewBox="0 0 200 112" className="w-full max-w-[300px] mx-auto" role="img" aria-label={`7-day level: ${LEVEL_NAMES[state.level]}`}>
              <defs>
                <linearGradient id="bb-readiness-grad" x1="0" x2="1">
                  {BB_DIAL_STOPS.map(([o, c]) => <stop key={o} offset={o} stopColor={c} />)}
                </linearGradient>
              </defs>
              <path d="M20 100 A80 80 0 0 1 180 100" fill="none" stroke="rgba(255,255,255,0.12)" strokeWidth="14" strokeLinecap="round" />
              {state.dialScore > 0 && (() => {
                const end = halfDialPoint(state.dialScore, 80)
                return <path d={`M20 100 A80 80 0 0 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`} fill="none" stroke="url(#bb-readiness-grad)" strokeWidth="14" strokeLinecap="round" />
              })()}
              {DIAL_TICKS.map((t) => {
                const o = halfDialPoint(t, 70)
                const i = halfDialPoint(t, 63)
                return <line key={t} x1={o.x.toFixed(1)} y1={o.y.toFixed(1)} x2={i.x.toFixed(1)} y2={i.y.toFixed(1)} stroke="rgba(255,255,255,0.22)" strokeWidth="1.5" />
              })}
              {(() => {
                const tip = halfDialPoint(state.dialScore, 66)
                return <line x1="100" y1="100" x2={tip.x.toFixed(2)} y2={tip.y.toFixed(2)} stroke="#FFFFFF" strokeWidth="3" strokeLinecap="round" />
              })()}
              <circle cx="100" cy="100" r="6" fill="#FFFFFF" />
            </svg>
            <p className="font-display text-3xl uppercase text-[#FF5C98]">{LEVEL_NAMES[state.level]}</p>
            {GAUGE_CAPTIONS[state.level] && <p className="text-sm text-miami-text/60">{GAUGE_CAPTIONS[state.level]}</p>}
          </div>

          {tips.length > 0 && (
            <div className="border-t border-white/10 pt-3 space-y-2" data-testid="bb-readiness-suggestions">
              <h3 className="font-display text-[23px] leading-tight uppercase font-bold">{"Tips for today"}</h3>
              <ul className="rounded-xl border border-white/10 divide-y divide-white/10 bg-white/5">
                {tips.map((tip) => {
                  return (
                    <li key={tip.id} className="px-3 py-2.5">
                      <div className="flex items-start gap-2.5 text-sm text-miami-text/90">
<ReadinessTipIcon entry={tip} />
<span className="min-w-0"><ReadinessTipText entry={tip} /></span>
</div>
                    </li>
                  )
                })}
              </ul>
            </div>
          )}
        </div>
      ) : (
        <div className="rounded-xl border border-dashed border-miami-teal/40 bg-miami-teal/5 p-4 text-center" data-testid="bb-readiness-empty">
          <p className="text-sm font-semibold text-white">Check in 3 days to see your 7-day average</p>
        </div>
      )}
    </section>
  )
}
