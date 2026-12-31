import config from '../data/readiness-tip-topics.json'

const icons: Record<string, string> = config.prepIcons

export function ReadinessPrepIcon({ id, size = 22 }: { id: string; size?: number }) {
  const icon = icons[id]
  if (!icon) return null
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center text-miami-teal [&>svg]:h-full [&>svg]:w-full"
      style={{ width: size, height: size }}
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: icon }}
    />
  )
}
