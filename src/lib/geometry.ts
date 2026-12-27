import type { Annot, Rect, StrokeAnnot } from './types'

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
export const round2 = (v: number) => Math.round(v * 100) / 100

export function normRect(x1: number, y1: number, x2: number, y2: number): Rect {
  return [Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1)]
}

export function unionRects(rects: Rect[]): Rect | null {
  if (!rects.length) return null
  let x1 = Infinity
  let y1 = Infinity
  let x2 = -Infinity
  let y2 = -Infinity
  for (const [x, y, w, h] of rects) {
    x1 = Math.min(x1, x)
    y1 = Math.min(y1, y)
    x2 = Math.max(x2, x + w)
    y2 = Math.max(y2, y + h)
  }
  return [x1, y1, x2 - x1, y2 - y1]
}

export const rectsOverlap = (a: Rect, b: Rect) =>
  a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3]

export const rectContains = (r: Rect, x: number, y: number, pad = 0) =>
  x >= r[0] - pad && x <= r[0] + r[2] + pad && y >= r[1] - pad && y <= r[1] + r[3] + pad

export function intersect(a: Rect, b: Rect): Rect {
  const x = Math.max(a[0], b[0])
  const y = Math.max(a[1], b[1])
  return [
    x,
    y,
    Math.max(0, Math.min(a[0] + a[2], b[0] + b[2]) - x),
    Math.max(0, Math.min(a[1] + a[3], b[1] + b[3]) - y),
  ]
}

export function clampRect(r: Rect, w: number, h: number): Rect {
  const x1 = clamp(r[0], 0, w)
  const y1 = clamp(r[1], 0, h)
  const x2 = clamp(r[0] + r[2], 0, w)
  const y2 = clamp(r[1] + r[3], 0, h)
  return [x1, y1, x2 - x1, y2 - y1]
}

export function distToSegment(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): number {
  const dx = x2 - x1
  const dy = y2 - y1
  const len2 = dx * dx + dy * dy
  const t = len2 === 0 ? 0 : clamp(((px - x1) * dx + (py - y1) * dy) / len2, 0, 1)
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy))
}

