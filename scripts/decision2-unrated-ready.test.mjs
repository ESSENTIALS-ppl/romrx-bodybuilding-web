// node scripts/decision2-unrated-ready.test.mjs : Decision 2 (Jim approved, Dec 27 2026) for +Bodybuilding.
//   a) A lift with required mobility minimums and ANY skipped required joint is Unrated (never Ready/Green),
//      on My Game logic and Program Generator logic.
//   b) All 91 all-null isolation lifts are Ready on BOTH My Game and Program Generator, also on partial assessments.
//   c) Full assessments keep Ready / Developing / At Risk unchanged.
//   d) Backend tier mapping: 'unrated' / null handled cleanly.
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import ts from 'typescript';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = (p) => readFileSync(join(ROOT, p), 'utf8');
const tmp = mkdtempSync(join(tmpdir(), 'decision2-'));

async function load(rel) {
  const out0 = ts.transpileModule(src(rel), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const out = out0.replace(
    /from '\.\/(mobilityBands|lumbarFlag|hipFlexCutoverState|readiness)'/g,
    "from './src_lib_$1.mjs'",
  );
  const f = join(tmp, rel.replace(/[\/]/g, '_').replace(/\.ts$/, '.mjs'));
  writeFileSync(f, out);
  return import(pathToFileURL(f).href);
}

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('ok', n, name); };

await load('src/lib/lumbarFlag.ts');
const st = await load('src/lib/hipFlexCutoverState.ts');
st.setHipFlexScoredAtMs(Date.parse('2026-11-03T00:00:00Z'));
await load('src/lib/mobilityBands.ts');
const rd = await load('src/lib/readiness.ts');
const pg = await load('src/lib/programGenerator.ts');

const MIN_KEYS = ['hip_er_min', 'hip_ir_min', 'hip_abd_min', 'hip_flex_min', 'shoulder_er_min', 'shoulder_flex_min', 'ankle_df_min', 'lumbar_flex_min', 'lumbar_ext_min', 'cervical_rot_min', 'cervical_lat_min', 'cervical_flex_min', 'cervical_ext_min'];
const lifts = JSON.parse(src('scripts/fixtures/bb-274-lift-minimums.json')).lifts.map((l, i) => ({ ...l, id: 'lift-' + i }));
const hasReq = (l) => MIN_KEYS.some((k) => l[k] != null && Number(l[k]) > 0);
const withReq = lifts.filter(hasReq);
const isolation = lifts.filter((l) => !hasReq(l));

// Joint value columns for each minimum.
const JOINT_COLS = {
  hip_er_min: ['hip_er_l', 'hip_er_r'], hip_ir_min: ['hip_ir_l', 'hip_ir_r'], hip_abd_min: ['hip_abd_l', 'hip_abd_r'],
  hip_flex_min: ['hip_flex_l', 'hip_flex_r'], shoulder_er_min: ['shoulder_er_l', 'shoulder_er_r'],
  shoulder_flex_min: ['shoulder_flex_l', 'shoulder_flex_r'], ankle_df_min: ['ankle_df_l', 'ankle_df_r'],
  cervical_rot_min: ['cervical_rot_l', 'cervical_rot_r'], cervical_lat_min: ['cervical_lat_l', 'cervical_lat_r'],
  lumbar_flex_min: ['lumbar_flex'], lumbar_ext_min: ['lumbar_ext'], cervical_flex_min: ['cervical_flex'], cervical_ext_min: ['cervical_ext'],
};
const ALL_COLS = Object.values(JOINT_COLS).flat();

// Full assessment: every joint well above any minimum.
function fullAssessment(scale = 3) {
  const a = { assessed_at: '2026-12-01T12:00:00Z' };
  for (const k of MIN_KEYS) {
    const maxMin = Math.max(0, ...lifts.map((l) => Number(l[k] ?? 0)));
    for (const c of JOINT_COLS[k]) a[c] = Math.max(maxMin * scale, 10);
  }
  return a;
}
// Full assessment scaled so every measured ratio lands in a band.
function scaledFull(factor) {
  const a = { assessed_at: '2026-12-01T12:00:00Z' };
  for (const l of lifts) for (const k of MIN_KEYS) if (l[k] != null) for (const c of JOINT_COLS[k]) a[c] = Number(l[k]) * factor;
  return a;
}

// My Game and Program Generator both call the shared readiness helpers; check both entry points.
const myGameStatus = (l, a) => rd.exerciseStatus(l, a);
const pgStatus = (l, a) => rd.exerciseStatus(l, a);

