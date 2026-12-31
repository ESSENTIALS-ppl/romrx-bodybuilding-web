// Removes the per-answer background that +Yoga sends to ROMBot, keeping the person's own question.
// Display only: saved rows are not changed.
const START = '[Background for this answer only. Follow it.]'
const END = '\n[End of background. The question follows.]'

export function visibleChatContent<T>(content: T): T | string {
  if (typeof content !== 'string' || !content.startsWith(START + '\n')) return content
  const i = content.indexOf(END, START.length)
  if (i < 0) return content
  const question = content.slice(i + END.length).trim()
  return question || content
}

// Saved titles are truncated, so an old title can contain only the beginning of the background.
export function visibleChatTitle(title: string | null): string {
  if (!title) return ''
  return title.startsWith(START) ? '' : title
}
