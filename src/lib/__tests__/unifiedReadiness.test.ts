import sportCopy from '../../data/readiness-sport-copy.json'
import questionConfig from '../../data/readiness-questions.json'
import topicConfig from '../../data/readiness-tip-topics.json'
import { mapConfiguredAnswers, validateQuestionConfig } from '../unifiedReadiness'
import { suggestionTopic } from '../readinessTipTopics'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  UNIFIED_QUESTIONS,
  RESULT_MATRIX,
  GAUGE_SUGGESTIONS,
  READINESS_RPC_CONTRACT,
  levelFromAnswers,
  levelFromQuestionSum,
  findPrimaryDriver,
  buildResultId,
  lookupMatrixResult,
  validateResultMatrix,
  validateSuggestionFile,
  selectDailySuggestions,
  suggestionDisplayText,
  gaugeStateFromSummary,
  shouldShowDailyCheckin,
  createReadinessStorageAdapter,
  buildBjjPrepPlan,
  buildBbPrepPlan,
  bbDayLabel,
  type QuestionScore,
  type UnifiedAnswers,
} from '../unifiedReadiness'

const CONTRACT_V3_MAP: Record<string, string> = {
  R1: 'l1-sleep',
  R2: 'l1-body',
  R3: 'l1-energy',
  R4: 'l1-focus',
  R5: 'l2-sleep',
  R6: 'l2-body',
  R7: 'l2-energy',
  R8: 'l2-focus',
  R9: 'l3-sleep',
  R10: 'l3-body',
  R11: 'l3-energy',
  R12: 'l3-focus',
  R13: 'l3-none',
  R14: 'l4-sleep',
  R15: 'l4-body',
  R16: 'l4-energy',
  R17: 'l4-focus',
  R18: 'l4-none',
}

