interface Props {
  title: string
  subtitle?: string
  badge?: string
  badgeColor?: string
  action?: React.ReactNode
  stacked?: boolean
}

export function PageHeader({ title, subtitle, badge, action, stacked = false }: Props) {
  if (stacked) {
    return (
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 mb-6 sm:flex sm:justify-between sm:gap-4">
        <div className="contents sm:block sm:min-w-0">
          <h1 className="col-start-1 row-start-1 font-display font-bold text-3xl text-miami-text tracking-tight">{title}</h1>
          {subtitle && (
            <p className="col-span-2 row-start-2 text-sm text-miami-text/70 mt-0.5">{subtitle}</p>
          )}
        </div>
        <div className="contents sm:flex sm:items-center sm:gap-4 sm:shrink-0">
          {badge && (
            <span className="col-start-2 row-start-1 justify-self-end text-sm font-medium text-miami-text/80 whitespace-nowrap">
              {badge}
            </span>
          )}
          {action && <div className="col-span-2 row-start-3 mt-2 sm:mt-0 flex [&>*]:w-full sm:[&>*]:w-auto">{action}</div>}
        </div>
      </div>
    )
  }
  return (
    <div className="flex items-center justify-between gap-4 mb-6">
      <div className="min-w-0">
        <h1 className="font-display font-bold text-3xl text-miami-text tracking-tight break-words">{title}</h1>
        {subtitle && (
          <p className="text-sm text-miami-text/70 mt-1">{subtitle}</p>
        )}
      </div>
      {(badge || action) && (
        <div className="flex items-center gap-2 shrink-0">
          {badge && (
            <span className="text-sm font-medium text-miami-text/80 whitespace-nowrap">
              {badge}
            </span>
          )}
          {action}
        </div>
      )}
    </div>
  )
}
