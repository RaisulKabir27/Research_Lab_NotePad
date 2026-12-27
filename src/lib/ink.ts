import { getStroke } from 'perfect-freehand'
import { boundsOf, hitTest } from './geometry'
import type { Annot, Rect, TextAnnot } from './types'

// One description of each mark is used for the screen, for crops and for the exported PDF,
// so that all three look the same.
export type PathCmd =
  | ['M', number, number]
  | ['L', number, number]
  | ['Q', number, number, number, number]
  | ['C', number, number, number, number, number, number]
  | ['Z']

export interface Paint {
  path: PathCmd[]
  fill?: string
  stroke?: { color: string; width: number; join: 'round' | 'miter' }
  alpha: number
  multiply: boolean
  /** For multiplied paints: the color and alpha that look the same on white without blending. */
  tint?: { color: string; alpha: number }
}

export function hexToRgb(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

export function mixWithWhite(hex: string, strength: number): string {
  const [r, g, b] = hexToRgb(hex)
  const m = (c: number) =>
    Math.round(255 - (255 - c) * strength)
      .toString(16)
      .padStart(2, '0')
  return `#${m(r)}${m(g)}${m(b)}`
}

export const isHighlight = (a: Annot) => a.type === 'highlighter' || a.type === 'highlight'

/** Pencils that report pressure give a line that swells; the rest give an even line. */
function pressureVaries(pts: number[]): boolean {
  const first = pts[2]
  for (let i = 5; i < pts.length; i += 3) if (Math.abs(pts[i]! - first!) > 0.02) return true
  return false
}

export function penOutline(pts: number[], width: number, finished = true): PathCmd[] {
  const input: [number, number, number][] = []
  for (let i = 0; i < pts.length; i += 3) input.push([pts[i]!, pts[i + 1]!, pts[i + 2]!])
  const varied = pressureVaries(pts)
  const outline = getStroke(input, {
    size: width * (varied ? 1.25 : 1),
    thinning: varied ? 0.55 : 0,
    smoothing: 0.5,
    streamline: 0.3,
    simulatePressure: false,
    last: finished,
  })
  if (outline.length < 3) return []
  const cmds: PathCmd[] = []
  const first = outline[0]!
  cmds.push(['M', first[0]!, first[1]!])
  for (let i = 1; i <= outline.length; i++) {
    const p = outline[i % outline.length]!
    const q = outline[(i + 1) % outline.length]!
    if (i === outline.length) break
    cmds.push(['Q', p[0]!, p[1]!, (p[0]! + q[0]!) / 2, (p[1]! + q[1]!) / 2])
  }
  cmds.push(['Z'])
  return cmds
}

function smoothLine(pts: number[]): PathCmd[] {
  const cmds: PathCmd[] = [['M', pts[0]!, pts[1]!]]
  if (pts.length === 3) {
    cmds.push(['L', pts[0]! + 0.01, pts[1]!])
    return cmds
  }
  for (let i = 3; i + 3 < pts.length; i += 3) {
    const x = pts[i]!
    const y = pts[i + 1]!
    cmds.push(['Q', x, y, (x + pts[i + 3]!) / 2, (y + pts[i + 4]!) / 2])
  }
  cmds.push(['L', pts[pts.length - 3]!, pts[pts.length - 2]!])
  return cmds
}

export const rectPath = ([x, y, w, h]: Rect): PathCmd[] => [
  ['M', x, y],
  ['L', x + w, y],
  ['L', x + w, y + h],
  ['L', x, y + h],
  ['Z'],
]

function ellipsePath(x: number, y: number, w: number, h: number): PathCmd[] {
  const k = 0.5522847498
  const rx = w / 2
  const ry = h / 2
  const cx = x + rx
  const cy = y + ry
  return [
    ['M', cx + rx, cy],
    ['C', cx + rx, cy + ry * k, cx + rx * k, cy + ry, cx, cy + ry],
    ['C', cx - rx * k, cy + ry, cx - rx, cy + ry * k, cx - rx, cy],
    ['C', cx - rx, cy - ry * k, cx - rx * k, cy - ry, cx, cy - ry],
    ['C', cx + rx * k, cy - ry, cx + rx, cy - ry * k, cx + rx, cy],
    ['Z'],
  ]
}

/** Everything except typed text, which needs a font. */
export function paintsOf(a: Annot, finished = true): Paint[] {
  switch (a.type) {
    case 'pen':
      return [
        { path: penOutline(a.pts, a.width, finished), fill: a.color, alpha: a.opacity, multiply: false },
      ]
    case 'highlighter':
      return [
        {
          path: smoothLine(a.pts),
          stroke: { color: mixWithWhite(a.color, a.opacity), width: a.width, join: 'round' },
          alpha: 1,
          multiply: true,
          tint: { color: a.color, alpha: a.opacity },
        },
      ]
    case 'line':
      return [
        {
          path: [
            ['M', a.x1, a.y1],
            ['L', a.x2, a.y2],
          ],
          stroke: { color: a.color, width: a.width, join: 'round' },
          alpha: a.opacity,
          multiply: false,
        },
      ]
    case 'arrow': {
      const len = Math.hypot(a.x2 - a.x1, a.y2 - a.y1) || 1
      const ux = (a.x2 - a.x1) / len
      const uy = (a.y2 - a.y1) / len
      const head = Math.min(Math.max(a.width * 4, 7), len)
      const half = head * 0.42
      const bx = a.x2 - ux * head
      const by = a.y2 - uy * head
      return [
        {
          path: [
            ['M', a.x1, a.y1],
            ['L', bx + ux * head * 0.2, by + uy * head * 0.2],
          ],
          stroke: { color: a.color, width: a.width, join: 'round' },
          alpha: a.opacity,
          multiply: false,
        },
        {
          path: [
            ['M', a.x2, a.y2],
            ['L', bx - uy * half, by + ux * half],
            ['L', bx + uy * half, by - ux * half],
            ['Z'],
          ],
          fill: a.color,
          alpha: a.opacity,
          multiply: false,
        },
      ]
    }
    case 'rect':
      return [
        {
          path: rectPath([a.x, a.y, a.w, a.h]),
          stroke: { color: a.color, width: a.width, join: 'miter' },
          alpha: a.opacity,
          multiply: false,
        },
      ]
    case 'ellipse':
      return [
        {
          path: ellipsePath(a.x, a.y, a.w, a.h),
          stroke: { color: a.color, width: a.width, join: 'round' },
          alpha: a.opacity,
          multiply: false,
        },
      ]
    case 'highlight':
      return a.rects.map((r) => ({
        path: rectPath(r),
        fill: mixWithWhite(a.color, a.opacity),
        alpha: 1,
        multiply: true,
        tint: { color: a.color, alpha: a.opacity },
      }))
    case 'underline':
    case 'strike':
      return a.rects.map(([x, y, w, h]) => {
        const ly = a.type === 'underline' ? y + h * 0.98 : y + h * 0.56
        return {
          path: [
            ['M', x, ly],
            ['L', x + w, ly],
          ] as PathCmd[],
          stroke: { color: a.color, width: Math.max(0.9, h * 0.09), join: 'round' as const },
          alpha: a.opacity,
          multiply: false,
        }
      })
    case 'text':
      return []
  }
}

// --- Typed text -------------------------------------------------------------

export const TEXT_FONT = 'Helvetica, Arial, "Kohinoor Bangla", "Noto Sans Bengali", sans-serif'
export const LINE_HEIGHT = 1.28
export const ASCENT = 0.98

let measureCtx: CanvasRenderingContext2D | null | undefined
function measure(text: string, size: number): number {
  if (measureCtx === undefined) {
    try {
      measureCtx = document.createElement('canvas').getContext('2d')
    } catch {
      measureCtx = null
    }
  }
  if (!measureCtx) return text.length * size * 0.5
  measureCtx.font = `100px ${TEXT_FONT}`
  return (measureCtx.measureText(text).width * size) / 100
}

const lineCache = new WeakMap<TextAnnot, string[]>()

export function wrapText(text: string, width: number, widthOf: (s: string) => number): string[] {
  const out: string[] = []
  for (const para of text.split('\n')) {
    let line = ''
    for (const token of para.split(/(\s+)/)) {
      if (widthOf(line + token) <= width || !line) {
        line += token
        // A single word that is wider than the box is broken between characters.
        while (widthOf(line.trimEnd()) > width && line.length > 1) {
          let n = line.length - 1
          while (n > 1 && widthOf(line.slice(0, n)) > width) n--
          out.push(line.slice(0, n))
          line = line.slice(n)
        }
      } else {
        out.push(line.trimEnd())
        line = token.trimStart()
      }
    }
    out.push(line.trimEnd())
  }
  return out
}

export function textLines(a: TextAnnot): string[] {
  let lines = lineCache.get(a)
  if (!lines) {
    lines = wrapText(a.text, a.w, (s) => measure(s, a.size))
    lineCache.set(a, lines)
  }
  return lines
}

export const textHeight = (a: TextAnnot) => textLines(a).length * a.size * LINE_HEIGHT

export const annotBounds = (a: Annot): Rect => boundsOf(a, textHeight)
export const annotHit = (a: Annot, x: number, y: number, r: number) => hitTest(a, x, y, r, textHeight)

// --- Canvas -----------------------------------------------------------------

function toPath2D(cmds: PathCmd[]): Path2D {
  const p = new Path2D()
  for (const c of cmds) {
    if (c[0] === 'M') p.moveTo(c[1], c[2])
    else if (c[0] === 'L') p.lineTo(c[1], c[2])
    else if (c[0] === 'Q') p.quadraticCurveTo(c[1], c[2], c[3], c[4])
    else if (c[0] === 'C') p.bezierCurveTo(c[1], c[2], c[3], c[4], c[5], c[6])
    else p.closePath()
  }
  return p
}

type CanvasPaint = Omit<Paint, 'path'> & { path2d: Path2D }
const paintCache = new WeakMap<Annot, CanvasPaint[]>()

export function drawAnnot(
  ctx: CanvasRenderingContext2D,
  a: Annot,
  opts: { blend?: boolean; live?: boolean } = {},
): void {
  if (a.type === 'text') {
    ctx.globalAlpha = 1
    ctx.fillStyle = a.color
    ctx.textBaseline = 'alphabetic'
    ctx.font = `${a.size}px ${TEXT_FONT}`
    textLines(a).forEach((line, i) => ctx.fillText(line, a.x, a.y + (i * LINE_HEIGHT + ASCENT) * a.size))
    return
  }
  let paints = opts.live ? undefined : paintCache.get(a)
  if (!paints) {
    paints = paintsOf(a, !opts.live).map(({ path, ...rest }) => ({ ...rest, path2d: toPath2D(path) }))
    if (!opts.live) paintCache.set(a, paints)
  }
  for (const p of paints) {
    // While a highlight is being drawn it is see-through; when finished it is multiplied with the page.
    const tint = opts.live ? p.tint : undefined
    ctx.globalAlpha = tint?.alpha ?? p.alpha
    if (opts.blend) ctx.globalCompositeOperation = p.multiply ? 'multiply' : 'source-over'
    if (p.fill) {
      ctx.fillStyle = tint?.color ?? p.fill
      ctx.fill(p.path2d)
    }
    if (p.stroke) {
      ctx.strokeStyle = tint?.color ?? p.stroke.color
      ctx.lineWidth = p.stroke.width
      ctx.lineCap = p.stroke.join === 'round' ? 'round' : 'butt'
      ctx.lineJoin = p.stroke.join
      ctx.stroke(p.path2d)
    }
  }
  ctx.globalAlpha = 1
  if (opts.blend) ctx.globalCompositeOperation = 'source-over'
}

/** Draw every mark on an opaque picture of the page: highlights first, ink on top. */
export function drawAnnots(ctx: CanvasRenderingContext2D, annots: Annot[]): void {
  for (const a of annots) if (isHighlight(a)) drawAnnot(ctx, a, { blend: true })
  for (const a of annots) if (!isHighlight(a)) drawAnnot(ctx, a, { blend: true })
}
