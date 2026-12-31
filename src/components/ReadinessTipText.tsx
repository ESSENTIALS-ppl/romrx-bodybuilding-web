import { suggestionCitation, suggestionDisplayText, type SuggestionEntry } from '../lib/unifiedReadiness'

export function ReadinessTipText({ entry }: { entry: SuggestionEntry }) {
  const text = suggestionDisplayText(entry)
  const citation = suggestionCitation(entry)
  return <>{text.split(/(Zone Fuel|Zone Sweat)/).map((part, i) =>
    part === 'Zone Fuel' || part === 'Zone Sweat'
      ? <a key={i} href={'https://romrx.io/dashboard/fuel'} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">{part}</a>
      : <span key={i}>{part}</span>
  )}{citation && <>{' '}<span className="readiness-cite whitespace-nowrap text-[10.5px] leading-tight opacity-60" data-testid="readiness-citation">{citation}</span></>}</>
}
