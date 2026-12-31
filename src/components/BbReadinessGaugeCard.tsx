import { useEffect, useState } from 'react'
import {
  GAUGE_SUGGESTIONS,
  gaugeStateFromSummary,
  loadDailyChecklistTicks,
  localDateKey,
  selectDailySuggestions,
  suggestionDisplayText,
  toggleDailyChecklistTick,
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
  [0, '#B44FE8'],
  [0.5, '#00F5E4'],
  [1, '#FF2D78'],
]
const DIAL_TICKS = Array.from({ length: 11 }, (_, i) => i * 10)
const LEVEL_NAMES: Record<GaugeLevel, string> = { 1: 'Rough', 2: 'Fair', 3: 'Good', 4: 'Great' }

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
  const [ticks, setTicks] = useState<string[]>([])

  useEffect(() => {
    if (!userId) return
    let active = true
    adapter.getAverages(userId, today).then((res) => {
      if (!active) return
      setSummary(res)
      setTicks(loadDailyChecklistTicks('bodybuilding', userId, today))
      setLoaded(true)
    })
    return () => { active = false }
  }, [userId, adapter, today, refreshKey])

  if (!userId) return null
  const state = loaded ? gaugeStateFromSummary(summary, '7d') : { empty: true as const }
  const tips = !state.empty
    ? selectDailySuggestions(GAUGE_SUGGESTIONS.entries, state.level, userId, today, 3, state.driver)
    : []

  const handleTick = (id: string) => {
    setTicks(toggleDailyChecklistTick('bodybuilding', userId, id, today))
  }

  return (
    <section
      className="rounded-2xl border border-miami-border bg-miami-surface p-5 space-y-4 text-miami-text"
      data-testid="bb-readiness-gauge"
      aria-label="7-day check-in average"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-bold uppercase tracking-wider text-miami-cyan">7-day check-in average</span>
        <span className="text-[11px] text-miami-text/60">Separate from your lift scores</span>
      </div>

      {!state.empty ? (
        <div className="space-y-4">
          <div className="text-center space-y-1">
            <svg viewBox="0 0 200 112" className="w-full max-w-[230px] mx-auto" role="img" aria-label={`7-day level: ${LEVEL_NAMES[state.level]}`}>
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
            <p className="text-xl font-bold text-white">{LEVEL_NAMES[state.level]}</p>
            <p className="text-xs text-miami-text/60">Last 7 days · {summary?.count_7d ?? 0} check-ins</p>
          </div>

          {tips.length > 0 && (
            <div className="border-t border-white/10 pt-3 space-y-2" data-testid="bb-readiness-suggestions">
              <p className="text-[11px] font-bold uppercase tracking-wider text-miami-text/60">Small habits to try today</p>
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
                        <span className={checked ? 'line-through text-miami-text/40' : ''}>
                          {suggestionDisplayText(tip)}
                        </span>
                      </label>
                    </li>
                  )
                })}
              </ul>
            </div>
          )}
        </div>
      ) : (
        <div className="rounded-xl border border-dashed border-miami-cyan/40 bg-miami-cyan/5 p-4 text-center" data-testid="bb-readiness-empty">
          <p className="text-sm font-semibold text-white">Check in 3 days to see your 7-day average</p>
          <p className="text-xs text-miami-text/60 mt-1">Your daily check-in stays separate from your mobility scores.</p>
        </div>
      )}
    </section>
  )
}
