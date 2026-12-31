import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createExerciseImageIndex, resolveExerciseImage, type ExerciseImageMapping } from '../bbExerciseImages'

const root = process.cwd()
const read = (path: string) => readFileSync(resolve(root, path), 'utf8')
const component = read('src/components/ExerciseImage.tsx')
const manifestPath = component.match(/fetch\('([^']+)'(?:,|\))/)?.[1] ?? ''
const mapping = JSON.parse(read('public' + manifestPath)) as ExerciseImageMapping
const entries = mapping.lifts
const index = createExerciseImageIndex(entries, mapping.aliases, mapping.categories)
const catalog = JSON.parse(read('scripts/fixtures/bb-274-lift-minimums.json')) as { lifts: { name: string }[] }
const expected = JSON.parse(read('src/lib/__tests__/fixtures/bb-exercise-image-plan.json')) as {
  name: string; asset: string | null; tag: string
}[]
// Each redraw controls its own flag so either image commit can be reverted.
const hipThrustWired = false
// Barbell Hip Thrust redraw checkpoint.
// Kept separately from the Zercher Squat redraw.
// Reverting one redraw must not change the other.
const zercherWired = false

const redrawCount = Number(hipThrustWired) + Number(zercherWired)
const expectedImages = 263 + redrawCount
const expectedPlaceholders = 11 - redrawCount
const expectedFiles = 675 + 3 * redrawCount

const appNames = new Map([['Cable Fly (Single Arm)', 'Cable Fly - Single Arm']])

function webpSize(buffer: Buffer): [number, number] {
  expect(buffer.toString('ascii', 0, 4)).toBe('RIFF')
  expect(buffer.toString('ascii', 8, 12)).toBe('WEBP')
  const kind = buffer.toString('ascii', 12, 16)
  if (kind === 'VP8X') return [1 + buffer.readUIntLE(24, 3), 1 + buffer.readUIntLE(27, 3)]
  if (kind === 'VP8L') {
    const bits = buffer.readUInt32LE(21)
    return [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1]
  }
  expect(kind).toBe('VP8 ')
  return [buffer.readUInt16LE(26) & 0x3fff, buffer.readUInt16LE(28) & 0x3fff]
}

describe('Bodybuilding exercise images', () => {
  it('resolves all 274 lifts to their planned image or the intended placeholder', () => {
    expect(catalog.lifts).toHaveLength(274)
    expect(entries).toHaveLength(274)
    expect(new Set(entries.map((entry) => entry[0])).size).toBe(274)
    expect(expected).toHaveLength(274)

    const resolvedCatalog = new Set<string>()
    for (const plan of expected) {
      const appName = appNames.get(plan.name) ?? plan.name
      expect(catalog.lifts.some((lift) => lift.name === appName)).toBe(true)
      const image = resolveExerciseImage(index, appName)
      resolvedCatalog.add(appName)
      expect(image.alt).toContain(appName)
      expect(resolveExerciseImage(index, plan.name).alt).toContain(plan.name)
      if (plan.tag) expect(image.alt.toLowerCase()).toContain(plan.tag.toLowerCase())
      expect(image.alt).not.toMatch(/[\u2013\u2014]|camera|video tracking|computer vision/i)
      if (plan.asset === null) {
        expect(image.src).toBeNull()
        expect(image.srcSet).toBeNull()
      } else {
        expect(image.src).toBe('/exercise-images/' + plan.asset + '-320.webp')
        expect(image.srcSet).toBe([160, 320, 640]
          .map((width) => '/exercise-images/' + plan.asset + '-' + width + '.webp ' + width + 'w')
          .join(', '))
      }
    }
    for (const lift of catalog.lifts as { name: string; category?: string }[]) {
      expect(resolveExerciseImage(index, lift.name).category).toBe(lift.category)
    }
    expect(resolveExerciseImage(index, 'Unknown custom lift').category).toBeNull()
    expect(resolveExerciseImage(index, 'High Bar Back Squat', true).category).toBeNull()

    expect(resolvedCatalog.size).toBe(274)
    expect(entries.filter((entry) => entry[1] !== null)).toHaveLength(expectedImages)
    expect(expected.filter((plan) => plan.asset === null)).toHaveLength(expectedPlaceholders)
    expect(resolveExerciseImage(index, 'Barbell Hip Thrust').src !== null).toBe(hipThrustWired)
    expect(resolveExerciseImage(index, 'Zercher Squat').src !== null).toBe(zercherWired)
    expect(entries.reduce((counts, [name, asset]) => {
      if (!asset) {
        const category = resolveExerciseImage(index, name).category ?? 'neutral'
        counts[category] = (counts[category] ?? 0) + 1
      }
      return counts
    }, {} as Record<string, number>)).toEqual({ Lower: 6 + (hipThrustWired ? 0 : 1) + (zercherWired ? 0 : 1), Push: 3 })
  })

  it('references existing WebP files at 160, 320 and 640 pixels', () => {
    expect(manifestPath).toBe('/exercise-images/mapping.json')
    const checked = new Set<string>()
    for (const [name] of entries) {
      const image = resolveExerciseImage(index, name)
      if (!image.srcSet) continue
      for (const candidate of image.srcSet.split(', ')) {
        const [path, descriptor] = candidate.split(' ')
        if (checked.has(path)) continue
        checked.add(path)
        const file = resolve(root, 'public' + path)
        expect(existsSync(file), file).toBe(true)
        const width = Number(descriptor.replace('w', ''))
        expect(webpSize(readFileSync(file))).toEqual([width, width * 3 / 4])
      }
    }
    expect(checked.size).toBe(expectedFiles)
  })

  it('shares reused images while keeping each lift alt text and uses placeholders for custom lifts', () => {
    const drag = resolveExerciseImage(index, 'Drag Curl (Barbell)')
    const curl = resolveExerciseImage(index, 'Barbell Curl (Standard)')
    if (curl.src) expect(drag.src).toBe(curl.src)
    expect(drag.alt).toContain('Drag Curl')
    expect(drag.src).not.toBeNull()
    expect(resolveExerciseImage(index, 'Unknown custom lift').src).toBeNull()
    expect(resolveExerciseImage(index, 'High Bar Back Squat', true).src).toBeNull()
  })
})
