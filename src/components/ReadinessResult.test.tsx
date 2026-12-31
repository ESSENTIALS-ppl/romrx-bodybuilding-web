import { describe, expect, it, vi, afterEach } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

const harness = vi.hoisted(() => ({
  active: false,
  index: 0,
  states: [] as unknown[],
  effects: [] as (() => unknown)[],
}))

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  const mocked = {
    ...actual,
    useState(initial: unknown) {
      if (!harness.active) return actual.useState(initial)
      const i = harness.index++
      if (!(i in harness.states)) {
        harness.states[i] = typeof initial === 'function' ? (initial as () => unknown)() : initial
      }
      const set = (value: unknown) => {
        harness.states[i] = typeof value === 'function'
          ? (value as (previous: unknown) => unknown)(harness.states[i])
          : value
      }
      return [harness.states[i], set]
    },
    useEffect(effect: () => void | (() => void), deps?: unknown[]) {
      if (!harness.active) return actual.useEffect(effect, deps as never)
      harness.effects.push(effect)
    },
    useMemo<T>(factory: () => T, deps: unknown[]) {
      if (!harness.active) return actual.useMemo(factory, deps)
      return factory()
    },
  }
  return { ...mocked, default: mocked }
})


import { BbReadinessCheckin } from './BbReadinessCheckin'
import copy from '../data/readiness-sport-copy.json'
import {
  RESULT_MATRIX, UNIFIED_QUESTIONS, buildResultId, createLocalReadinessAdapter, findPrimaryDriver,
  levelFromAnswers, type QuestionScore, type UnifiedAnswers,
} from '../lib/unifiedReadiness'

afterEach(() => {
  harness.active = false
  vi.unstubAllGlobals()
})

function memoryStorage() {
  const data = new Map<string, string>()
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value) },
    removeItem: (key: string) => { data.delete(key) },
    clear: () => data.clear(),
    key: (i: number) => [...data.keys()][i] ?? null,
    get length() { return data.size },
  }
}

const decode = (html: string) => html.replace(/<[^>]+>/g, ' ')
  .replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
  .replace(/\s+/g, ' ').trim()

describe('bb readiness rendered results', () => {
  it('renders separate app-specific headline, caption, prep and tips without internal IDs for all 18 results', async () => {
    const storage = memoryStorage()
    vi.stubGlobal('window', { localStorage: storage })
    vi.stubGlobal('localStorage', storage)
    const adapter = createLocalReadinessAdapter('bodybuilding')
    const values: QuestionScore[] = [1, 2, 3, 4]
    const representatives = new Map<string, UnifiedAnswers>()
    for (const body of values) for (const energy of values) for (const sleep of values) for (const focus of values) {
      const a = { body, energy, sleep, focus }
      const id = buildResultId(levelFromAnswers(a), findPrimaryDriver(a))
      if (!representatives.has(id) || (a.body === 4 && a.energy === 4 && a.sleep === 4 && a.focus === 4)) {
        representatives.set(id, a)
      }
    }
    expect(representatives.size).toBe(RESULT_MATRIX.entries.length)

    for (const entry of RESULT_MATRIX.entries) {
      const answers = representatives.get(entry.resultId)!
      storage.clear()
      const record = await adapter.saveToday('test-user', answers)
      const readAdapter = { ...adapter, getToday: async () => record }
      harness.states = []
      const props = { userId: 'test-user', adapter: readAdapter }
      const render = () => {
        harness.index = 0
        harness.effects = []
        harness.active = true
        try {
          return BbReadinessCheckin(props)
        } finally {
          harness.active = false
        }
      }
      render()
      for (const effect of harness.effects) effect()
      await Promise.resolve()
      await Promise.resolve()

      const setStep = (step: string) => { harness.states[3] = step }
      setStep('result')
      const html = renderToStaticMarkup(render())
      const text = decode(html)
      const row = copy.rows[entry.resultId as keyof typeof copy.rows]
      expect(html, entry.resultId).toContain('data-testid="bb-readiness-result"')
      const headline = html.match(/<h2[^>]*data-result-part="headline"[^>]*>(.*?)<\/h2>/s)
      const caption = html.match(/<p[^>]*data-result-part="caption"[^>]*>(.*?)<\/p>/s)
      expect(decode(headline?.[1] ?? ''), entry.resultId).toBe(row.headline)
      expect(decode(caption?.[1] ?? ''), entry.resultId).toBe(row.caption)
      expect(html).toContain('data-result-part="prep"')
      expect(html).not.toContain('data-tip-topic=')
      expect(html).toContain('data-result-part="plan-icon"')
      expect(html).toContain('data-result-part="arrow"')
      expect(html).not.toContain('type="checkbox"')
      expect(text, entry.resultId).not.toMatch(/\bl[1-4]-|\bR\d{1,2}\b|[A-Z]{2,4}\d{2}/)
      expect(text, entry.resultId).not.toMatch(/\b(?:sug-[a-z]\d+|[LFGH]\d{1,2})\b/)
      expect(text).not.toMatch(/Headline:|Training:|Prep:/)

      setStep('prep')
      const prepHtml = renderToStaticMarkup(render())
      expect(prepHtml).toContain('data-testid="bb-readiness-prep"')
      expect(decode(prepHtml), entry.resultId).not.toMatch(/\bl[1-4]-|\bR\d{1,2}\b|[A-Z]{2,4}\d{2}|\b(?:sug-[a-z]\d+|[LFGH]\d{1,2})\b/)

      setStep('checkin')
      harness.states[1] = null
      const checkHtml = renderToStaticMarkup(render())
      const checkText = decode(checkHtml)
      for (const q of UNIFIED_QUESTIONS) {
        expect(checkText).toContain(q.prompt)
        for (const choice of q.choices) expect(checkText).toContain(choice.label)
      }
      expect((checkHtml.match(/role="radiogroup"/g) ?? []).length).toBe(4)
      expect((checkHtml.match(/role="radio"/g) ?? []).length).toBe(16)
    }
  })
})
