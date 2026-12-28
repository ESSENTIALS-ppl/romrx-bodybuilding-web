import { cn } from '../lib/utils'

interface Props {
  title?: React.ReactNode
  subtitle?: string
  children: React.ReactNode
  className?: string
  noPad?: boolean
}

export function SectionCard({ title, subtitle, children, className, noPad }: Props) {
  return (
    <div className={cn('bg-miami-ink rounded-2xl border border-white/10', !noPad && 'p-5 sm:p-6', className)}>
      {title && (
        <div className={cn('mb-4', noPad && 'px-5 pt-5')}>
          <div className="text-base font-semibold text-miami-text">{title}</div>
          {subtitle && <p className="text-sm text-miami-text/70 mt-1">{subtitle}</p>}
        </div>
      )}
      {children}
    </div>
  )
}
