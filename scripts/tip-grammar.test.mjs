// node scripts/tip-grammar.test.mjs
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
// "morning" is excluded because it is a noun, as in "morning light".
const doubleVerb = /Consider keeping (?!morning\b)\w+ing\b/
const strings = []
const files = []

function collect(value, location) {
  if (typeof value === 'string') strings.push({ location, text: value })
  else if (Array.isArray(value)) value.forEach((item, i) => collect(item, location + '[' + i + ']'))
  else if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) collect(item, location + '.' + key)
  }
}

function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) walk(path)
    else if (entry.isFile()) {
      const name = relative(ROOT, path).split('\\').join('/')
      if (/\.(test|spec)\.[^.]+$/.test(name)) continue
      if (name.endsWith('.json')) {
        files.push(name)
        collect(JSON.parse(readFileSync(path, 'utf8')), name)
      } else if (/\.(ts|tsx|js|jsx|csv|md)$/.test(name)) {
        readFileSync(path, 'utf8').split('\n').forEach((text, i) => {
          strings.push({ location: name + ':' + (i + 1), text })
        })
      }
    }
  }
}

assert.match('Consider keeping making time for people who matter to you.', doubleVerb)
assert.match('Consider keeping hitting your Zone Fuel protein target every day.', doubleVerb)
assert.doesNotMatch('Consider making time for people who matter to you.', doubleVerb)
assert.doesNotMatch('Consider keeping protein as a regular part of your meals.', doubleVerb)
assert.doesNotMatch('Consider keeping morning light as part of your routine.', doubleVerb)

walk(join(ROOT, 'src'))
assert.ok(files.includes('src/data/gauge-suggestions.json'))
assert.ok(files.includes('src/data/readiness-sport-copy.json'))
const failures = strings.filter(({ text }) => doubleVerb.test(text))
assert.deepEqual(failures, [], 'Tip grammar: Consider keeping followed by another word ending in ing')
console.log('ok 1 tip grammar: no double verb after Consider keeping')
