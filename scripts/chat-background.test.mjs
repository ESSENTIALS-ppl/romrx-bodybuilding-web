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
assert.equal(visibleChatContent(background.slice(0, 80)), background.slice(0, 80))
assert.equal(visibleChatTitle(wrapped.slice(0, 60)), '')
assert.equal(visibleChatTitle('My chat'), 'My chat')
assert.equal(visibleChatTitle(null), '')

const recent = read('src/components/RecentChats.tsx')
const page = read('src/pages/Chat.tsx')
assert.match(recent, /content: m\.role === 'user' \? visibleChatContent\(m\.content\) : m\.content/)
assert.match(recent, /<span>\{visibleChatTitle\(r\.title\)\}<\/span>/)
assert.match(page, /content: r\.role === 'user' \? visibleChatContent\(r\.content as string\) : r\.content as string/)
console.log('chat-background tests: ok')
