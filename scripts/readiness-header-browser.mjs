// Usage: node scripts/readiness-header-browser.mjs [--screenshots <directory>]
// Renders the real layout and check-in with local data. No network or sign-in is used.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import http from 'node:http'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const requireRoot = createRequire(path.join(root, 'package.json'))

function loadPlaywright() {
  const candidates = [process.env.PLAYWRIGHT_MODULE, 'playwright', '@playwright/test'].filter(Boolean)
  const searchPaths = [root, ...(process.env.NODE_PATH || '').split(path.delimiter).filter(Boolean)]
  // Shared development checkouts may keep the browser test dependency in a sibling checkout.
  const parent = path.dirname(root)
  if (fs.existsSync(parent)) {
    for (const sibling of fs.readdirSync(parent).sort()) {
      const modules = path.join(parent, sibling, 'node_modules')
      if (fs.existsSync(path.join(modules, 'playwright', 'package.json'))) searchPaths.push(modules)
    }
  }
  for (const candidate of candidates) {
    try {
      return requireRoot(requireRoot.resolve(candidate, { paths: searchPaths }))
    } catch {
      // Try the next available installation.
    }
  }
  throw new Error('Playwright is required. Install playwright or set PLAYWRIGHT_MODULE to its module path.')
}

const outputIndex = process.argv.indexOf('--screenshots')
const screenshots = outputIndex >= 0 ? path.resolve(process.argv[outputIndex + 1]) : null
if (screenshots) fs.mkdirSync(screenshots, { recursive: true })

const { chromium } = loadPlaywright()
const vite = await import(pathToFileURL(requireRoot.resolve('vite')).href)
process.chdir(root)
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'bb-readiness-header-'))
let browser
let server

const entry = [
  "import React from 'react'",
  "import { createRoot } from 'react-dom/client'",
  "import { MemoryRouter, Routes, Route } from 'react-router-dom'",
  "import './index.css'",
  "import { Layout } from './components/Layout'",
  "import { BbReadinessCheckin } from './components/BbReadinessCheckin'",
  "import { createLocalReadinessAdapter } from './lib/unifiedReadiness'",
  "const adapter = createLocalReadinessAdapter('bodybuilding')",
  "createRoot(document.getElementById('root')).render(<MemoryRouter initialEntries={['/dashboard/workout']}><Routes><Route element={<Layout />}><Route path='/dashboard/workout' element={<BbReadinessCheckin userId='header-test' adapter={adapter} />} /></Route></Routes></MemoryRouter>)",
].join('\n')

const mocks = new Map([
  ['/src/hooks/useAuth.ts', 'export function useAuth(){return {user:null,signOut:async()=>{},loading:false}}'],
  ['/src/hooks/useProfile.ts', 'export function useProfile(){return {profile:null,loading:false}}'],
  ['/src/sports/SportProvider.tsx', "import {DEFAULT_SPORTS} from './registry'; export function useSport(){return {activeSport:DEFAULT_SPORTS.bodybuilding}}; export function SportProvider({children}){return children}"],
  ['/src/components/FeedbackButton.tsx', 'export function FeedbackButton(){return null}'],
])