export function pointInPolygon(x: number, y: number, poly: [number, number][]): boolean {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!
    const [xj, yj] = poly[j]!
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

export function polygonBounds(poly: [number, number][]): Rect {
  return unionRects(poly.map(([x, y]) => [x, y, 0, 0])) ?? [0, 0, 0, 0]
}

/** Text height is needed for bounds; the caller supplies it because it depends on line wrapping. */
export function boundsOf(a: Annot, textHeight: (a: Extract<Annot, { type: 'text' }>) => number): Rect {
  switch (a.type) {
    case 'pen':
    case 'highlighter': {
      let x1 = Infinity
      let y1 = Infinity
      let x2 = -Infinity
      let y2 = -Infinity
      for (let i = 0; i < a.pts.length; i += 3) {
        const x = a.pts[i]!
        const y = a.pts[i + 1]!
        if (x < x1) x1 = x
        if (x > x2) x2 = x
        if (y < y1) y1 = y
        if (y > y2) y2 = y
      }
      const p = a.width / 2
      return [x1 - p, y1 - p, x2 - x1 + 2 * p, y2 - y1 + 2 * p]
    }
    case 'line':
    case 'arrow': {
      const p = a.type === 'arrow' ? Math.max(a.width * 2, 4) : a.width / 2
      const [x, y, w, h] = normRect(a.x1, a.y1, a.x2, a.y2)
      return [x - p, y - p, w + 2 * p, h + 2 * p]
    }
    case 'rect':
    case 'ellipse': {
      const p = a.width / 2
      return [a.x - p, a.y - p, a.w + 2 * p, a.h + 2 * p]
    }
    case 'text':
      return [a.x, a.y, a.w, textHeight(a)]
    default:
      return unionRects(a.rects) ?? [0, 0, 0, 0]
  }
}

/** Is the point within `r` of the visible mark? */
export function hitTest(
  a: Annot,
  x: number,
  y: number,
  r: number,
  textHeight: (a: Extract<Annot, { type: 'text' }>) => number,
): boolean {
  if (!rectContains(boundsOf(a, textHeight), x, y, r)) return false
  switch (a.type) {
    case 'pen':
    case 'highlighter': {
      const lim = r + a.width / 2
      const p = a.pts
      if (p.length === 3) return Math.hypot(p[0]! - x, p[1]! - y) <= lim
      for (let i = 0; i + 5 < p.length; i += 3)
        if (distToSegment(x, y, p[i]!, p[i + 1]!, p[i + 3]!, p[i + 4]!) <= lim) return true
      return false
    }
    case 'line':
    case 'arrow':
      return distToSegment(x, y, a.x1, a.y1, a.x2, a.y2) <= r + a.width / 2
    case 'rect': {
      const lim = r + a.width / 2
      const { x: ax, y: ay, w, h } = a
      return (
        distToSegment(x, y, ax, ay, ax + w, ay) <= lim ||
        distToSegment(x, y, ax + w, ay, ax + w, ay + h) <= lim ||
        distToSegment(x, y, ax + w, ay + h, ax, ay + h) <= lim ||
        distToSegment(x, y, ax, ay + h, ax, ay) <= lim
      )
    }
    case 'ellipse': {
      const lim = r + a.width / 2
      const rx = a.w / 2
      const ry = a.h / 2
      const cx = a.x + rx
      const cy = a.y + ry
      const steps = 48
      for (let i = 0; i < steps; i++) {
        const t1 = (i / steps) * Math.PI * 2
        const t2 = ((i + 1) / steps) * Math.PI * 2
        if (
          distToSegment(
            x,
            y,
            cx + rx * Math.cos(t1),
            cy + ry * Math.sin(t1),
            cx + rx * Math.cos(t2),
            cy + ry * Math.sin(t2),
          ) <= lim
        )
          return true
      }
      return false
    }
    case 'text':
      return true
    default:
      return a.rects.some((q) => rectContains(q, x, y, r / 2))
  }
}

/** Marks that follow words in the paper stay where the words are. */
export const isMovable = (a: Annot) => a.type !== 'highlight' && a.type !== 'underline' && a.type !== 'strike'

/** Map a mark from one rectangle to another (move and resize). */
export function mapAnnot<T extends Annot>(a: T, from: Rect, to: Rect): T {
  const sx = from[2] ? to[2] / from[2] : 1
  const sy = from[3] ? to[3] / from[3] : 1
  const mx = (x: number) => round2(to[0] + (x - from[0]) * sx)
  const my = (y: number) => round2(to[1] + (y - from[1]) * sy)
  switch (a.type) {
    case 'pen':
    case 'highlighter': {
      const pts = a.pts.slice()
      for (let i = 0; i < pts.length; i += 3) {
        pts[i] = mx(pts[i]!)
        pts[i + 1] = my(pts[i + 1]!)
      }
      return { ...a, pts }
    }
    case 'line':
    case 'arrow':
      return { ...a, x1: mx(a.x1), y1: my(a.y1), x2: mx(a.x2), y2: my(a.y2) }
    case 'rect':
    case 'ellipse':
      return { ...a, x: mx(a.x), y: my(a.y), w: round2(a.w * sx), h: round2(a.h * sy) }
    case 'text':
      return { ...a, x: mx(a.x), y: my(a.y), w: round2(a.w * sx), size: round2(a.size * Math.min(sx, sy)) }
    default:
      return {
        ...a,
        rects: a.rects.map(([x, y, w, h]): Rect => [mx(x), my(y), round2(w * sx), round2(h * sy)]),
      }
  }
}

/** Scale everything about a mark, line width included. Used when a page mark is carried into a crop. */
export function scaleAnnot<T extends Annot>(a: T, dx: number, dy: number, k: number): T {
  const moved = mapAnnot(a, [-dx, -dy, 1, 1], [0, 0, k, k])
  return 'width' in moved ? { ...moved, width: round2(moved.width * k) } : moved
}

/**
 * Rub out part of a stroke. Returns the surviving pieces, or null when the eraser missed it.
 * `path` is the eraser's movement as a flat list of x, y.
 */
export function eraseFromStroke(a: StrokeAnnot, path: number[], r: number): number[][] | null {
  const lim = r + a.width / 2
  const isErased = (x: number, y: number) => {
    if (path.length === 2) return Math.hypot(path[0]! - x, path[1]! - y) <= lim
    for (let i = 0; i + 3 < path.length; i += 2)
      if (distToSegment(x, y, path[i]!, path[i + 1]!, path[i + 2]!, path[i + 3]!) <= lim) return true
    return false
  }
  // Long straight segments get extra points so that the cut lands where the eraser went.
  const step = Math.max(r / 2, 0.75)
  const dense: number[] = []
  for (let i = 0; i < a.pts.length; i += 3) {
    const x = a.pts[i]!
    const y = a.pts[i + 1]!
    const p = a.pts[i + 2]!
    if (i > 0) {
      const x0 = a.pts[i - 3]!
      const y0 = a.pts[i - 2]!
      const p0 = a.pts[i - 1]!
      const n = Math.floor(Math.hypot(x - x0, y - y0) / step)
      for (let k = 1; k <= n; k++) {
        const t = k / (n + 1)
        dense.push(round2(x0 + (x - x0) * t), round2(y0 + (y - y0) * t), round2(p0 + (p - p0) * t))
      }
    }
    dense.push(x, y, p)
  }
  const pieces: number[][] = []
  let cur: number[] = []
  let hit = false
  for (let i = 0; i < dense.length; i += 3) {
    if (isErased(dense[i]!, dense[i + 1]!)) {
      hit = true
      if (cur.length >= 6) pieces.push(cur)
      cur = []
    } else cur.push(dense[i]!, dense[i + 1]!, dense[i + 2]!)
  }
  if (cur.length >= 6) pieces.push(cur)
  return hit ? pieces : null
}
