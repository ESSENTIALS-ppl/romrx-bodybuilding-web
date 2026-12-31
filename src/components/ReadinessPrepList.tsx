export function ReadinessPrepList({ steps }: { steps: readonly string[] }) {
  return (
    <ul className="list-disc pl-5 space-y-1 text-xs" data-result-part="prep">
      {steps.map((step, i) => <li key={i}>{step}</li>)}
    </ul>
  )
}