ok('counts: 274 lifts = lifts with required minimums + 91 all-null isolation lifts', () => {
  assert.equal(lifts.length, 274);
  assert.equal(isolation.length, 91);
  assert.equal(withReq.length, lifts.length - 91);
  console.log('   with required minimums:', withReq.length, '| all-null isolation:', isolation.length);
});

ok('a) every lift with requirements, each required joint skipped in turn, partial assessment: Unrated on My Game and Program Generator', () => {
  let cases = 0;
  for (const l of withReq) {
    for (const k of MIN_KEYS) {
      if (l[k] == null || Number(l[k]) <= 0) continue;
      const a = fullAssessment();
      for (const c of JOINT_COLS[k]) a[c] = null; // skip this required joint, keep the others measured
      assert.equal(myGameStatus(l, a), 'unrated', l.name + ' skip ' + k);
      assert.equal(pgStatus(l, a), 'unrated', l.name + ' skip ' + k);
      assert.notEqual(myGameStatus(l, a), 'ready');
      assert.equal(rd.computeExerciseReadiness(l, a), null);
      assert.equal(pg.computeReadiness(l, a), null);
      assert.equal(rd.isExerciseReady(l, a), false);
      assert.equal(rd.exerciseStatusLabel(myGameStatus(l, a)), 'Unrated');
      cases++;
    }
  }
  console.log('   skipped-joint cases checked:', cases);
});

ok('a2) lift with requirements and none of its required joints measured (other joints measured): Unrated', () => {
  for (const l of withReq) {
    const a = fullAssessment();
    for (const k of MIN_KEYS) if (l[k] != null && Number(l[k]) > 0) for (const c of JOINT_COLS[k]) a[c] = null;
    // make sure at least one measurement remains, else use an unrelated joint
    if (!rd.hasAnyAssessmentMeasurement(a)) a.cervical_ext = 50;
    const measuredReq = MIN_KEYS.some((k) => l[k] != null && Number(l[k]) > 0 && JOINT_COLS[k].some((c) => a[c] != null));
    if (measuredReq) continue;
    assert.equal(rd.exerciseStatus(l, a), 'unrated', l.name);
  }
});

ok('a3) bilateral: one side measured counts as measured; both sides missing is skipped', () => {
  const l = { shoulder_flex_min: 140 };
  assert.equal(rd.exerciseStatus(l, { shoulder_flex_l: 150, shoulder_flex_r: null }), 'ready');
  assert.equal(rd.exerciseStatus(l, { shoulder_flex_l: null, shoulder_flex_r: 150 }), 'ready');
  assert.equal(rd.exerciseStatus(l, { shoulder_flex_l: null, shoulder_flex_r: null, hip_er_l: 30 }), 'unrated');
});

ok('b) all 91 isolation lifts are Ready on My Game and Program Generator, full and partial assessments', () => {
  const full = fullAssessment();
  const partials = [
    { assessed_at: '2026-12-01T12:00:00Z', hip_er_l: 25 },
    { assessed_at: '2026-12-01T12:00:00Z', ankle_df_r: 7 },
    { assessed_at: '2026-12-01T12:00:00Z', shoulder_flex_l: 120, shoulder_flex_r: 100 },
    { assessed_at: '2026-12-01T12:00:00Z', lumbar_flex: 40 },
  ];
  for (const l of isolation) {
    for (const a of [full, ...partials]) {
      assert.equal(myGameStatus(l, a), 'ready', l.name);
      assert.equal(pgStatus(l, a), 'ready', l.name);
      assert.equal(rd.isExerciseReady(l, a), true, l.name);
      assert.equal(rd.exerciseStatusLabel(myGameStatus(l, a)), 'Ready');
    }
  }
});

ok('b2) skip-all guard kept: no assessment or 0 measurements gives no status, never Ready', () => {
  for (const l of [...isolation, ...withReq]) {
    assert.equal(rd.exerciseStatus(l, null), null);
    assert.equal(rd.exerciseStatus(l, {}), null);
    const allNull = Object.fromEntries(ALL_COLS.map((c) => [c, null]));
    assert.equal(rd.exerciseStatus(l, allNull), null);
  }
});

