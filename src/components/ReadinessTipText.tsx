import { suggestionDisplayText, type SuggestionEntry } from '../lib/unifiedReadiness'

export function ReadinessTipText({ entry }: { entry: SuggestionEntry }) {
  const text = suggestionDisplayText(entry)
  return <>{text.split(/(Zone Fuel|Zone Sweat)/).map((part, i) =>
    part === 'Zone Fuel' || part === 'Zone Sweat'
      ? <a key={i} href={'https://romrx.io/dashboard/fuel'} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">{part}</a>
      : <span key={i}>{part}</span>
  )}</>
}
