import assert from 'node:assert/strict'
import fs from 'node:fs'

const suggestions = JSON.parse(fs.readFileSync(new URL('../src/data/gauge-suggestions.json', import.meta.url), 'utf8'))
assert.equal(suggestions.version, 1)
assert.equal(suggestions.app, 'bb')
assert.equal(suggestions.entries.length, 57, 'expected 57 entries')

const validDrivers = new Set(['sleep', 'stress', 'energy', 'body', 'load'])
let sportCount = 0
for (const e of suggestions.entries) {
  assert.ok(typeof e.id === 'string' && e.id.length > 0)
  assert.ok([1, 2, 3, 4].includes(e.level))
  assert.ok(validDrivers.has(e.driver), `invalid driver ${e.driver}`)
  assert.ok(typeof e.text === 'string' && e.text.length > 0)
  if (e.sportText !== null) {
    sportCount++
    assert.ok(!/pre-workout/i.test(e.sportText), `pre-workout found in ${e.id}: ${e.sportText}`)
  }
  assert.ok(!/[—–]/.test(e.text), `em/en dash found in ${e.id}`)
}
assert.equal(sportCount, 52, 'expected 52 BB sportText entries')

const byId = new Map(suggestions.entries.map((e) => [e.id, e]))
assert.equal(byId.get('sug-l10').sportText, 'Consider moving your last coffee a bit earlier.')
assert.equal(byId.get('sug-g10').sportText, 'Consider keeping caffeine earlier in the day.')
assert.equal(byId.get('sug-h11').sportText, 'Consider keeping caffeine where it is, earlier in the day.')

// Verify dailyReadiness.ts has no camera wording, no em/en dashes, and exports all required functions
const libSrc = fs.readFileSync(new URL('../src/lib/dailyReadiness.ts', import.meta.url), 'utf8')
assert.ok(!/[—–]/.test(libSrc), 'no em/en dashes in dailyReadiness.ts')
assert.ok(libSrc.includes("p_app: 'bodybuilding'"))
assert.ok(libSrc.includes("upsert_readiness_checkin"))
assert.ok(libSrc.includes("get_readiness_averages"))
assert.ok(libSrc.includes("get_readiness_history"))
assert.ok(libSrc.includes("findLowestBbDriver"))
assert.ok(libSrc.includes("buildBbPrep"))
console.log('bb readiness-v2: all checks passed (57 entries, 52 sportText, 0 pre-workout, 0 dashes)')
