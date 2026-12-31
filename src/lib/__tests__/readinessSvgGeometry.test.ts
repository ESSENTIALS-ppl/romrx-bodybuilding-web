import { describe, expect, it } from 'vitest'
import ts from 'typescript'

const files = import.meta.glob<string>(
  [
    '/src/data/**/*readiness*.json',
    '/src/data/**/*gauge*.json',
    '/src/lib/**/*eadiness*.ts',
    '/src/components/**/*eadiness*.ts',
    '/src/components/**/*eadiness*.tsx',
  ],
  { query: '?raw', import: 'default', eager: true },
)

type Icon = { name: string; svg: string }
type Point = [number, number]

const SHAPES = new Set(['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon'])
const containers = new Set(['svg', 'g', 'defs', 'linearGradient', 'radialGradient', 'stop', 'title', 'desc', 'clipPath', 'mask'])
const closedShapes = new Set(['rect', 'circle', 'ellipse'])
const number = /[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g

function collect(): Icon[] {
  const icons: Icon[] = []
  const add = (name: string, value: string) => {
    if (/^\s*<(?:svg|path|rect|circle|ellipse|line|polyline|polygon|g)\b/.test(value)) {
      icons.push({ name, svg: value })
    }
  }
  for (const [file, source] of Object.entries(files)) {
    if (/\.test\.tsx?$/.test(file)) continue
    if (file.endsWith('.json')) {
      const walk = (value: unknown, name: string): void => {
        if (typeof value === 'string') add(name, value)
        else if (Array.isArray(value)) value.forEach((v, i) => walk(v, name + '[' + i + ']'))
        else if (value && typeof value === 'object') {
          for (const [key, child] of Object.entries(value)) walk(child, name + '.' + key)
        }
      }
      walk(JSON.parse(source), file)
    } else {
      const parsed = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
      const walk = (node: ts.Node): void => {
        if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
          const line = parsed.getLineAndCharacterOfPosition(node.getStart(parsed)).line + 1
          add(file + ':' + line, node.text)
        }
        ts.forEachChild(node, walk)
      }
      walk(parsed)
    }
  }
  return icons
}

function pathPoints(d: string): Point[] {
  const points: Point[] = []
  const tokens: string[] = []
  let pos = 0
  const token = /[\s,]+|([a-df-zA-DF-Z])|([-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?)/y
  while (pos < d.length) {
    token.lastIndex = pos
    const match = token.exec(d)
    if (!match) throw new Error('Invalid path data: ' + d)
    if (match[1] || match[2]) tokens.push(match[1] || match[2])
    pos = token.lastIndex
  }

  const counts: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 }
  let i = 0
  let command = ''
  let previous = ''
  let x = 0, y = 0, startX = 0, startY = 0
  let controlX = 0, controlY = 0

  while (i < tokens.length) {
    if (/^[A-Za-z]$/.test(tokens[i])) command = tokens[i++]
    if (!command) throw new Error('Missing path command: ' + d)
    const upper = command.toUpperCase()
    if (!(upper in counts)) throw new Error('Unsupported path command: ' + command)
    if (upper === 'Z') {
      points.push([startX, startY])
      x = startX
      y = startY
      previous = upper
      command = ''
      continue
    }
    const count = counts[upper]
    const values = tokens.slice(i, i + count).map(Number)
    if (values.length !== count || values.some(v => !Number.isFinite(v))) throw new Error('Invalid path arguments: ' + d)
    i += count
    const relative = command !== upper
    const px = (n: number) => n + (relative ? x : 0)
    const py = (n: number) => n + (relative ? y : 0)
    let endX = x, endY = y
    const curve = (controls: Point[]) => {
      for (let step = 1; step <= 32; step++) {
        const t = step / 32
        let work = controls.map(p => [...p] as Point)
        while (work.length > 1) {
          work = work.slice(1).map((p, j) => [
            work[j][0] + (p[0] - work[j][0]) * t,
            work[j][1] + (p[1] - work[j][1]) * t,
          ])
        }
        points.push(work[0])
      }
    }

    if (upper === 'M' || upper === 'L') {
      endX = px(values[0]); endY = py(values[1])
      points.push([endX, endY])
      if (upper === 'M') {
        startX = endX; startY = endY
        command = relative ? 'l' : 'L'
      }
    } else if (upper === 'H' || upper === 'V') {
      if (upper === 'H') endX = px(values[0])
      else endY = py(values[0])
      points.push([endX, endY])
    } else if (upper === 'C' || upper === 'S') {
      const firstX = upper === 'C' ? px(values[0]) : (previous === 'C' || previous === 'S' ? 2 * x - controlX : x)
      const firstY = upper === 'C' ? py(values[1]) : (previous === 'C' || previous === 'S' ? 2 * y - controlY : y)
      const offset = upper === 'C' ? 2 : 0
      controlX = px(values[offset])
      controlY = py(values[offset + 1])
      endX = px(values[offset + 2])
      endY = py(values[offset + 3])
      curve([[x, y], [firstX, firstY], [controlX, controlY], [endX, endY]])
    } else if (upper === 'Q' || upper === 'T') {
      controlX = upper === 'Q' ? px(values[0]) : (previous === 'Q' || previous === 'T' ? 2 * x - controlX : x)
      controlY = upper === 'Q' ? py(values[1]) : (previous === 'Q' || previous === 'T' ? 2 * y - controlY : y)
      const offset = upper === 'Q' ? 2 : 0
      endX = px(values[offset])
      endY = py(values[offset + 1])
      curve([[x, y], [controlX, controlY], [endX, endY]])
    } else if (upper === 'A') {
      let rx = Math.abs(values[0]), ry = Math.abs(values[1])
      const phi = values[2] * Math.PI / 180
      const large = values[3], sweep = values[4]
      endX = px(values[5]); endY = py(values[6])
      if (rx === 0 || ry === 0 || (x === endX && y === endY)) {
        points.push([endX, endY])
      } else {
        const cos = Math.cos(phi), sin = Math.sin(phi)
        const dx = (x - endX) / 2, dy = (y - endY) / 2
        const xp = cos * dx + sin * dy, yp = -sin * dx + cos * dy
        const scale = xp * xp / (rx * rx) + yp * yp / (ry * ry)
        if (scale > 1) {
          rx *= Math.sqrt(scale)
          ry *= Math.sqrt(scale)
        }
        const numerator = rx * rx * ry * ry - rx * rx * yp * yp - ry * ry * xp * xp
        const denominator = rx * rx * yp * yp + ry * ry * xp * xp
        const factor = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, numerator / denominator))
        const cxp = factor * rx * yp / ry
        const cyp = -factor * ry * xp / rx
        const cx = cos * cxp - sin * cyp + (x + endX) / 2
        const cy = sin * cxp + cos * cyp + (y + endY) / 2
        const ux = (xp - cxp) / rx, uy = (yp - cyp) / ry
        const vx = (-xp - cxp) / rx, vy = (-yp - cyp) / ry
        const start = Math.atan2(uy, ux)
        let delta = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy)
        if (!sweep && delta > 0) delta -= 2 * Math.PI
        if (sweep && delta < 0) delta += 2 * Math.PI
        for (let step = 1; step <= 64; step++) {
          const angle = start + delta * step / 64
          points.push([
            cx + cos * rx * Math.cos(angle) - sin * ry * Math.sin(angle),
            cy + sin * rx * Math.cos(angle) + cos * ry * Math.sin(angle),
          ])
        }
      }
    }
    x = endX
    y = endY
    previous = upper
  }
  return points
}

