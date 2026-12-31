import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement } from 'react'
import { ReadinessTipText } from '../components/ReadinessTipText'
import { suggestionCitation, suggestionDisplayText, type SuggestionEntry } from '../lib/unifiedReadiness'
import suggestions from '../data/gauge-suggestions.json'
import sportCopy from '../data/readiness-sport-copy.json'

const entries = (suggestions as { entries: SuggestionEntry[] }).entries
const tipText = (sportCopy as { tipText: Record<string, string> }).tipText

describe('readiness tips: approved text and short citations', () => {
  it('has display copy for all 57 tips, with no dashes', () => {
    expect(entries.length).toBe(57)
    for (const e of entries) {
      const text = suggestionDisplayText(e)
      expect(text).toBe(tipText[e.id])
      expect(text).not.toMatch(/[\u2013\u2014]/)
    }
  })

  it('shows a short citation after every tip, never an id or URL', () => {
    for (const e of entries) {
      const cite = suggestionCitation(e)
      expect(cite, e.id).toBeTruthy()
      expect(cite!).toMatch(/\b(19|20)\d{2}$/)
      expect(cite!).not.toMatch(/https?:|sug-/)
      const html = renderToStaticMarkup(createElement(ReadinessTipText, { entry: e }))
      expect(html).toContain('data-testid="readiness-citation"')
      expect(html).toContain(cite!)
    }
  })

  it('formats citations like the approved mockup', () => {
    const byId = Object.fromEntries(entries.map((e) => [e.id, e]))
    const sample = entries.find((e) => suggestionCitation(e) === 'Depner et al. 2019')
    expect(sample, 'Depner et al. 2019 appears').toBeTruthy()
    expect(Object.keys(byId).length).toBe(57)
  })

  it('never shows the word Maybe in a displayed readiness tip', () => {
    for (const e of entries) {
      const text = suggestionDisplayText(e)
      expect(text, e.id).not.toMatch(/\bmaybe\b/i)
      const html = renderToStaticMarkup(createElement(ReadinessTipText, { entry: e }))
      expect(html, e.id).toContain('data-testid="readiness-citation"')
    }
  })
})
