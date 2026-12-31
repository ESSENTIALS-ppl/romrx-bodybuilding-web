import { Children, createContext, useContext, useId, useState, type ButtonHTMLAttributes, type HTMLAttributes } from 'react'
import { ChevronDown } from 'lucide-react'

export function DisclosureChevron({ open = false }: { open?: boolean }) {
  return (
    <ChevronDown
      size={16}
      color="currentColor"
      aria-hidden="true"
      className={'romrx-disclosure-chevron' + (open ? ' is-open' : '')}
    />
  )
}

interface DisclosureState {
  open: boolean
  toggle: () => void
  id: string
}
const DisclosureContext = createContext<DisclosureState | null>(null)

export function Disclosure({ children, open: initialOpen, ...props }: HTMLAttributes<HTMLDivElement> & { open?: boolean }) {
  const [open, setOpen] = useState(Boolean(initialOpen))
  const id = useId()
  const [summary, ...content] = Children.toArray(children)
  return (
    <DisclosureContext.Provider value={{ open, toggle: () => setOpen(value => !value), id }}>
      <div {...props} data-disclosure="" data-open={open ? '' : undefined}>
        {summary}
        <div id={id} hidden={!open}>{content}</div>
      </div>
    </DisclosureContext.Provider>
  )
}

export function DisclosureSummary({ children, className = '', inline = false, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { inline?: boolean }) {
  const disclosure = useContext(DisclosureContext)
  if (!disclosure) throw new Error('DisclosureSummary requires Disclosure')
  const between = className.split(/\s+/).includes('justify-between')
  return (
    <button
      {...props}
      type="button"
      className={'romrx-disclosure-summary' + (inline ? ' romrx-disclosure-inline' : '') + (between ? ' romrx-disclosure-between' : '') + ' ' + className}
      aria-expanded={disclosure.open}
      aria-controls={disclosure.id}
      onClick={disclosure.toggle}
    >
      {children}
      <DisclosureChevron open={disclosure.open} />
    </button>
  )
}
