import config from '../data/readiness-tip-topics.json'
import { ReadinessPrepIcon } from './ReadinessPrepIcon'

const icons: Record<string, string> = config.prepIcons

export function ReadinessPrepList({ steps, ids }: { steps: readonly string[]; ids?: readonly string[] }) {
  const showIcons = ids?.some((id) => id in icons) ?? false
  if (!showIcons) {
    return (
      <ul className="list-disc pl-5 space-y-1 text-xs" data-result-part="prep">
        {steps.map((step, i) => <li key={i}>{step}</li>)}
      </ul>
    )
  }
  return (
    <ul className="list-none space-y-2 text-xs" data-result-part="prep">
      {steps.map((step, i) => {
        const id = ids?.[i] ?? ''
        return (
          <li key={i} className="flex items-center gap-2.5">
            <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center" aria-hidden="true">
              {id in icons ? <ReadinessPrepIcon id={id} size={24} /> : <span className="h-1 w-1 rounded-full bg-current opacity-60" />}
            </span>
            <span>{step}</span>
          </li>
        )
      })}
    </ul>
  )
}
