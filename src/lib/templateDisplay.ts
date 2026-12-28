// Convert imported template filenames into readable names without changing stored data.
const MD_FILE = /(?:[\w.-]+[\/\\])*([\w-]+)\.md\b/gi

function humanize(name: string): string {
  return name.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/\b[a-z]/g, c => c.toUpperCase())
}

export function cleanTemplateText(text: string | null | undefined): string | null {
  if (!text) return null
  const t = text.trim()
  const imported = t.match(/^Template workout from\s+(.+?\.md)(.*)$/i)
  if (imported) {
    const name = imported[1].replace(MD_FILE, (_all, base: string) => humanize(base))
    let rest = imported[2].trim()
    if (rest && (['-', ':', '|'].includes(rest[0]) || rest.charCodeAt(0) === 8211)) {
      rest = rest.slice(1).trim()
    }
    return rest ? name + ' · ' + rest.replace(MD_FILE, (_all, base: string) => humanize(base)) : name
  }
  return t.replace(MD_FILE, (_all, base: string) => humanize(base))
}
