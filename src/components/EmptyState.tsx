import type { LucideIcon } from 'lucide-react'
import { cn } from '../lib/utils'

interface Props {
  icon: LucideIcon
  title: string
  description: string
  action?: React.ReactNode
  className?: string
}

export function EmptyState({ icon: Icon, title, description, action, className }: Props) {
  return (
    <div className={cn('flex flex-col items-center justify-center rounded-2xl border border-white/10 bg-miami-ink py-10 text-center px-5', className)}>
      <div className="w-11 h-11 bg-white/5 rounded-xl flex items-center justify-center mb-4">
        <Icon size={22} className="text-miami-text/75" aria-hidden="true" />
      </div>
      <h3 className="font-sans font-semibold text-lg text-miami-text mb-1">{title}</h3>
      <p className="text-sm text-miami-text/70 max-w-sm leading-relaxed">{description}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  )
}
