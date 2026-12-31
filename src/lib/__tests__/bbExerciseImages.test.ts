import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createExerciseImageIndex, resolveExerciseImage, type ExerciseImageMapping } from '../bbExerciseImages'

const root = process.cwd()
const read = (path: string) => readFileSync(resolve(root, path), 'utf8')
const component = read('src/components/ExerciseImage.tsx')
const mapping = JSON.parse(read('src/data/bb-exercise-images.json')) as ExerciseImageMapping
const entries = mapping.lifts
const index = createExerciseImageIndex(entries, mapping.aliases, mapping.categories)
const catalog = JSON.parse(read('scripts/fixtures/bb-274-lift-minimums.json')) as { lifts: { name: string }[] }
const expected = JSON.parse(read('src/lib/__tests__/fixtures/bb-exercise-image-plan.json')) as {
  name: string; asset: string | null; tag: string
}[]
const expectedImages = 259
const expectedPlaceholders = 15
const expectedFiles = 684

const supersededByLift = {
  "High Bar Back Squat": [
    "high-bar-back-squat-9320f191"
  ],
  "Barbell Back Squat (Glute Focus)": [
    "high-bar-back-squat-9320f191"
  ],
  "Zercher Squat": [
    "zercher-squat-3102cdc3"
  ],
  "Donkey Calf Raise Machine": [
    "donkey-calf-raise-machine-3f602f7c"
  ],
  "Dumbbell Donkey Calf Raise (Single-Leg Bent Over)": [
    "bodyweight-donkey-calf-raise-bent-over-two-leg-1aadf647"
  ],
  "Smith Machine Incline Press": [
    "smith-machine-bench-press-flat-49c2a92c"
  ],
  "Incline Machine Chest Press": [
    "machine-chest-press-converging-50a0a7fc"
  ],
  "Seated Cable Fly (Incline Bench)": [
    "seated-cable-fly-incline-bench-0eaee780"
  ],
  "Diamond Push-Up": [
    "standard-push-up-3f35ca34"
  ],
  "Dumbbell Lateral Raise (Standing)": [
    "dumbbell-lateral-raise-standing-37d1a223"
  ],
  "Tate Press (DB, Elbows Flared)": [
    "dumbbell-skull-crusher-flat-bench-17aa06be"
  ],
  "Barbell Bench Wrist Curl (Forearms on Bench, Overhang)": [
    "barbell-bench-wrist-curl-forearms-on-bench-overhang-21c5a7ee"
  ],
  "Barbell Reverse Wrist Curl (Forearms on Bench, Pronated)": [
    "barbell-bench-wrist-curl-forearms-on-bench-overhang-21c5a7ee"
  ],
  "Cable Wrist Roller (Rope Wind)": [
    "cable-wrist-roller-rope-wind-a5b46dc1"
  ],
  "Hand Gripper (Captain of Crush / Heavy Grips)": [
    "hand-gripper-captain-of-crush-heavy-grips-3765acde"
  ],
  "Wrist Roller (Plate Loaded)": [
    "wrist-roller-plate-loaded-afc90c46"
  ],
  "Resistance Band Wrist Curl": [
    "resistance-band-wrist-curl-74e69895"
  ],
  "Roman Chair Sit-Up (Hyperextension Bench)": [
    "roman-chair-sit-up-hyperextension-bench-b020a8c1"
  ]
} as Record<string, string[]>
const retiredAssets = [
  "barbell-bench-wrist-curl-forearms-on-bench-overhang-21c5a7ee",
  "cable-wrist-roller-rope-wind-a5b46dc1",
  "donkey-calf-raise-machine-3f602f7c",
  "donkey-calf-raise-machine-b8a1ee18",
  "dumbbell-lateral-raise-standing-37d1a223",
  "hand-gripper-captain-of-crush-heavy-grips-3765acde",
  "high-bar-back-squat-9320f191",
  "resistance-band-wrist-curl-45804c9b",
  "resistance-band-wrist-curl-74e69895",
  "roman-chair-sit-up-hyperextension-bench-b020a8c1",
  "seated-cable-fly-incline-bench-0eaee780",
  "wrist-roller-plate-loaded-afc90c46",
  "zercher-squat-3102cdc3"
]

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
    expect(resolveExerciseImage(index, 'Barbell Hip Thrust').src).toBe('/exercise-images/barbell-hip-thrust-6462c1e2-320.webp')
    expect(resolveExerciseImage(index, 'Zercher Squat').src).toBeNull()
    expect(resolveExerciseImage(index, 'High Bar Back Squat').src).not.toBe(resolveExerciseImage(index, 'Barbell Back Squat (Glute Focus)').src)
    expect(entries.reduce((counts, [name, asset]) => {
      if (!asset) {
        const category = resolveExerciseImage(index, name).category ?? 'neutral'
        counts[category] = (counts[category] ?? 0) + 1
      }
      return counts
    }, {} as Record<string, number>)).toEqual({ Lower: 8, Push: 3, Pull: 4 })
    for (const [name, previous] of Object.entries(supersededByLift)) {
      const current = entries.find((entry) => entry[0] === name)?.[1]
      expect(previous).not.toContain(current)
    }
    for (const entry of entries) expect(retiredAssets).not.toContain(entry[1])
    for (const [alias, name] of Object.entries(mapping.aliases)) {
      expect(index.entries.has(name.trim().toLowerCase()), alias).toBe(true)
      expect(resolveExerciseImage(index, alias).src).toBe(resolveExerciseImage(index, name).src)
    }
  })

  it('references existing WebP files at 160, 320 and 640 pixels', () => {
    expect(component).toContain("import mappingData from '../data/bb-exercise-images.json'")
    expect(component).not.toMatch(/fetch\(|no-cache/)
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
    expect(readdirSync(resolve(root, 'public/exercise-images')).sort()).toEqual(
      [...checked].map((path) => path.replace('/exercise-images/', '')).sort(),
    )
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
