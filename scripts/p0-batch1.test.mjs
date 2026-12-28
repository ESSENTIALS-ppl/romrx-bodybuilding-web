// node scripts/p0-batch1.test.mjs : +Bodybuilding P0 batch 1 regression checks.
import { readFileSync, writeFileSync, mkdtempSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import ts from 'typescript';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = (p) => readFileSync(join(ROOT, p), 'utf8');
const tmp = mkdtempSync(join(tmpdir(), 'bb-p0-'));
const built = new Set();

function build(file) {
  const name = relative(ROOT, file).replace(/[\\/]/g, '_').replace(/\.tsx?$/, '.mjs');
  if (built.has(name)) return name;
  built.add(name);
  let out = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  out = out.replace(/(from\s+|import\s*\()(['"])(\.{1,2}\/[^'"]+)\2/g, (_all, pre, _q, spec) => {
    const base = resolve(dirname(file), spec);
    const dep = [base + '.ts', base + '.tsx', join(base, 'index.ts')].find(existsSync);
    if (!dep) throw new Error('Cannot resolve ' + spec);
    return pre + JSON.stringify('./' + build(dep));
  });
  writeFileSync(join(tmp, name), out);
  return name;
}
const load = (rel) => import(pathToFileURL(join(tmp, build(join(ROOT, rel)))).href);

let n = 0;
async function ok(name, fn) { await fn(); n++; console.log('ok', n, name); }

const state = await load('src/lib/hipFlexCutoverState.ts');
state.setHipFlexScoredAtMs(Date.parse('2026-11-03T00:00:00Z'));
const rd = await load('src/lib/readiness.ts');
const pg = await load('src/lib/programGenerator.ts');
const vol = await load('src/lib/volume.ts');
const off = await load('src/lib/offlineSetQueue.ts');
const tpl = await load('src/lib/templateDisplay.ts');

const library = JSON.parse(src('scripts/fixtures/bb-274-lift-minimums.json')).lifts.map((l, i) => ({
  ...l, id: 'lift-' + i, tier: 'beginner', stretch_emphasis: 'medium', secondary_muscles: null,
  limiting_joint: null, rom_note: null, subcategory: null,
}));
const muscles = [...new Set(library.map(l => l.primary_muscle))];
const landmarks = muscles.map(muscle => ({ muscle, mv: 4, mev: 6, mav_low: 10, mav_high: 16, mrv: 22 }));
const assessment = { assessed_at: '2026-12-27T12:00:00Z' };
for (const k of ['hip_er','hip_ir','hip_abd','hip_flex','shoulder_er','shoulder_flex','ankle_df','cervical_rot','cervical_lat']) {
  assessment[k + '_l'] = 200; assessment[k + '_r'] = 200;
}
Object.assign(assessment, { lumbar_flex: 200, lumbar_ext: 200, cervical_flex: 200, cervical_ext: 200 });
const prefs = (over = {}) => ({ split: 'upper_lower', days: 4, emphasis: [], mesoWeek: 1, mesoWeeks: 0, experience: 'advanced', ...over });
const sets = s => s.exercises.reduce((a, e) => a + e.sets, 0);

await ok('generated sessions stay within 16-24 sets and 5-8 unique lifts across splits, days, and levels', () => {
  for (const split of ['full_body', 'upper_lower', 'ppl'])
    for (const days of [2, 3, 4, 5, 6])
      for (const experience of ['beginner', 'intermediate', 'advanced'])
        for (const extra of [{}, { mesoWeeks: 4, mesoWeek: 4 }, { emphasis: ['Front Delts', 'Traps', 'Chest'] }]) {
          const p = pg.generateProgram(prefs({ split, days, experience, ...extra }), library, landmarks, assessment);
          assert.equal(p.sessions.length, days);
          for (const s of p.sessions) {
            const label = [split, days, experience, s.day_label, JSON.stringify(extra)].join(' ');
            assert.ok(s.exercises.length >= 5 && s.exercises.length <= 8, label + ' lifts=' + s.exercises.length);
            assert.ok(sets(s) >= 16 && sets(s) <= 24, label + ' sets=' + sets(s));
            const ids = s.exercises.map(e => e.technique_id);
            const names = s.exercises.map(e => pg.exerciseNameKey(e.exercise_name));
            assert.equal(new Set(ids).size, ids.length, label);
            assert.equal(new Set(names).size, names.length, label);
          }
        }
});

await ok('Face Pull aliases and other duplicate names never appear together in one session', () => {
  assert.equal(pg.exerciseNameKey('Face Pull (Cable, Rope)'), pg.exerciseNameKey('Cable Face Pull (Rope)'));
  assert.notEqual(pg.exerciseNameKey('Low-to-High Cable Fly'), pg.exerciseNameKey('High-to-Low Cable Fly'));
  const face = library.filter(l => /face pull/i.test(l.name));
  assert.ok(face.length >= 2);
  const lib = [...library.filter(l => l.primary_muscle !== 'Rear Delts'), ...face];
  for (const split of ['upper_lower', 'ppl', 'full_body']) {
    const p = pg.generateProgram(prefs({ split, days: 6, emphasis: ['Rear Delts'] }), lib, landmarks, assessment);
    for (const s of p.sessions) assert.ok(s.exercises.filter(e => /face pull/i.test(e.exercise_name)).length <= 1);
  }
  const dup = library.map(l => ({ ...l }));
  const copies = dup.map(l => ({ ...l, id: l.id + '-copy', name: '  ' + l.name.toUpperCase() + ' ' }));
  const p = pg.generateProgram(prefs({ days: 6 }), [...dup, ...copies], landmarks, assessment);
  for (const s of p.sessions) {
    const names = s.exercises.map(e => pg.exerciseNameKey(e.exercise_name));
    assert.equal(new Set(names).size, names.length);
  }
});

await ok('direct Front Delts are capped at 4 sets when pressing is at least 8 sets', () => {
  for (const split of ['upper_lower', 'ppl', 'full_body'])
    for (const emphasis of [[], ['Front Delts']]) {
      const p = pg.generateProgram(prefs({ split, days: 6, emphasis }), library, landmarks, assessment);
      const all = p.sessions.flatMap(s => s.exercises);
      const pressing = all.filter(e => pg.isPressingExercise(e.exercise_name, e.primary_muscle, false)).reduce((a, e) => a + e.sets, 0);
      const front = all.filter(e => e.primary_muscle === 'Front Delts').reduce((a, e) => a + e.sets, 0);
      assert.ok(pressing >= 8);
      assert.ok(front <= 4, split + ' front delts=' + front);
    }
});

await ok('Advanced users get Traps on every relevant day without a false unavailable warning', () => {
  const traps = library.filter(l => l.primary_muscle === 'Traps');
  assert.equal(traps.length, 2);
  const p = pg.generateProgram(prefs(), library, landmarks, assessment);
  assert.ok(!p.notes.some(x => /No unlocked Traps/.test(x)), p.notes.join(' | '));
  for (const s of p.sessions.filter(s => s.day_label === 'Upper Body')) {
    assert.ok(s.exercises.some(e => e.primary_muscle === 'Traps'), s.day_label);
  }
  const aliases = library.map(l => l.primary_muscle === 'Traps' ? { ...l, primary_muscle: 'Upper Traps' } : l);
  const p2 = pg.generateProgram(prefs(), aliases, landmarks, assessment);
  assert.ok(p2.sessions[0].exercises.some(e => e.primary_muscle === 'Traps'));
  assert.ok(!p2.notes.some(x => /No unlocked Traps/.test(x)));
  const none = pg.generateProgram(prefs(), library.filter(l => l.primary_muscle !== 'Traps'), landmarks, assessment);
  assert.equal(none.notes.filter(x => /No unlocked Traps/.test(x)).length, 1);
});

await ok('volume zones and legend use correct MV, MEV, MAV, and MRV definitions', () => {
  const lm = { mv: 4, mev: 6, mav_low: 10, mav_high: 16, mrv: 22 };
  assert.equal(vol.classifyVolume(0, lm).zone, 'under');
  assert.equal(vol.classifyVolume(2, lm).zone, 'under');
  assert.equal(vol.classifyVolume(4, lm).label, 'Maintenance');
  assert.equal(vol.classifyVolume(5, lm).label, 'Maintenance');
  assert.equal(vol.classifyVolume(6, lm).label, 'Growth');
  assert.equal(vol.classifyVolume(9, lm).label, 'Growth');
  assert.equal(vol.classifyVolume(10, lm).label, 'Productive');
  assert.equal(vol.classifyVolume(17, lm).label, 'High');
  assert.equal(vol.classifyVolume(23, lm).label, 'Over MRV');
  assert.deepEqual(vol.VOLUME_DEFINITIONS.map(d => d.key + '=' + d.text), [
    'MV=Maintenance Volume',
    'MEV=Minimum Effective Volume (where growth starts)',
    'MAV=Maximum Adaptive Volume',
    'MRV=Maximum Recoverable Volume',
  ]);
  for (const f of ['src/components/ProgramGenerator.tsx', 'src/pages/MyGame.tsx']) {
    assert.match(src(f), /<VolumeLegend \/>/);
    assert.doesNotMatch(src(f), /Maintenance \(MEV/);
  }
  const g = src('src/components/ProgramGenerator.tsx');
  assert.ok(g.indexOf('title="Training days"') < g.indexOf('<WeeklyVolumeTally program={program} />'));
  assert.ok(g.indexOf('<SessionCard') < g.indexOf('<WeeklyVolumeTally program={program} />'));
});

await ok('asymmetry uses the actual difference between sides and correct ankle units', () => {
  const date = { assessed_at: '2026-12-27T12:00:00Z' };
  assert.deepEqual(rd.getTopAsymmetries({ ...date, ankle_df_l: 48, ankle_df_r: 47, hip_ir_l: 50, hip_ir_r: 52 }), []);
  assert.equal(rd.ankleAsymmetryUnit({}, 48, 47), '°');
  assert.equal(rd.ankleAsymmetryUnit({}, 8, 7), 'cm');
  assert.equal(rd.ankleAsymmetryUnit({ ankle_df_unit: 'cm' }, 48, 47), 'cm');
  assert.equal(Math.round(rd.asymmetryPercent(48, 47) * 10) / 10, 2.1);
  assert.equal(Math.round(rd.asymmetryPercent(50, 52) * 10) / 10, 3.8);
  const cm = rd.getTopAsymmetries({ ...date, ankle_df_l: 4, ankle_df_r: 8 });
  assert.deepEqual([cm[0].unit, cm[0].gap, cm[0].gapPct], ['cm', 4, 50]);
  const deg = rd.getTopAsymmetries({ ...date, ankle_df_l: 48, ankle_df_r: 36 });
  assert.deepEqual([deg[0].unit, deg[0].gap, deg[0].gapPct], ['°', 12, 25]);
  const hip = rd.getTopAsymmetries({ ...date, hip_ir_l: 30, hip_ir_r: 40 });
  assert.deepEqual([hip[0].unit, hip[0].gap, hip[0].gapPct], ['°', 10, 25]);
  assert.deepEqual(rd.getTopAsymmetries({ ...date, hip_ir_l: 10, hip_ir_r: 12 }), []);
  assert.deepEqual(rd.getTopAsymmetries({ ...date, hip_ir_l: null, hip_ir_r: 40, ankle_df_l: 0, ankle_df_r: 0 }), []);
  assert.equal(rd.asymmetryPercent(0, 0), 0);
});

function harness() {
  const map = new Map();
  const storage = {
    getItem: k => map.has(k) ? map.get(k) : null,
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: k => { map.delete(k); },
  };
  const h = { online: true, user: 'user-a', fail: null, workouts: new Set(), rows: [], calls: 0, storage, map };
  const net = { data: null, error: { message: 'TypeError: Failed to fetch' }, status: 0 };
  h.transport = {
    currentUserId: async () => h.user,
    ensureWorkout: async item => {
      if (h.fail === 'workout') return net;
      h.workouts.add(item.workoutId);
      return { data: { id: item.workoutId }, error: null };
    },
    findSet: async (_item, marker) => {
      const row = h.rows.find(r => r.marker === marker);
      return { data: row ? { id: row.id } : null, error: null };
    },
    logSet: async (item, marker) => {
      h.calls++;
      if (h.fail === 'network') return net;
      if (h.fail === 'reject') return { data: null, error: { message: 'permission denied', code: '42501' }, status: 403 };
      if (h.fail === 'empty') return { data: null, error: null };
      const row = { id: 'server-' + (h.rows.length + 1), marker, item };
      h.rows.push(row);
      if (h.fail === 'lost-response') return net;
      return { data: { set_id: row.id, pr: false }, error: null };
    },
    finalizeSet: async () => ({ data: null, error: null }),
  };
  h.make = () => off.createOfflineSetQueue(h.transport, () => storage, () => h.online);
  h.q = h.make();
  let i = 0;
  h.item = (over = {}) => ({
    id: 'q-' + (++i), userId: 'user-a', workoutId: 'workout-a', createWorkout: true,
    workoutName: 'Workout', scope: 'manual',
    exercise: { id: 'ex', name: 'Bench Press', code: 'ex', subcategory: null },
    payload: { p_exercise_id: null, p_exercise_name: 'Bench Press', p_set_index: i, p_weight_kg: 60, p_reps: 8, p_rpe: null, p_rir: 2, p_is_warmup: false, p_notes: null, p_technique_id: 'ex', p_set_type: 'straight' },
    queuedAt: '2026-12-27T12:00:00Z', attempted: false, ...over,
  });
  return h;
}

await ok('online sets sync immediately and leave the queue after confirmation', async () => {
  const h = harness();
  const r = await h.q.save(h.item());
  assert.equal(r.status, 'saved');
  assert.equal(h.rows.length, 1);
  assert.equal(h.q.list('user-a').length, 0);
});

await ok('offline sets persist across reloads and sync in order when online', async () => {
  const h = harness();
  h.online = false;
  const a = h.item(), b = h.item();
  assert.equal((await h.q.save(a)).status, 'queued');
  assert.equal((await h.q.save(b)).status, 'queued');
  assert.equal(h.calls, 0);
  const reloaded = h.make();
  assert.deepEqual(reloaded.list('user-a').map(x => x.id), [a.id, b.id]);
  h.online = true;
  await Promise.all([reloaded.flush('user-a'), reloaded.flush('user-a')]);
  assert.deepEqual(h.rows.map(r => r.item.id), [a.id, b.id]);
  assert.equal(h.workouts.size, 1);
  assert.equal(reloaded.list('user-a').length, 0);
});

await ok('network failures while starting a workout or saving a set keep the set queued', async () => {
  for (const fail of ['workout', 'network']) {
    const h = harness();
    h.fail = fail;
    assert.equal((await h.q.save(h.item())).status, 'queued');
    assert.equal(h.q.list('user-a').length, 1);
    h.fail = null;
    await h.q.flush('user-a');
    assert.equal(h.q.list('user-a').length, 0);
    assert.equal(h.rows.length, 1);
  }
});

await ok('retry after a lost server response does not duplicate the set', async () => {
  const h = harness();
  h.fail = 'lost-response';
  assert.equal((await h.q.save(h.item())).status, 'queued');
  assert.equal(h.rows.length, 1);
  h.fail = null;
  await h.make().flush('user-a');
  assert.equal(h.rows.length, 1);
  assert.equal(h.q.list('user-a').length, 0);
});

await ok('unconfirmed and rejected writes are not reported as saved; queued sets stay with their user', async () => {
  const h = harness();
  h.online = false;
  await h.q.save(h.item());
  h.online = true;
  h.user = 'user-b';
  await h.q.flush('user-a');
  await h.q.flush('user-b');
  assert.equal(h.rows.length, 0);
  assert.equal(h.q.list('user-a').length, 1);
  h.user = 'user-a';
  h.fail = 'empty';
  await h.q.flush('user-a');
  assert.equal(h.q.list('user-a').length, 1);

  const r = harness();
  r.fail = 'reject';
  assert.equal((await r.q.save(r.item())).status, 'failed');
  assert.equal(r.q.list('user-a').length, 0);
});

await ok('mount and online events automatically flush the queue', async () => {
  const h = harness();
  const events = new EventTarget();
  const oldWindow = globalThis.window;
  globalThis.window = events;
  events.setInterval = () => 0;
  events.clearInterval = () => {};
  try {
    h.online = false;
    await h.q.save(h.item());
    const stop = h.q.startAutoSync('user-a');
    h.online = true;
    events.dispatchEvent(new Event('online'));
    await h.q.flush('user-a');
    assert.equal(h.rows.length, 1);
    stop();

    h.online = false;
    await h.q.save(h.item());
    h.online = true;
    const stop2 = h.q.startAutoSync('user-a');
    await h.q.flush('user-a');
    assert.equal(h.rows.length, 2);
    stop2();
  } finally {
    globalThis.window = oldWindow;
  }
});

await ok('template filenames display as clean human-readable names', () => {
  assert.equal(tpl.cleanTemplateText('Template workout from Beginner_Hypertrophy.md - Day A - Full Body A'), 'Beginner Hypertrophy · Day A - Full Body A');
  assert.equal(tpl.cleanTemplateText('Template workout from Intermediate_Hypertrophy.md'), 'Intermediate Hypertrophy');
  assert.equal(tpl.cleanTemplateText('Advanced_Hypertrophy.md'), 'Advanced Hypertrophy');
  assert.equal(tpl.cleanTemplateText('My own workout'), 'My own workout');
  assert.equal(tpl.cleanTemplateText(null), null);
});

rmSync(tmp, { recursive: true, force: true });
console.log('\np0-batch1: ' + n + ' checks passed');
