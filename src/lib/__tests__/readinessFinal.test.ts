import { describe, expect, it } from 'vitest'
import {
  GAUGE_SUGGESTIONS,
  selectDailySuggestions,
  selectGaugeSuggestions,
  suggestionDisplayText,
  type GaugeLevel,
  type ReadinessDriver,
} from '../unifiedReadiness'

const readinessFiles = import.meta.glob<string>(
  [
    '/src/data/**/*readiness*.json',
    '/src/data/**/*gauge*.json',
    '/src/lib/**/*eadiness*.ts',
    '/src/components/**/*eadiness*.ts',
    '/src/components/**/*eadiness*.tsx',
    '/src/components/MoodAverageCard.tsx',
    '/src/lib/basePrep.ts',
    '/src/lib/bbPlanJoints.ts',
    '/docs/readiness-checkin-config.md',
  ],
  { query: '?raw', import: 'default', eager: true },
)

describe('final readiness copy and gauge tips', () => {
  it('contains no banned wording in readiness configuration or JSON', () => {
    const banned = /loose/i
    const files = Object.entries(readinessFiles).filter(([file]) => !/\.test\.tsx?$/.test(file))
    const names = files.map(([file]) => file)
    for (const required of [
      '/src/data/gauge-suggestions.json',
      '/src/data/gauge-suggestions.schema.json',
      '/src/data/readiness-matrix.json',
      '/src/data/readiness-questions.json',
      '/src/data/readiness-sport-copy.json',
      '/src/data/readiness-tip-topics.json',
    ]) {
      expect(names).toContain(required)
    }
    for (const [file, content] of files) {
      expect(content, file).not.toMatch(banned)
      if (file.endsWith('.json')) {
        const visit = (value: unknown): void => {
          if (typeof value === 'string') expect(value, file).not.toMatch(banned)
          else if (Array.isArray(value)) value.forEach(visit)
          else if (value && typeof value === 'object') {
            for (const [key, child] of Object.entries(value)) {
              expect(key, file).not.toMatch(banned)
              visit(child)
            }
          }
        }
        visit(JSON.parse(content))
      }
    }
    expect(GAUGE_SUGGESTIONS.entries.find((e) => e.id === 'sug-h12')?.text).toBe(
      'Consider keeping the mobility work that helps you move freely.',
    )
  })

  it('never repeats the same day result tips in the gauge', () => {
    const levels: GaugeLevel[] = [1, 2, 3, 4]
    const drivers: ReadinessDriver[] = ['sleep', 'body', 'energy', 'focus', 'none']
    for (let offset = 0; offset < 10; offset++) {
      const date = new Date(Date.UTC(2026, 11, 28 + offset)).toISOString().slice(0, 10)
      for (const resultLevel of levels) {
        for (const resultDriver of drivers) {
          const result = selectDailySuggestions(GAUGE_SUGGESTIONS.entries, resultLevel, 'u1', date, 3, resultDriver)
          const row = { checkin_date: date, overall_level: resultLevel, driver: resultDriver }
          for (const level of levels) {
            for (const driver of drivers) {
              const gauge = selectGaugeSuggestions(GAUGE_SUGGESTIONS.entries, level, 'u1', date, row, 3, driver)
              expect(gauge).toHaveLength(3)
              expect(new Set(gauge.map((e) => e.id)).size).toBe(3)
              expect(gauge.every((e) => e.level === level)).toBe(true)
              for (const tip of gauge) {
                expect(result.map((e) => e.id)).not.toContain(tip.id)
                expect(result.map(suggestionDisplayText)).not.toContain(suggestionDisplayText(tip))
              }
              expect(selectGaugeSuggestions(GAUGE_SUGGESTIONS.entries, level, 'u1', date, row, 3, driver)).toEqual(gauge)
            }
          }
        }
      }
    }
  })

  it('puts driver tips first, backfills, and cycles without repeating before the pool is used', () => {
    const base = GAUGE_SUGGESTIONS.entries[0]
    const make = (id: string, driver: ReadinessDriver) => ({
      ...base, id, driver, level: 2 as GaugeLevel, active: true, sourceTag: undefined,
      text: 'Tip ' + id, sportText: null,
    })
    const entries = [
      ...Array.from({ length: 4 }, (_, i) => make('test-sleep-' + i, 'sleep')),
      ...Array.from({ length: 4 }, (_, i) => make('test-energy-' + i, 'energy')),
      ...Array.from({ length: 4 }, (_, i) => make('test-focus-' + i, 'focus')),
    ]
    const days = Array.from({ length: 8 }, (_, i) => '2027-01-' + String(i + 1).padStart(2, '0'))
    const first = days.findIndex((d) => {
      const index = Math.floor(Date.parse(d + 'T00:00:00Z') / 86400000)
      return (index * 3) % entries.length === 0
    })
    expect(first).toBeGreaterThanOrEqual(0)
    const cycle = days.slice(first, first + 4).map((d) =>
      selectGaugeSuggestions(entries, 2, 'u1', d, null, 3, 'sleep'),
    )
    expect(cycle).toHaveLength(4)
    for (const tips of cycle) {
      expect(tips).toHaveLength(3)
      expect(tips[0].driver).toBe('sleep')
      expect(tips.slice(1).every((e) => e.driver !== 'sleep')).toBe(true)
    }
    expect(new Set(cycle.flat().map((e) => e.id)).size).toBe(12)

    const date = days[first]
    const yesterday = { checkin_date: '2026-12-31', overall_level: 2 as GaugeLevel, driver: 'sleep' as const }
    expect(selectGaugeSuggestions(entries, 2, 'u1', date, yesterday, 3, 'sleep')).toEqual(cycle[0])
  })
})