try {
  await vite.build({
    root,
    configFile: path.join(root, 'vite.config.ts'),
    base: '/',
    logLevel: 'error',
    plugins: [{
      name: 'readiness-header-test',
      enforce: 'pre',
      load(id) {
        const file = id.split('?')[0]
        if (file === path.join(root, 'src/main.tsx')) return entry
        for (const [suffix, code] of mocks) {
          if (file === root + suffix) return code
        }
      },
    }],
    build: { outDir: temp, emptyOutDir: true, copyPublicDir: true },
  })

  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.woff': 'font/woff', '.svg': 'image/svg+xml' }
  server = http.createServer((req, res) => {
    let file = path.join(temp, decodeURIComponent(new URL(req.url, 'http://localhost').pathname))
    if (!file.startsWith(temp) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(temp, 'index.html')
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' })
    fs.createReadStream(file).pipe(res)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const url = 'http://127.0.0.1:' + server.address().port
  browser = await chromium.launch()
  const failures = []

  for (const width of [320, 375, 414, 640, 768, 800, 1024, 1280, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 1000 }, serviceWorkers: 'block', reducedMotion: 'reduce' })
    await context.route('**/*', route => {
      const target = new URL(route.request().url())
      return target.hostname === '127.0.0.1' ? route.continue() : route.abort()
    })
    const page = await context.newPage()
    page.on('pageerror', error => failures.push(width + ': ' + error.message))
    await page.goto(url)
    await page.locator('header [data-testid="bb-readiness-frequency"]').waitFor()
    await page.evaluate(() => document.fonts.ready)

    const measure = () => page.evaluate(() => {
      const header = document.querySelector('header')
      const row = header.firstElementChild
      const brand = row.children[0]
      const items = []
      const add = (name, element) => {
        if (!element) return
        const style = getComputedStyle(element)
        const rect = element.getBoundingClientRect()
        if (style.display === 'none' || style.visibility === 'hidden' || rect.width === 0 || rect.height === 0) return
        let left = rect.left, right = rect.right, top = rect.top, bottom = rect.bottom
        // Include text that extends beyond its element.
        const range = document.createRange()
        range.selectNodeContents(element)
        const text = range.getBoundingClientRect()
        if (text.width && text.height) {
          left = Math.min(left, text.left)
          right = Math.max(right, text.right)
          top = Math.min(top, text.top)
          bottom = Math.max(bottom, text.bottom)
        }
        items.push({ name, left, right, top, bottom })
      }
      add('brand', brand)
      add('menu', header.querySelector('[aria-controls="signed-in-navigation"]'))
      for (const item of header.querySelectorAll('#signed-in-navigation a, #signed-in-navigation button')) {
        add(item.textContent.trim() || item.getAttribute('aria-label'), item)
      }
      const frequency = document.querySelector('[data-testid="bb-readiness-frequency"]')
      add('Once a day', frequency)
      let lines = 0
      if (frequency) {
        const range = document.createRange()
        range.selectNodeContents(frequency)
        lines = [...range.getClientRects()].filter(r => r.width > 0 && r.height > 0).length
      }
      return {
        items,
        frequencyText: frequency?.textContent ?? null,
        frequencyInHeader: !!frequency?.closest('header'),
        frequencyCount: [...document.querySelectorAll('body *')].filter(e => e.children.length === 0 && e.textContent === 'Once a day').length,
        lines,
        scrollWidth: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
        clientWidth: document.documentElement.clientWidth,
      }
    })

    const check = (data, state) => {
      const errors = []
      const gapMinimum = 4
      for (let i = 0; i < data.items.length; i++) {
        const a = data.items[i]
        if (a.left < -0.5 || a.right > width + 0.5) errors.push(a.name + ' is outside the viewport')
        for (let j = i + 1; j < data.items.length; j++) {
          const b = data.items[j]
          const vertical = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
          if (vertical <= 0) continue
          const gap = Math.max(a.left, b.left) - Math.min(a.right, b.right)
          if (gap < gapMinimum) errors.push(a.name + ' and ' + b.name + ' have ' + gap.toFixed(1) + 'px separation')
        }
      }
      if (data.scrollWidth > data.clientWidth) errors.push('horizontal overflow: ' + data.scrollWidth + ' > ' + data.clientWidth)
      for (const error of errors) failures.push(width + ' ' + state + ': ' + error)
    }

    const data = await measure()
    assert.equal(data.frequencyText, 'Once a day')
    assert.equal(data.frequencyInHeader, true)
    assert.equal(data.frequencyCount, 1)
    assert.equal(data.lines, 1)
    if (width >= 768) assert.ok(data.items.some(item => item.name === 'My Training'), 'My Training must be present')
    check(data, 'check-in')

    if (screenshots && [375, 768, 800, 1440].includes(width)) {
      await page.locator('header').screenshot({ path: path.join(screenshots, 'bb-header-fixed-' + width + '.png') })
    }

    const ordered = [...data.items].sort((a, b) => a.left - b.left)
    const gaps = ordered.slice(1).map((item, i) => item.left - ordered[i].right)
    console.log(JSON.stringify({
      width,
      minimumGap: Number(Math.min(...gaps).toFixed(1)),
      brandToNext: Number((ordered[1].left - ordered[0].right).toFixed(1)),
      overflow: data.scrollWidth > data.clientWidth,
    }))

    await page.locator('[data-testid="bb-readiness-skip"]').click()
    await page.locator('[data-testid="bb-readiness-checkin"]').waitFor({ state: 'hidden' })
    const skipped = await measure()
    assert.equal(skipped.frequencyCount, 0)
    check(skipped, 'after skip')
    await context.close()
  }
  assert.deepEqual(failures, [], failures.join('\n'))
  console.log('Readiness header checks passed at all 9 widths.')
} finally {
  if (browser) await browser.close()
  if (server) await new Promise(resolve => server.close(resolve))
  fs.rmSync(temp, { recursive: true, force: true })
}
