import { useContext } from 'react'
import { createPortal } from 'react-dom'
import { BbReadinessHeaderContext } from '../lib/bbReadinessHeader'
import questionConfig from '../data/readiness-questions.json'

export function BbReadinessFrequency() {
  const target = useContext(BbReadinessHeaderContext)
  if (!target) return null
  return createPortal(
    <span
      className="flex shrink-0 items-center whitespace-nowrap md:ml-2 text-[13px] font-medium normal-case leading-normal tracking-normal text-[#B9B5C0]"
      style={{ fontFamily: "'Inter', sans-serif" }}
      data-testid="bb-readiness-frequency"
    >
      {questionConfig.ui.frequency}
    </span>,
    target,
  )
}
