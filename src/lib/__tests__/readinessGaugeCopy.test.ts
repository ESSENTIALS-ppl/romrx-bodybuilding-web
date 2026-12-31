import { describe, expect, it } from 'vitest'
import source from '../../components/BbReadinessGaugeCard.tsx?raw'

describe('bb approved gauge copy', () => {
  it('uses the approved v4b gauge copy', () => {
    const normalized = source.replace(/\\u0027/g, "'").replace(/\\u003c/g, '<')
    for (const text of ["How You've Been Showing Up", "Based on your recent check-ins.", "Firing", "Tips for today"]) {
      const escaped = JSON.stringify(text).slice(1, -1)
      expect(normalized.includes(text) || normalized.includes(escaped), text).toBe(true)
    }
    expect(source).not.toContain('7-day check-in average')
    expect(source).not.toContain('Last 7 days')
    expect(source).not.toContain('>0<')
    expect(source).not.toContain('>100<')
    expect(source).not.toContain('Separate from your lift scores')
    expect(source).not.toContain('Separate from your pose ratings')
  })
})