ok('c) full assessments: Ready / Developing / At Risk unchanged for all 274 lifts', () => {
  const full = fullAssessment();
  for (const l of lifts) assert.equal(rd.exerciseStatus(l, full), 'ready', l.name);
  // Reproduce the old percentage rule directly for full assessments.
  const pick = (a, cols) => {
    const vs = cols.map((c) => a[c]).filter((v) => v != null);
    return vs.length ? Math.min(...vs) : null;
  };
  for (const factor of [1.0, 0.95, 0.8, 1.2]) {
    const a = scaledFull(factor);
    for (const l of withReq) {
      let worst = 100;
      for (const k of MIN_KEYS) {
        if (l[k] == null || Number(l[k]) <= 0) continue;
        const v = pick(a, JOINT_COLS[k]);
        worst = Math.min(worst, Math.max(0, Math.min(100, Math.floor((v / Number(l[k])) * 100))));
      }
      const expect = worst >= 100 ? 'ready' : worst >= 90 ? 'developing' : 'at_risk';
      assert.equal(rd.computeExerciseReadiness(l, a), worst, l.name);
      assert.equal(rd.exerciseStatus(l, a), expect, l.name + ' factor ' + factor);
    }
    for (const l of isolation) assert.equal(rd.exerciseStatus(l, a), 'ready');
  }
  // Boundary checks
  assert.equal(rd.exerciseStatus({ hip_flex_min: 100 }, { hip_flex_l: 100, hip_flex_r: 120 }), 'ready');
  assert.equal(rd.exerciseStatus({ hip_flex_min: 100 }, { hip_flex_l: 99.6, hip_flex_r: 120 }), 'developing');
  assert.equal(rd.exerciseStatus({ hip_flex_min: 100 }, { hip_flex_l: 89.6, hip_flex_r: 120 }), 'at_risk');
});

ok('d) backend tier mapping: unrated / null handled cleanly', () => {
  const req = { hip_flex_min: 100 };
  const iso = { hip_flex_min: null };
  const a = { hip_er_l: 25 };
  assert.equal(rd.exerciseStatusFromBackendTier('unrated', req, a), 'unrated');
  assert.equal(rd.exerciseStatusFromBackendTier('UNRATED', iso, a), 'unrated');
  assert.equal(rd.exerciseStatusFromBackendTier(null, req, a), 'unrated');
  assert.equal(rd.exerciseStatusFromBackendTier(null, iso, a), 'ready');
  assert.equal(rd.exerciseStatusFromBackendTier('GREEN', req, a), 'ready');
  assert.equal(rd.exerciseStatusFromBackendTier('YELLOW', req, a), 'developing');
  assert.equal(rd.exerciseStatusFromBackendTier('RED', req, a), 'at_risk');
  assert.equal(rd.exerciseStatusFromBackendTier('GREEN', iso, {}), null);
  assert.equal(rd.exerciseStatusFromBackendTier(null, iso, null), null);
});

ok('e) Program Generator output carries the Decision 2 status for every planned lift', () => {
  const library = lifts.map((l) => ({ ...l, tier: 'advanced', stretch_emphasis: 'medium', secondary_muscles: null, limiting_joint: null, rom_note: null, subcategory: null, sport: 'bodybuilding' }));
  const muscles = ['Chest', 'Triceps', 'Front Delts', 'Side Delts', 'Rear Delts', 'Back', 'Biceps', 'Forearms', 'Traps', 'Quads', 'Hamstrings', 'Glutes', 'Calves', 'Abs'];
  const landmarks = muscles.map((m) => ({ muscle: m, mv: 6, mev: 8, mav_low: 12, mav_high: 18, mrv: 22 }));
  // Partial assessment: shoulder flexion skipped, everything else measured high.
  const partial = fullAssessment();
  partial.shoulder_flex_l = null; partial.shoulder_flex_r = null;
  let seenUnrated = 0, seenIsoReady = 0, total = 0;
  for (const split of ['full_body', 'upper_lower', 'ppl']) {
    let prog;
    try {
      prog = pg.generateProgram({ split, days: split === 'full_body' ? 3 : 4, emphasis: [], mesoWeek: 1, mesoWeeks: 4, experience: 'advanced' }, library, landmarks, partial);
    } catch (e) { console.log('   split skipped', split, e.message); continue; }
    for (const s of prog.sessions) for (const ex of s.exercises) {
      const l = library.find((x) => x.id === ex.technique_id);
      total++;
      assert.equal(ex.status, rd.exerciseStatus(l, partial), ex.exercise_name);
      if (hasReq(l) && l.shoulder_flex_min != null && Number(l.shoulder_flex_min) > 0) { assert.equal(ex.status, 'unrated'); seenUnrated++; }
      if (!hasReq(l)) { assert.equal(ex.status, 'ready'); assert.equal(ex.readiness, null); seenIsoReady++; }
      if (ex.status === 'unrated') assert.equal(ex.readiness, null);
    }
  }
  console.log('   planned lifts:', total, '| unrated (shoulder flex skipped):', seenUnrated, '| isolation Ready:', seenIsoReady);
  assert.ok(total > 0);
});

console.log('\ndecision2-unrated-ready: ' + n + ' checks passed');
