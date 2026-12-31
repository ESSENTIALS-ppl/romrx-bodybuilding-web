// node scripts/disclosure-chevron.test.mjs
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import assert from 'node:assert/strict'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(join(ROOT, 'package.json'))
const ts = require('typescript')
const React = require('react')
const lucide = require('lucide-react')

const values = []
let cursor = 0
let context = null
const hooks = {
  ...React,
  useState(initial) {
    const index = cursor++
    if (!(index in values)) values[index] = initial
    return [values[index], next => {
      values[index] = typeof next === 'function' ? next(values[index]) : next
    }]
  },
  useId: () => 'test-disclosure',
  useContext: () => context,
}
const source = readFileSync(join(ROOT, 'src/components/DisclosureChevron.tsx'), 'utf8')
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText
const module = { exports: {} }
vm.runInNewContext(compiled, {
  module,
  exports: module.exports,
  Error,
  Boolean,
  require(name) {
    if (name === 'react') return hooks
    return require(name)
  },
})
const { Disclosure, DisclosureSummary, DisclosureChevron } = module.exports

function elements(value, out = []) {
  if (Array.isArray(value)) value.forEach(item => elements(item, out))
  else if (value && typeof value === 'object' && value.props) {
    out.push(value)
    elements(value.props.children, out)
  }
  return out
}

function check(open) {
  cursor = 0
  const provider = Disclosure({
    children: [
      React.createElement(DisclosureSummary, { key: 'summary' }, 'Section'),
      React.createElement('p', { key: 'content' }, 'Content'),
    ],
  })
  context = provider.props.value
  const all = elements(provider.props.children)
  const summary = all.find(node => node.type === DisclosureSummary)
  const button = DisclosureSummary(summary.props)
  assert.equal(button.type, 'button')
  assert.equal(button.props.type, 'button')
  assert.equal(button.props['aria-expanded'], open)
  const panel = all.find(node => node.props.id === 'test-disclosure')
  assert.equal(button.props['aria-controls'], panel.props.id)
  assert.equal(panel.props.hidden, !open)
  const indicator = elements(button).find(node => node.type === DisclosureChevron)
  const icon = DisclosureChevron(indicator.props)
  assert.equal(icon.type, lucide.ChevronDown)
  const classes = icon.props.className.split(' ')
  assert.ok(classes.includes('romrx-disclosure-chevron'))
  assert.equal(classes.includes('is-open'), open)
  assert.equal(icon.props.size, 16)
  assert.equal(icon.props.color, 'currentColor')
  assert.equal(icon.props['aria-hidden'], 'true')
  return button
}

let button = check(false)
button.props.onClick()
button = check(true)
button.props.onClick()
check(false)
console.log('ok 1 disclosure chevron: aria-expanded and rotation class toggle open and closed')