describe('Unified Daily Readiness v3 + Result Matrix', () => {
  beforeEach(() => {
    if (typeof window !== 'undefined') window.localStorage.clear()
  })

  it('uses this app configured questions, choices and one-to-one API mapping', () => {
    expect(UNIFIED_QUESTIONS.map((q) => [q.mapsTo, q.prompt, q.choices.map((c) => c.label)])).toEqual([["energy", "Drive today?", ["Dragging", "Flat", "Charged", "Fired up"]], ["focus", "Where's your head at?", ["Fried", "Half here", "On it", "Dialed in"]], ["sleep", "How'd you sleep?", ["Trash", "Meh", "Decent", "Solid"]], ["body", "How do today's muscles feel?", ["Cooked", "Sore", "Bit sore", "Fresh"]]])
    expect(questionConfig.status).toBe("v4")
    expect(validateQuestionConfig(UNIFIED_QUESTIONS)).toBe(true)
    for (const q of UNIFIED_QUESTIONS) {
      expect(q.choices.map((c) => c.score)).toEqual([1, 2, 3, 4])
      for (const c of q.choices) expect(c.icon).toContain('<svg')
    }
  })

  it('maps every configured answer combination to the existing API fields', () => {
    const values: QuestionScore[] = [1, 2, 3, 4]
    for (const body of values) for (const energy of values) for (const sleep of values) for (const focus of values) {
      const canonical = { body, energy, sleep, focus }
      const selected: Record<string, QuestionScore> = {}
      for (const q of UNIFIED_QUESTIONS) selected[q.id] = canonical[q.mapsTo]
      const reordered = [...UNIFIED_QUESTIONS].reverse().map((q) => ({ ...q, id: 'custom-' + q.id }))
      const custom = Object.fromEntries(UNIFIED_QUESTIONS.map((q) => ['custom-' + q.id, selected[q.id]]))
      expect(mapConfiguredAnswers(selected)).toEqual(canonical)
      expect(mapConfiguredAnswers(custom, reordered)).toEqual(canonical)
    }
    expect(mapConfiguredAnswers({})).toBeNull()
  })

  it('validates 18-row RESULT-MATRIX.csv and matches API-CONTRACT-v3 R1..R18 table', () => {
    expect(validateResultMatrix(RESULT_MATRIX)).toBe(true)
    expect(RESULT_MATRIX.entries).toHaveLength(18)
    for (const entry of RESULT_MATRIX.entries) {
      expect(CONTRACT_V3_MAP[entry.matrixCode]).toBe(entry.resultId)
    }
  })

  it('sweeps all 256 answer combinations: valid sum level, driver tie order, and R1..R18 matrix presence', () => {
    const seenIds = new Set<string>()
    const validIds = new Set(Object.values(CONTRACT_V3_MAP))
    const scores: QuestionScore[] = [1, 2, 3, 4]

    for (const body of scores) {
      for (const energy of scores) {
        for (const sleep of scores) {
          for (const focus of scores) {
            const answers: UnifiedAnswers = { body, energy, sleep, focus }
            const sum = body + energy + sleep + focus
            const expectedLevel = sum <= 7 ? 1 : sum <= 10 ? 2 : sum <= 13 ? 3 : 4
            const level = levelFromAnswers(answers)
            expect(level).toBe(expectedLevel)

            const driver = findPrimaryDriver(answers)
            if (body >= 3 && energy >= 3 && sleep >= 3 && focus >= 3) {
              expect(driver).toBe('none')
            } else {
              // Exact tie order: sleep -> body -> energy -> focus
              const min = Math.min(sleep, body, energy, focus)
              const expectedDriver =
                sleep === min ? 'sleep' : body === min ? 'body' : energy === min ? 'energy' : 'focus'
              expect(driver).toBe(expectedDriver)
            }

            const resultId = buildResultId(level, driver)
            expect(validIds.has(resultId)).toBe(true)
            expect(resultId).not.toBe('l1-none')
            expect(resultId).not.toBe('l2-none')

            const row = lookupMatrixResult(level, driver)
            expect(row.resultId).toBe(resultId)
            expect(CONTRACT_V3_MAP[row.matrixCode]).toBe(resultId)
            seenIds.add(resultId)
          }
        }
      }
    }

    // All 18 rows reachable across the 256 combos
    expect(seenIds.size).toBe(18)
  })

  it('maps gauge over time using rounded sum of the 4 per-question 7d averages', () => {
    expect(levelFromQuestionSum(7.4)).toBe(1)
    expect(levelFromQuestionSum(7.6)).toBe(2)
    expect(levelFromQuestionSum(10.4)).toBe(2)
    expect(levelFromQuestionSum(10.6)).toBe(3)
    expect(levelFromQuestionSum(13.4)).toBe(3)
    expect(levelFromQuestionSum(13.6)).toBe(4)

    const empty = gaugeStateFromSummary({
      avg_7d: 50, avg_30d: 50, avg_all: 50,
      count_7d: 2, count_30d: 2, count_all: 2, last_checkin_date: '2026-12-31',
      avg_body_7d: 2, avg_body_30d: 2, avg_body_all: 2,
      avg_energy_7d: 2, avg_energy_30d: 2, avg_energy_all: 2,
      avg_sleep_7d: 2, avg_sleep_30d: 2, avg_sleep_all: 2,
      avg_focus_7d: 2, avg_focus_30d: 2, avg_focus_all: 2,
    })
    expect(empty.empty).toBe(true)

    const live = gaugeStateFromSummary({
      avg_7d: 50, avg_30d: 50, avg_all: 50,
      count_7d: 4, count_30d: 4, count_all: 4, last_checkin_date: '2026-12-31',
      avg_body_7d: 3.0, avg_body_30d: 3.0, avg_body_all: 3.0,
      avg_energy_7d: 3.0, avg_energy_30d: 3.0, avg_energy_all: 3.0,
      avg_sleep_7d: 1.5, avg_sleep_30d: 1.5, avg_sleep_all: 1.5,
      avg_focus_7d: 2.5, avg_focus_30d: 2.5, avg_focus_all: 2.5,
    })
    expect(live.empty).toBe(false)
    if (!live.empty) {
      expect(live.level).toBe(2) // sum = 10 -> Fair
      expect(live.driver).toBe('sleep')
    }
  })

  it('validates 57-entry suggestion library with strict drivers (no stress/load) and driver-first backfill', () => {
    expect(validateSuggestionFile(GAUGE_SUGGESTIONS)).toBe(true)
    expect(GAUGE_SUGGESTIONS.entries).toHaveLength(57)
    const allowed = new Set(['sleep', 'energy', 'body', 'focus', 'none'])
    for (const e of GAUGE_SUGGESTIONS.entries) {
      expect(allowed.has(e.driver)).toBe(true)
      expect(suggestionDisplayText(e).toLowerCase()).not.toContain('pre-workout')
    }
    const picked = selectDailySuggestions(GAUGE_SUGGESTIONS.entries, 2, 'u1', '2026-12-31', 3, 'sleep')
    expect(picked.length).toBeGreaterThanOrEqual(2)
    expect(picked.length).toBeLessThanOrEqual(3)
    expect(picked[0].driver).toBe('sleep')
  })

  it('enforces once-a-day gating, skip writes nothing, and logs 22023 without throwing', async () => {
    expect(shouldShowDailyCheckin(null, null, false)).toBe(false)
    expect(shouldShowDailyCheckin('u1', null, true)).toBe(false)
    expect(shouldShowDailyCheckin('u1', null, false)).toBe(true)

    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const mockClient = {
      rpc: vi.fn().mockResolvedValue({ data: null, error: { code: '22023', message: 'mismatch' } }),
      from: vi.fn(),
      auth: {} as never,
    }
    const adapter = createReadinessStorageAdapter('base', mockClient as never)
    const saved = await adapter.saveToday('u1', { body: 3, energy: 3, sleep: 1, focus: 3 }, {}, '2026-12-31')
    expect(saved.result_id).toBe('l2-sleep')
    expect(mockClient.rpc).toHaveBeenCalledWith(
      READINESS_RPC_CONTRACT.upsertRpc,
      expect.objectContaining({
        p_app: 'base',
        p_overall_level: 2,
        p_driver: 'sleep',
        p_result_id: 'l2-sleep',
      }),
    )
    expect(errSpy).toHaveBeenCalledWith('[readiness] server rejected derived result (22023)', expect.anything())
    errSpy.mockRestore()
  })

  it('enforces BJJ prep single warm-up, Dante trim order, and 10 min cap', () => {
    // R4 case: focus=1 (2m), body=2 (Long Warm-Up 7m), energy=2 (Easy Build 2m) = 11m -> trimmed to 10m by cutting Long Warm-Up 7 -> 6m
    const plan = buildBjjPrepPlan({ body: 2, energy: 2, sleep: 2, focus: 1 })
    const warmups = plan.blocks.filter((b) => b.kind === 'warmup')
    expect(warmups).toHaveLength(1)
    expect(warmups[0].title).toBe('Long Warm-Up')
    expect(warmups[0].minutes).toBe(6)
    expect(plan.totalMinutes).toBe(10)
    expect(plan.trimmed).toBe(true)
    expect(plan.totalMinutes).toBeLessThanOrEqual(10)
  })

  it('shows BB Push Day ONLY when all 4 answers are 4; every other l4 result is Standard Day', () => {
    expect(bbDayLabel({ body: 4, energy: 4, sleep: 4, focus: 4 })).toBe('Push Day')
    // Other l4-none combos (sum 14 or 15, all >= 3) must be Standard Day
    expect(bbDayLabel({ body: 4, energy: 4, sleep: 4, focus: 3 })).toBe('Standard Day')
    expect(bbDayLabel({ body: 4, energy: 4, sleep: 3, focus: 3 })).toBe('Standard Day')
    // l4 with a driver (e.g. 4, 4, 2, 4 -> sum 14, l4-sleep) must be Standard Day
    expect(bbDayLabel({ body: 4, energy: 4, sleep: 2, focus: 4 })).toBe('Standard Day')
    // Rough (level 1) is Pump Day
    expect(bbDayLabel({ body: 1, energy: 2, sleep: 2, focus: 2 })).toBe('Pump Day')
  })

  it('BB l4-none Standard Day copy matches bb-v4-checkin.md (totals 14 or 15)', () => {
    const row = (sportCopy as { rows: Record<string, { standardDay: { headline: string; caption: string } }> }).rows['l4-none']
    expect(row.standardDay.headline).toBe('Strong day. Run the program.')
    expect(row.standardDay.caption).toBe("Everything's up. Ramp up and run it as written.")
  })

  it('enforces BB prep single warm-up, Easy Build rename, Cole trim order, and 12 min cap', () => {
    // Max stack: focus=1 (2m) + energy=1 (Easy Build 2m) + body=1 (Long Targeted 6m) + Joint Drill (2m) + sleep=1 (Ramp-Up 4m) = 16m -> trimmed to 12m
    const plan = buildBbPrepPlan({ body: 1, energy: 1, sleep: 1, focus: 1 }, { includeJointDrill: true })
    const warmups = plan.blocks.filter((b) => b.kind === 'warmup')
    expect(warmups).toHaveLength(1)
    expect(warmups[0].minutes).toBeGreaterThanOrEqual(3)
    const easyBuild = plan.blocks.find((b) => b.id === 'bb-easy-build')
    expect(easyBuild?.title).toBe('Easy Build')
    expect(easyBuild?.detail).toBe('1 easy set of 10 with the empty bar.')
    expect(plan.blocks.some((b) => /wake up/i.test(b.title))).toBe(false)
    expect(plan.totalMinutes).toBeLessThanOrEqual(12)
    expect(plan.trimmed).toBe(true)
  })
})

