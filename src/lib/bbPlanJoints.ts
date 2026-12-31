import config from '../data/readiness-questions.json'

export function bbPlanJoints(exercises: readonly object[]): string[] {
  const labels: string[] = []
  for (const joint of config.planJoints) {
    const needed = exercises.some((exercise) => {
      const value = Number((exercise as Record<string, unknown>)[joint.field])
      return Number.isFinite(value) && value > 0
    })
    if (needed && !labels.includes(joint.label)) labels.push(joint.label)
  }
  return labels
}
