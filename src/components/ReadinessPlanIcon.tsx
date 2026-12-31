// Plan, peak pose and arrow icons from the approved v4e icons.
const ICONS: Record<string, string> = {
  "bb-prep-stairs": "<svg width=\"100%\" height=\"100%\" class=\"ico\" data-icon=\"bb-prep-stairs\" viewBox=\"0 0 32 32\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M3 27H10V20H17V13H24V6H29\"/><path d=\"M3 27H29V6\"/></svg>",
  "arrow-right": "<svg width=\"100%\" height=\"100%\" class=\"ico\" data-icon=\"arrow-right\" viewBox=\"0 0 32 32\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M5 16H27M19 8L27 16L19 24\"/></svg>",
  "bb-barbell": "<svg width=\"100%\" height=\"100%\" class=\"ico\" data-icon=\"bb-barbell\" viewBox=\"0 0 32 32\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M2 12H5M5 7H8V17H5ZM8 10H24M24 7H27V17H24ZM27 12H30M10 12H22\"/></svg>",
}

export function ReadinessPlanIcon({ name }: { name: string }) {
  return (
    <span
      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[13px] bg-[#192B30] text-miami-teal"
      data-result-part="plan-icon"
      aria-hidden="true"
    >
      <span className="block h-7 w-7" dangerouslySetInnerHTML={{ __html: ICONS[name] }} />
    </span>
  )
}

export function ReadinessArrow() {
  return <span className="inline-block h-6 w-6 shrink-0" data-result-part="arrow" aria-hidden="true" dangerouslySetInnerHTML={{ __html: ICONS['arrow-right'] }} />
}