function invalidShapes(icon: Icon): string[] {
  const failures: string[] = []
  let shapeCount = 0
  for (const match of icon.svg.matchAll(/<([A-Za-z][\w:-]*)\b([^>]*?)\/?>/g)) {
    const tag = match[1]
    if (containers.has(tag)) continue
    shapeCount++
    const attrs: Record<string, string> = {}
    for (const a of match[2].matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
      attrs[a[1]] = a[2] ?? a[3]
    }
    const n = (key: string) => attrs[key] === undefined ? 0 : parseFloat(attrs[key])
    try {
      if (!SHAPES.has(tag)) throw new Error('Unsupported SVG element')
      if (attrs.display === 'none' || attrs.visibility === 'hidden') throw new Error('Hidden SVG element')
      let points: Point[]
      if (tag === 'rect') points = [[n('x'), n('y')], [n('x') + n('width'), n('y') + n('height')]]
      else if (tag === 'circle') points = [[n('cx') - n('r'), n('cy') - n('r')], [n('cx') + n('r'), n('cy') + n('r')]]
      else if (tag === 'ellipse') points = [[n('cx') - n('rx'), n('cy') - n('ry')], [n('cx') + n('rx'), n('cy') + n('ry')]]
      else if (tag === 'line') points = [[n('x1'), n('y1')], [n('x2'), n('y2')]]
      else if (tag === 'polyline' || tag === 'polygon') {
        const values = (attrs.points || '').match(number)?.map(Number) ?? []
        if (values.length % 2) throw new Error('Invalid points')
        points = []
        for (let i = 0; i < values.length; i += 2) points.push([values[i], values[i + 1]])
      } else points = pathPoints(attrs.d || '')

      const xs = points.map(p => p[0]), ys = points.map(p => p[1])
      const width = Math.max(...xs) - Math.min(...xs)
      const height = Math.max(...ys) - Math.min(...ys)
      const negative = ['width', 'height', 'r', 'rx', 'ry'].some(key => attrs[key] !== undefined && n(key) < 0)
      const valid = points.length > 0 && Number.isFinite(width) && Number.isFinite(height) && !negative &&
        (closedShapes.has(tag) ? width > 0 && height > 0 : width > 0 || height > 0)
      if (!valid) failures.push(icon.name + ': ' + match[0] + ' has bounding box ' + width + ' by ' + height)
    } catch (error) {
      failures.push(icon.name + ': ' + match[0] + ' ' + String(error))
    }
  }
  if (shapeCount === 0) failures.push(icon.name + ': no SVG shapes')
  return failures
}

describe('readiness inline SVG geometry', () => {
  it('gives every shape in every readiness icon a non-empty bounding box', () => {
    const icons = collect()
    const required = ['/src/data/readiness-questions.json', '/src/data/readiness-tip-topics.json', '/src/components/ReadinessPlanIcon.tsx', '/src/lib/bbReadinessIcons.ts']
    for (const file of required) {
      expect(icons.some(icon => icon.name.startsWith(file + '.') || icon.name.startsWith(file + ':')), file).toBe(true)
    }
    expect(icons.flatMap(invalidShapes)).toEqual([])
  })

  it('detects zero-size and incomplete shapes while allowing straight lines', () => {
    const rect = invalidShapes({ name: 'broken', svg: '<svg><rect x="6" y="5" rx="2"/></svg>' })
    expect(rect).toHaveLength(1)
    expect(invalidShapes({ name: 'broken', svg: '<svg><rect width="0" height="4"/><circle r="0"/><path d="M2 2"/><line x1="1" y1="1" x2="1" y2="1"/></svg>' })).toHaveLength(4)
    expect(invalidShapes({ name: 'valid', svg: '<svg><rect x="6" y="5" width="20" height="14" rx="2"/><path d="M6 28H26M16 2V6"/><line x1="1" y1="3" x2="8" y2="3"/></svg>' })).toEqual([])
  })
})