describe('Readiness tip topics', () => {
  it('assigns a configured icon to every library tip and separates food from water', () => {
    expect(validateSuggestionFile(GAUGE_SUGGESTIONS)).toBe(true)
    for (const tip of GAUGE_SUGGESTIONS.entries) {
      const topic = suggestionTopic(tip)
      expect(Object.keys(topicConfig.icons)).toContain(topic)
      if (tip.sourceTag === 'load' && !tip.topic) expect(topic).toBe('training')
    }
    const byId = (id: string) => GAUGE_SUGGESTIONS.entries.find((e) => e.id === id)!
    expect(suggestionTopic(byId('sug-l8'))).toBe('water')
    expect(suggestionTopic(byId('sug-l9'))).toBe('food')
    expect(suggestionTopic(byId('sug-h9'))).toBe('food')
    expect(suggestionTopic(byId('sug-l1'))).toBe('sleep')
    expect(suggestionTopic(byId('sug-l5'))).toBe('focus')
    expect(suggestionTopic(byId('sug-l11'))).toBe('body')
    expect(suggestionTopic(byId('sug-l13'))).toBe('training')
    const sample = byId('sug-l8')
    expect(suggestionTopic({ ...sample, topic: undefined })).toBe('water')
    expect(validateSuggestionFile({ ...GAUGE_SUGGESTIONS, entries: [{ ...sample, topic: 'invalid' }] })).toBe(false)
  })
})
