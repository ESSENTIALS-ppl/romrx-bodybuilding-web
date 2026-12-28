// node scripts/scoring-alignment.test.mjs : Decision 8 scoring and target-table alignment checks.
// Verifies:
//   1) Stiffer side (Math.min) is used for bilateral exercise readiness and joint scoring.
//   2) Unified color cutoffs: Ready (>=100%), Developing (90-99%), At Risk (<90%), floored not rounded.
//   3) Null/unmeasured required joints are ignored cleanly (never scored 0% RED).
//   4) Skip-all guard: 0 measurements NEVER scores 100, Steady, or Ready.
//   5) getTopAsymmetries normalizes cm (ankle_df) vs degrees by % of Oct 21 Base target.
//   6) Hip flexion 120-deg target and Oct 21 Base targets match across FE and BE.
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import ts from 'typescript';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = (p) => readFileSync(join(ROOT, p), 'utf8');
const tmp = mkdtempSync(join(tmpdir(), 'scoring-align-'));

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
const mb = await load('src/lib/mobilityBands.ts');
const hip = await load('src/lib/hipFlex.ts');
const rd = await load('src/lib/readiness.ts');
const pg = await load('src/lib/programGenerator.ts');

ok('1. stiffer side (Math.min) is used for bilateral readiness', () => {
  assert.equal(rd.stifferBilateral(150, 110), 110);
  assert.equal(rd.stifferBilateral(110, 150), 110);
  assert.equal(rd.stifferBilateral(null, 120), 120);
  assert.equal(rd.stifferBilateral(120, null), 120);
  assert.equal(rd.stifferBilateral(null, null), null);

  const overheadPress = { shoulder_flex_min: 140 };
  const asymUser = { shoulder_flex_l: 160, shoulder_flex_r: 126 };
  // Stiffer side is 126 / 140 = 90% -> Developing (NOT 160/140 = 100% Ready!)
  assert.equal(rd.computeExerciseReadiness(overheadPress, asymUser), 90);
  assert.equal(pg.computeReadiness(overheadPress, asymUser), 90);
  assert.equal(rd.exerciseReadinessTier(90), 'YELLOW');
  assert.equal(rd.exerciseReadinessLabel(90), 'Developing');
});

ok('2. unified cutoffs (100 Ready / 90-99 Developing / <90 At Risk) and floor boundary', () => {
  assert.equal(rd.EXERCISE_READY_PCT, 100);
  assert.equal(rd.EXERCISE_DEVELOPING_PCT, 90);
  // 89.6% floors to 89 -> At Risk (matches BE ratio < 0.90)
  const tech = { hip_flex_min: 100 };
  assert.equal(rd.computeExerciseReadiness(tech, { hip_flex_l: 89.6, hip_flex_r: 110 }), 89);
  assert.equal(rd.exerciseReadinessLabel(89), 'At Risk');
  assert.equal(rd.isExerciseAtRisk(89), true);
  // 99.6% floors to 99 -> Developing (matches BE ratio < 1.0)
  assert.equal(rd.computeExerciseReadiness(tech, { hip_flex_l: 99.6, hip_flex_r: 120 }), 99);
  assert.equal(rd.exerciseReadinessLabel(99), 'Developing');
  assert.equal(rd.isExerciseAtRisk(99), false);
  // 100% -> Ready
  assert.equal(rd.computeExerciseReadiness(tech, { hip_flex_l: 100, hip_flex_r: 120 }), 100);
  assert.equal(rd.exerciseReadinessLabel(100), 'Ready');
  assert.equal(rd.isExerciseReady(tech, { hip_flex_l: 100, hip_flex_r: 120 }), true);
});

ok('3. Decision 2: unmeasured/skipped required joints make the lift Unrated (never Ready, never 0% RED)', () => {
  const squat = { hip_flex_min: 100, ankle_df_min: 6 };
  // ankle_df measured at 6.5 (>=100%), hip_flex unmeasured (null) -> null pct, status Unrated (NOT 100% Ready, NOT 0% RED)
  const partial = { ankle_df_l: 6.5, ankle_df_r: 6.5, hip_flex_l: null, hip_flex_r: null };
  assert.equal(rd.computeExerciseReadiness(squat, partial), null);
  assert.equal(pg.computeReadiness(squat, partial), null);
  assert.equal(rd.exerciseStatus(squat, partial), 'unrated');
  assert.equal(rd.isExerciseReady(squat, partial), false);
  assert.equal(rd.isExerciseAtRisk(rd.computeExerciseReadiness(squat, partial)), false);
  // If none of the exercise required joints were measured, returns null (not 0% RED and not Ready)
  const otherOnly = { shoulder_er_l: 85, shoulder_er_r: 85 };
  assert.equal(rd.computeExerciseReadiness(squat, otherOnly), null);
  assert.equal(rd.exerciseStatus(squat, otherOnly), 'unrated');
  assert.equal(rd.isExerciseAtRisk(null), false);
  assert.equal(rd.isExerciseReady(squat, otherOnly), false);
});

