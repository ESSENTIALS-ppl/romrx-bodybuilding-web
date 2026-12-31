import { ExerciseCategoryGlyph } from './ExerciseCategoryGlyph'
import { useState, useSyncExternalStore, type ReactNode } from 'react'
import { createExerciseImageIndex, resolveExerciseImage, type ExerciseImageMapping } from '../lib/bbExerciseImages'

type Index = ReturnType<typeof createExerciseImageIndex>
let current: Index | null = null
let loading: Promise<void> | null = null
const listeners = new Set<() => void>()

function loadMapping() {
  if (loading) return
  loading = fetch('/exercise-images/mapping.json', { cache: 'no-cache' })
    .then((response) => {
      if (!response.ok) throw new Error('Exercise image mapping unavailable')
      return response.json() as Promise<ExerciseImageMapping>
    })
    .then((mapping) => {
      current = createExerciseImageIndex(mapping.lifts, mapping.aliases, mapping.categories)
    })
    .catch(() => {
      current = createExerciseImageIndex([])
    })
    .finally(() => {
      for (const listener of listeners) listener()
    })
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  loadMapping()
  return () => { listeners.delete(listener) }
}
function snapshot() { return current }

type Variant = 'card' | 'detail' | 'thumb'

export function ExerciseImage({
  name, custom = false, variant = 'thumb', className = '', decorative = false,
}: {
  name: string
  custom?: boolean
  variant?: Variant
  className?: string
  decorative?: boolean
}) {
  const index = useSyncExternalStore(subscribe, snapshot, snapshot)
  const image = index ? resolveExerciseImage(index, name, custom) : null
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const size = variant === 'thumb'
    ? 'w-20 sm:w-24 shrink-0 rounded-lg'
    : variant === 'card'
      ? 'w-full rounded-t-[11px]'
      : 'w-full max-w-[640px] mx-auto rounded-lg'
  const sizes = variant === 'thumb'
    ? '(min-width: 640px) 96px, 80px'
    : variant === 'card'
      ? '(min-width: 1280px) 380px, (min-width: 1024px) 30vw, (min-width: 640px) 46vw, calc(100vw - 32px)'
      : '(min-width: 640px) 640px, calc(100vw - 64px)'
  const available = !!image?.src && failedSrc !== image.src

  return (
    <span
      className={'block overflow-hidden bg-neutral-200/10 border border-white/5 ' + size + ' ' + className}
      style={{ aspectRatio: '4 / 3', backgroundColor: index && image && !available ? (image.category ? '#F7F2EA' : '#F1F1F3') : 'rgba(128,128,128,0.16)' }}
      data-exercise-image={available ? 'image' : index ? 'placeholder' : 'loading'}
      role={available || decorative ? undefined : 'img'}
      aria-label={available || decorative ? undefined : (image?.alt ?? name)}
      aria-hidden={decorative && !available ? true : undefined}
    >
      {index && !available && <ExerciseCategoryGlyph category={image?.category ?? null} variant={variant} />}
      {available && image?.src && (
        <img
          src={image.src}
          srcSet={image.srcSet ?? undefined}
          sizes={sizes}
          alt={decorative ? '' : image.alt}
          width={variant === 'thumb' ? 160 : 640}
          height={variant === 'thumb' ? 120 : 480}
          loading="lazy"
          decoding="async"
          onError={() => setFailedSrc(image.src)}
          className="block w-full h-full object-cover"
        />
      )}
    </span>
  )
}

export function ExerciseImageRow({
  name, custom = false, children, className = '',
}: {
  name: string
  custom?: boolean
  children: ReactNode
  className?: string
}) {
  const [expanded, setExpanded] = useState(false)
  return (
    <div className={'min-w-0 ' + className}>
      <div className="flex items-center gap-3">
        <button
          type="button"
          aria-expanded={expanded}
          aria-label={(expanded ? 'Hide details for ' : 'Show details for ') + name}
          onClick={() => setExpanded((value) => !value)}
          className="shrink-0 rounded-lg cursor-pointer"
        >
          <ExerciseImage name={name} custom={custom} />
        </button>
        <div className="flex-1 min-w-0">{children}</div>
      </div>
      {expanded && (
        <div className="mt-3" data-testid="exercise-image-detail">
          <ExerciseImage name={name} custom={custom} variant="detail" />
        </div>
      )}
    </div>
  )
}
