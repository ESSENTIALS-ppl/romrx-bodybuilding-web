export type ExerciseImageEntry = [string, (string | null)] | [string, (string | null), string]

export type ExerciseCategory = 'Lower' | 'Push' | 'Pull' | 'Core'

export interface ResolvedExerciseImage {
  category: ExerciseCategory | null
  alt: string
  src: string | null
  srcSet: string | null
}

export interface ExerciseImageMapping {
  lifts: ExerciseImageEntry[]
  aliases: Record<string, string>
  categories: Record<string, ExerciseCategory>
}

export interface ExerciseImageIndex {
  entries: Map<string, ExerciseImageEntry>
  categories: Record<string, ExerciseCategory>
}

export function createExerciseImageIndex(
  entries: ExerciseImageEntry[],
  aliases: Record<string, string> = {},
  categories: Record<string, ExerciseCategory> = {},
): ExerciseImageIndex {
  const index = new Map<string, ExerciseImageEntry>()
  for (const entry of entries) index.set(entry[0].trim().toLowerCase(), entry)
  // Other app names only look up images. Displayed lift names stay unchanged.
  for (const [alias, name] of Object.entries(aliases)) {
    const entry = index.get(name.trim().toLowerCase())
    const key = alias.trim().toLowerCase()
    if (entry && !index.has(key)) index.set(key, entry)
  }
  return { entries: index, categories }
}

export function resolveExerciseImage(
  index: ExerciseImageIndex,
  name: string,
  custom = false,
): ResolvedExerciseImage {
  const entry = custom ? undefined : index.entries.get(name.trim().toLowerCase())
  const tag = entry?.[2]
  const alt = tag && !name.toLowerCase().includes(tag.toLowerCase()) ? name + ', ' + tag : name
  const key = entry?.[1]
  const category = entry && Object.prototype.hasOwnProperty.call(index.categories, entry[0])
    ? index.categories[entry[0]]
    : null
  if (!key) return { alt, src: null, srcSet: null, category }
  const url = (width: number) => '/exercise-images/' + key + '-' + width + '.webp'
  return {
    alt,
    src: url(320),
    srcSet: [160, 320, 640].map((width) => url(width) + ' ' + width + 'w').join(', '),
    category,
  }
}
