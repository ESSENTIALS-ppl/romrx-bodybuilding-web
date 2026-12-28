// node scripts/bb-top10-wins.test.mjs : Wave 2 +Bodybuilding Top-10 Wins unit tests.
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import ts from 'typescript'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const src = (p) => readFileSync(join(ROOT, p), 'utf8')
const tmp = mkdtempSync(join(tmpdir(), 'bb-top10-'))

async function load(rel) {
  const out0 = ts.transpileModule(src(rel), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const out = out0.replace(
    /from '\.\/(mobilityBands|lumbarFlag|hipFlexCutoverState|readiness|bbTop10|programGenerator)'/g,
    "from './src_lib_$1.mjs'",
  )
  const f = join(tmp, rel.replace(/[\/]/g, '_').replace(/\.ts$/, '.mjs'))
  writeFileSync(f, out)
  return import(pathToFileURL(f).href)
}

let passed = 0
const ok = (name, fn) => { fn(); passed++; console.log('ok', passed, name) }

await load('src/lib/lumbarFlag.ts')
const st = await load('src/lib/hipFlexCutoverState.ts')
st.setHipFlexScoredAtMs(Date.parse('2026-11-03T00:00:00Z'))
await load('src/lib/mobilityBands.ts')
await load('src/lib/readiness.ts')
const bb = await load('src/lib/bbTop10.ts')
const pg = await load('src/lib/programGenerator.ts')

const makeEx = (overrides) => ({
  id: 'ex-' + Math.random().toString(36).slice(2, 8),
  code: 'BB',
  name: 'Generic Lift',
  category: 'Push',
  subcategory: 'Chest',
  tier: 'intermediate',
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
  primary_muscle: 'Chest',
  secondary_muscles: null,
  stretch_emphasis: 'medium',
  limiting_joint: null,
  rom_note: null,
  ...overrides,
})

// 1. ROM-aware swap ranking: skipped joint stays Unrated, all-null / custom isolation stays Ready
ok('rankSwapAlternatives ranks Ready (incl. custom isolation) ahead of Unrated and At Risk', () => {
  const partialAssessment = {
    shoulder_er_l: 60,
    shoulder_er_r: 60,
    shoulder_flex_l: null, // skipped joint
    shoulder_flex_r: null,
  }
  const target = makeEx({ id: 't1', name: 'Incline Barbell Bench Press', primary_muscle: 'Chest', shoulder_er_min: 90 })
  const customIso = bb.customExerciseToGenExercise({
    id: 'c1',
    name: 'Plate-Loaded Chest Press',
    muscle_group: 'Chest',
    equipment: 'machine',
  })
  const skippedJointEx = makeEx({ id: 'e2', name: 'Overhead Cable Fly', primary_muscle: 'Chest', shoulder_flex_min: 160 })
  const atRiskEx = makeEx({ id: 'e3', name: 'Deep Dumbbell Flye', primary_muscle: 'Chest', shoulder_er_min: 95 })
  const readyEx = makeEx({ id: 'e4', name: 'Machine Pec Deck', primary_muscle: 'Chest' }) // all-null isolation

  const ranked = bb.rankSwapAlternatives(target, [atRiskEx, skippedJointEx, customIso, readyEx], partialAssessment)
  assert.equal(ranked.length, 4)
  assert.equal(ranked[0].status, 'ready')
  assert.equal(ranked[1].status, 'ready')
  const unrated = ranked.find(r => r.exercise.id === 'e2')
  assert.equal(unrated.status, 'unrated', 'skipped required joint must stay Unrated')
  const atRisk = ranked.find(r => r.exercise.id === 'e3')
  assert.equal(atRisk.status, 'at_risk')
  assert.ok(ranked.indexOf(unrated) < ranked.indexOf(atRisk))
})

// 2. Double-progression load/rep target calculation
ok('computeProgressionTarget bumps load at rep ceiling and bumps reps below ceiling', () => {
  const atCeiling = [
    { weight_kg: 100 * 0.453592, reps: 10, estimated_1rm_kg: 60, performed_at: '2026-12-27T10:00:00Z', rir: 2 },
  ]
  const loadUp = bb.computeProgressionTarget(atCeiling, 2, 'lb', 'Barbell Bench Press')
  assert.equal(loadUp.action, 'add_load')
  assert.equal(loadUp.suggestedWeight, 105)
  assert.equal(loadUp.suggestedReps, 6)

  const midBand = [
    { weight_kg: 100 * 0.453592, reps: 8, estimated_1rm_kg: 58, performed_at: '2026-12-27T10:00:00Z', rir: 2 },
  ]
  const repUp = bb.computeProgressionTarget(midBand, 2, 'lb', 'Barbell Bench Press')
  assert.equal(repUp.action, 'add_rep')
  assert.equal(repUp.suggestedWeight, 100)
  assert.equal(repUp.suggestedReps, 9)

  const beatRir = [
    { weight_kg: 100 * 0.453592, reps: 8, estimated_1rm_kg: 58, performed_at: '2026-12-27T10:00:00Z', rir: 4 },
  ]
  const rirUp = bb.computeProgressionTarget(beatRir, 2, 'lb', 'Barbell Bench Press')
  assert.equal(rirUp.action, 'add_load')
  assert.equal(rirUp.suggestedWeight, 105)
})

// 3. MEV/MAV/MRV session feedback adjustment
ok('tuneVolumeLandmarks adjusts weekly targets from pump and soreness feedback', () => {
  const baseLm = [
    { muscle: 'Chest', mv: 6, mev: 10, mav_low: 12, mav_high: 18, mrv: 22 },
    { muscle: 'Quads', mv: 6, mev: 8, mav_low: 12, mav_high: 18, mrv: 20 },
    { muscle: 'Biceps', mv: 4, mev: 8, mav_low: 12, mav_high: 18, mrv: 22 },
  ]
  const fb = [
    { session_date: '2026-12-27', muscle_group: 'Chest', pump_score: 3, soreness_score: 5 },
    { session_date: '2026-12-27', muscle_group: 'Quads', pump_score: 2, soreness_score: 1 },
    { session_date: '2026-12-27', muscle_group: 'Biceps', pump_score: 5, soreness_score: 2 },
  ]
  const tuned = bb.tuneVolumeLandmarks(baseLm, fb)
  const chest = tuned.find(t => t.muscle === 'Chest')
  const quads = tuned.find(t => t.muscle === 'Quads')
  const biceps = tuned.find(t => t.muscle === 'Biceps')
  assert.equal(chest.delta, -2)
  assert.equal(chest.mav_high, 16)
  assert.equal(quads.delta, 2)
  assert.equal(quads.mav_high, 20)
  assert.equal(biceps.delta, 1)
  assert.equal(biceps.mav_high, 19)
})

// 4. Time-cap exercise/set trimming
ok('applySessionTimeCap trims exercises and sets cleanly for 30 min and 45 min caps', () => {
  const sampleSession = {
    day_index: 0,
    day_label: 'Upper Body',
    split_type: 'upper_lower',
    focus_muscles: ['Chest', 'Back', 'Side Delts', 'Biceps', 'Triceps', 'Abs'],
    exercises: Array.from({ length: 7 }, (_, i) => ({
      technique_id: 'ex-' + i,
      exercise_name: 'Lift ' + i,
      primary_muscle: ['Chest', 'Back', 'Side Delts', 'Biceps', 'Triceps', 'Abs', 'Rear Delts'][i],
      sets: 4,
      reps_min: 8,
      reps_max: 12,
      rest_min: 90,
      rest_max: 120,
      stretch_emphasis: 'medium',
      readiness: 100,
      status: 'ready',
      swapped_from: null,
      rom_note: null,
      note: null,
    })),
  }
  const cap30 = bb.applySessionTimeCap([sampleSession], 30)[0]
  assert.ok(cap30.exercises.length <= 4, '30 min cap should have at most 4 exercises')
  assert.ok(cap30.exercises.reduce((n, e) => n + e.sets, 0) <= 9, '30 min cap should have at most 9 sets')

  const cap45 = bb.applySessionTimeCap([sampleSession], 45)[0]
  assert.ok(cap45.exercises.length <= 5)
  assert.ok(cap45.exercises.reduce((n, e) => n + e.sets, 0) <= 14)
})

// 5. Equipment filter persistence & matching
ok('equipment profile persists and matches inferred equipment', () => {
  const mem = new Map()
  const storage = {
    getItem: (k) => mem.get(k) ?? null,
    setItem: (k, v) => mem.set(k, v),
  }
  bb.saveEquipmentProfile(['dumbbell', 'cable'], storage)
  assert.deepEqual(bb.loadEquipmentProfile(storage), ['dumbbell', 'cable'])
  assert.equal(bb.matchesEquipmentFilter({ name: 'Cable Lateral Raise' }, ['dumbbell', 'cable']), true)
  assert.equal(bb.matchesEquipmentFilter({ name: 'Barbell Back Squat' }, ['dumbbell', 'cable']), false)
})

// 6. Per-exercise rest defaults & overrides
ok('defaultRestSeconds distinguishes compounds vs isolations and persists overrides', () => {
  assert.equal(bb.defaultRestSeconds('Barbell Back Squat'), 180)
  assert.equal(bb.defaultRestSeconds('Dumbbell Lateral Raise'), 90)
  const mem = new Map()
  const storage = {
    getItem: (k) => mem.get(k) ?? null,
    setItem: (k, v) => mem.set(k, v),
  }
  bb.saveExerciseRestOverride('ex-1', 150, storage)
  assert.equal(bb.loadExerciseRestOverrides(storage)['ex-1'], 150)
})

// 7. Inline previous-set mapping
ok('previousSetForIndex picks matching set from most recent session date', () => {
  const hist = [
    { weight_kg: 80, reps: 10, estimated_1rm_kg: 106, performed_at: '2026-12-20T10:00:00Z', set_index: 1 },
    { weight_kg: 85, reps: 8, estimated_1rm_kg: 107, performed_at: '2026-12-27T10:00:00Z', set_index: 1 },
    { weight_kg: 85, reps: 7, estimated_1rm_kg: 104, performed_at: '2026-12-27T10:04:00Z', set_index: 2 },
  ]
  assert.equal(bb.previousSetForIndex(hist, 0).reps, 8)
  assert.equal(bb.previousSetForIndex(hist, 1).reps, 7)
  assert.equal(bb.previousSetForIndex(hist, 2).reps, 7)
})

// 8. CSV escaping and training history export
ok('buildTrainingHistoryCsv escapes quotes, commas, newlines, and formula prefixes', () => {
  const csv = bb.buildTrainingHistoryCsv([
    {
      date: '2026-12-28',
      exercise: 'Incline DB Press, 30 deg',
      set: 1,
      weight: 85,
      reps: 10,
      rir: 2,
      notes: 'Felt "great"\nSeat pin 4',
      tags: 'dropset',
    },
    {
      date: '2026-12-28',
      exercise: 'Cable Fly',
      set: 2,
      weight: 40,
      reps: 12,
      rir: 1,
      notes: '=SUM(A1:A2)',
      tags: '',
    },
  ])
  const lines = csv.split('\r\n')
  assert.equal(lines[0], 'date,exercise,set,weight,reps,rir,notes,tags')
  assert.ok(csv.includes('"Incline DB Press, 30 deg"'))
  assert.ok(csv.includes('"Felt ""great""\nSeat pin 4"'))
  assert.ok(csv.includes("'=SUM(A1:A2)"))
})

// 9. Elapsed clock formatting
ok('formatElapsedClock formats MM:SS and H:MM:SS cleanly', () => {
  assert.equal(bb.formatElapsedClock(0), '00:00')
  assert.equal(bb.formatElapsedClock(125), '02:05')
  assert.equal(bb.formatElapsedClock(3661), '1:01:01')
})

// 10. Program generator integration with timeCapMinutes
ok('generateProgram respects timeCapMinutes cleanly', () => {
  const lib = [
    makeEx({ id: 'q1', name: 'Leg Press', primary_muscle: 'Quads', category: 'Lower' }),
    makeEx({ id: 'q2', name: 'Leg Extension', primary_muscle: 'Quads', category: 'Lower' }),
    makeEx({ id: 'h1', name: 'Seated Leg Curl', primary_muscle: 'Hamstrings', category: 'Lower' }),
    makeEx({ id: 'c1', name: 'Machine Chest Press', primary_muscle: 'Chest', category: 'Push' }),
    makeEx({ id: 'c2', name: 'Pec Deck', primary_muscle: 'Chest', category: 'Push' }),
    makeEx({ id: 'b1', name: 'Chest-Supported Row', primary_muscle: 'Back', category: 'Pull' }),
    makeEx({ id: 'b2', name: 'Lat Pulldown', primary_muscle: 'Back', category: 'Pull' }),
    makeEx({ id: 's1', name: 'Cable Lateral Raise', primary_muscle: 'Side Delts', category: 'Push' }),
    makeEx({ id: 'bi1', name: 'Dumbbell Curl', primary_muscle: 'Biceps', category: 'Pull' }),
    makeEx({ id: 'tr1', name: 'Cable Pushdown', primary_muscle: 'Triceps', category: 'Push' }),
  ]
  const lm = ['Quads', 'Hamstrings', 'Chest', 'Back', 'Side Delts', 'Biceps', 'Triceps'].map(m => ({
    muscle: m, mv: 4, mev: 8, mav_low: 10, mav_high: 16, mrv: 20,
  }))
  const prog = pg.generateProgram(
    { split: 'upper_lower', days: 4, emphasis: [], mesoWeek: 1, mesoWeeks: 4, experience: 'intermediate', timeCapMinutes: 30 },
    lib,
    lm,
    {},
  )
  for (const s of prog.sessions) {
    assert.ok(s.exercises.length <= 4, 'session exercises capped for 30m')
    assert.ok(s.exercises.reduce((n, e) => n + e.sets, 0) <= 9, 'session sets capped for 30m')
  }
})

console.log('ALL PASSED:', passed)
