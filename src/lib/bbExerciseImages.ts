export type ExerciseImageEntry = [string, (string | null)] | [string, (string | null), string]

export interface ResolvedExerciseImage {
  alt: string
  src: string | null
  srcSet: string | null
}

export interface ExerciseImageMapping {
  lifts: ExerciseImageEntry[]
  aliases: Record<string, string>
}

export function createExerciseImageIndex(entries: ExerciseImageEntry[], aliases: Record<string, string> = {}) {
  const index = new Map<string, ExerciseImageEntry>()
  for (const entry of entries) index.set(entry[0].trim().toLowerCase(), entry)
  // Other app names only look up images. Displayed lift names stay unchanged.
  for (const [alias, name] of Object.entries(aliases)) {
    const entry = index.get(name.trim().toLowerCase())
    const key = alias.trim().toLowerCase()
    if (entry && !index.has(key)) index.set(key, entry)
  }
  return index
}

export function resolveExerciseImage(
  index: Map<string, ExerciseImageEntry>,
  name: string,
  custom = false,
): ResolvedExerciseImage {
  const entry = custom ? undefined : index.get(name.trim().toLowerCase())
  const tag = entry?.[2]
  const alt = tag && !name.toLowerCase().includes(tag.toLowerCase()) ? name + ', ' + tag : name
  const key = entry?.[1]
  if (!key) return { alt, src: null, srcSet: null }
  const url = (width: number) => '/exercise-images/' + key + '-' + width + '.webp'
  return {
    alt,
    src: url(320),
    srcSet: [160, 320, 640].map((width) => url(width) + ' ' + width + 'w').join(', '),
  }
}
