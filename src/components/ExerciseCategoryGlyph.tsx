import type { ExerciseCategory } from '../lib/bbExerciseImages'

type Variant = 'card' | 'detail' | 'thumb'

function shape(category: ExerciseCategory | null) {
  switch (category) {
    case 'Lower':
      return <><rect x="11" y="7" width="10" height="4" rx="2"/><rect x="8" y="14" width="16" height="4" rx="2"/><rect x="5" y="21" width="22" height="4" rx="2"/><path d="M4 28h24"/></>
    case 'Push':
      return <path d="M3 10h26M7 6v8M25 6v8M4 8v4M28 8v4M6 19h20M10 19v9M22 19v9M7 28h6M19 28h6"/>
    case 'Pull':
      return <path d="M3 5h26M8 5v23M24 5v23M4 28h8M20 28h8"/>
    case 'Core':
      return <><circle cx="16" cy="16" r="9"/><path d="M2 16h5M25 16h5M2 12v8M30 12v8"/><circle cx="16" cy="16" r="3"/></>
    default:
      return <><rect x="7" y="9" width="5" height="14" rx="1.5"/><rect x="20" y="9" width="5" height="14" rx="1.5"/><path d="M12 16h8M4 12v8M28 12v8"/></>
  }
}

export function ExerciseCategoryGlyph({ category, variant }: { category: ExerciseCategory | null; variant: Variant }) {
  const thumb = variant === 'thumb'
  return (
    <span className="flex h-full w-full items-center justify-center" aria-hidden="true" data-exercise-glyph={category ?? 'neutral'}>
      <span
        className={'flex items-center justify-center rounded-full ' + (thumb ? 'h-11 w-11' : 'h-28 w-28 sm:h-32 sm:w-32')}
        style={{ backgroundColor: category ? '#FFE1EC' : '#E2E8F0', color: category ? '#6D1B78' : '#475569' }}
      >
        <svg
          viewBox="0 0 32 32"
          width={thumb ? 28 : 72}
          height={thumb ? 28 : 72}
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          focusable="false"
          aria-hidden="true"
        >
          {shape(category)}
        </svg>
      </span>
    </span>
  )
}