ok('4. skip-all guard: 0 measurements NEVER scores 100, Steady, or Ready', () => {
  const empty = {};
  assert.equal(rd.computePRS(empty), 0);
  assert.equal(mb.mobilityScoreForAssessment(empty), 0);
  assert.equal(rd.readinessBand(empty), 1);
  assert.equal(rd.hasAnyAssessmentMeasurement(empty), false);
  assert.equal(rd.computeExerciseReadiness({ hip_flex_min: 100 }, empty), null);
  assert.equal(rd.isExerciseReady({ hip_flex_min: 100 }, empty), false);
  // Even an exercise with no ROM requirements is NOT Ready when assessment has 0 measurements
  assert.equal(rd.isExerciseReady({}, empty), false);
});

ok('5. getTopAsymmetries normalizes cm (ankle_df) vs degrees by % of Oct 21 Base target', () => {
  // Ankle gap: 3 cm on a 6.1 cm target = 49% gap.
  // Shoulder flex gap: 8 deg on a 141 deg target = 6% gap.
  // Normalized ranking must put Ankle Dorsiflexion (#1, 49%) ahead of Shoulder Flexion (#2, 6%).
  const row = {
    assessed_at: '2026-11-05T12:00:00Z',
    ankle_df_l: 4.0, ankle_df_r: 7.0,
    shoulder_flex_l: 140, shoulder_flex_r: 148,
    hip_flex_l: 100, hip_flex_r: 112,
  };
  const top = rd.getTopAsymmetries(row, 3);
  assert.equal(top[0].key, 'ankle_df');
  assert.equal(top[0].unit, 'cm');
  assert.equal(top[0].gap, 3);
  assert.equal(top[0].gapPct, 49);
  assert.equal(top[1].key, 'hip_flex');
  assert.equal(top[1].gapPct, 17);
  assert.equal(top[2].key, 'shoulder_flex');
  assert.equal(top[2].gapPct, 6);
});

ok('6. Oct 21 Base targets and 70-deg SLR hip flexion scale align across readiness, hipFlex, and mobilityBands', () => {
  assert.equal(hip.HIP_FLEX_TARGET, 70);
  assert.equal(mb.JOINT_SCORE_TARGETS.hip_flex, 70);
  const byKey = Object.fromEntries(rd.PRS_BILATERAL.map((j) => [j.key, j]));
  assert.equal(byKey.hip_er.target, 23);
  assert.equal(byKey.hip_ir.target, 24);
  assert.equal(byKey.hip_abd.target, 40);
  assert.equal(byKey.hip_flex.target, 70);
  assert.equal(byKey.shoulder_er.target, 85);
  assert.equal(byKey.shoulder_flex.target, 141);
  assert.equal(byKey.ankle_df.target, 6.1);
  assert.equal(byKey.ankle_df.unit, 'cm');
  assert.equal(byKey.cervical_rot.target, 70);
  assert.equal(byKey.cervical_lat.target, 37);
  // Stale riskBelow/normalMin fields are retired
  assert.equal('riskBelow' in byKey.hip_er, false);
  assert.equal('normalMin' in byKey.hip_er, false);
});

ok('7. all-null local isolation lifts (91 Quinn rows) are neutral/ready when measured, never 0% RED', () => {
  const iso = { ankle_df_min: null, hip_flex_min: null, hip_er_min: null, hip_ir_min: null, shoulder_flex_min: null, shoulder_er_min: null, lumbar_flex_min: null, lumbar_ext_min: null };
  const measured = { hip_er_l: 25, hip_er_r: 25 };
  assert.equal(rd.exerciseHasRomRequirements(iso), false);
  assert.equal(rd.computeExerciseReadiness(iso, measured), null);
  assert.equal(rd.isExerciseAtRisk(rd.computeExerciseReadiness(iso, measured)), false);
  assert.equal(rd.isExerciseReady(iso, measured), true);
  assert.equal(rd.isExerciseReady(iso, {}), false);
});

console.log(`\nscoring-alignment: ${n} checks passed`);
