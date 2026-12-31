// Run: node scripts/chat-background.test.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8')
const js = ts.transpileModule(read('src/lib/chatBackground.ts'), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
}).outputText
const { visibleChatContent, visibleChatTitle } = await import('data:text/javascript,' + encodeURIComponent(js))

const background = [
  '[Background for this answer only. Follow it.]',
  'Answer only about yoga poses and what the pose colors mean.',
  'Meets reference: Mountain',
  '[End of background. The question follows.]',
].join('\n')
const wrapped = background + '\n\nWhat is Mountain?'
assert.equal(visibleChatContent(wrapped), 'What is Mountain?')
assert.equal(visibleChatContent('Hello\nthere'), 'Hello\nthere')
const quoted = 'What does this mean? ' + wrapped
assert.equal(visibleChatContent(quoted), quoted)
const start = '[Background for this answer only. Follow it.]'
assert.equal(visibleChatContent(background), '')
assert.equal(visibleChatContent(background + '\n\n'), '')
assert.equal(visibleChatContent(background + ' \n\t '), '')
assert.equal(visibleChatContent(background.slice(0, 80)), '')
assert.equal(visibleChatContent(start), '')
assert.equal(visibleChatContent(start + ' truncated background'), '')
assert.equal(visibleChatContent(background + 'What is Mountain?'), 'What is Mountain?')
assert.equal(visibleChatContent(background + '\n\nWhat is Mountain?'), 'What is Mountain?')
assert.equal(visibleChatContent('  An ordinary message\n'), '  An ordinary message\n')
assert.equal(visibleChatContent(''), '')
assert.equal(visibleChatTitle(wrapped.slice(0, 60)), '')
assert.equal(visibleChatTitle('My chat'), 'My chat')
assert.equal(visibleChatTitle(null), '')

const recent = read('src/components/RecentChats.tsx')
const page = read('src/pages/Chat.tsx')
assert.match(recent, /content: m\.role === 'user' \? visibleChatContent\(m\.content\) : m\.content/)
assert.match(recent, /<span>\{visibleChatTitle\(r\.title\)\}<\/span>/)
assert.match(page, /content: r\.role === 'user' \? visibleChatContent\(r\.content as string\) : r\.content as string/)
// Execute the actual loading expressions with synthetic rows.
function loadExpression(source, pattern, begin, token) {
  const at = source.indexOf(pattern)
  assert.ok(at >= 0)
  const startAt = source.lastIndexOf(begin, at)
  const filter = source.indexOf(token, at)
  assert.ok(startAt >= 0 && filter >= 0)
  return source.slice(startAt + begin.length, filter + token.length)
}

const fixture = [
  { role: 'user', content: wrapped },
  { role: 'assistant', content: 'An answer.' },
  { role: 'user', content: background },
  { role: 'user', content: background.slice(0, 80) },
  { role: 'user', content: '' },
  { role: 'assistant', content: '' },
  { role: 'user', content: 'Another question' },
]
const expected = ['What is Mountain?', 'An answer.', '', 'Another question']
const recentExpr = loadExpression(recent, 'content: m.role', 'const messages = ', ".filter(m => !(m.role === 'user' && m.content === ''))")
const pageExpr = loadExpression(page, 'content: r.role', 'rows.reverse()', ".filter(r => !(r.role === 'user' && r.content === ''))")
function evaluate(expr, names, values) {
  const code = ts.transpileModule('const result = ' + expr, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText
  return new Function(...names, code + '\nreturn result')(...values)
}
const recentResult = evaluate(recentExpr, ['data', 'visibleChatContent'], [{ messages: fixture }, visibleChatContent])
const pageResult = evaluate('rows.reverse()' + pageExpr, ['rows', 'visibleChatContent'], [{ reverse: () => fixture }, visibleChatContent])
assert.deepEqual(recentResult.map(m => m.content), expected)
assert.deepEqual(pageResult.map(m => m.content), expected)
assert.equal(fixture[2].content, background)
console.log('chat-background tests: ok')
