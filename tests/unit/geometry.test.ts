import { describe, expect, it } from 'vitest'
import { eraseFromStroke, mapAnnot, pointInPolygon, scaleAnnot } from '../../src/lib/geometry'
import { annotBounds, annotHit, paintsOf, penOutline, wrapText } from '../../src/lib/ink'
import { straighten } from '../../src/lib/pointer'
import type { BoxAnnot, LineAnnot, StrokeAnnot, TextMarkAnnot } from '../../src/lib/types'

const base = { id: 'a', ownerId: 'd', sheetId: 'p0', color: '#d92d2d', createdAt: 1, updatedAt: 1 }
const stroke = (pts: number[], width = 2): StrokeAnnot => ({ ...base, type: 'pen', pts, width, opacity: 1 })
const ellipse: BoxAnnot = { ...base, type: 'ellipse', x: 100, y: 100, w: 80, h: 40, width: 2, opacity: 1 }

describe('bounds and hit testing', () => {
  it('includes the line width', () => {
    expect(annotBounds(stroke([10, 10, 0.5, 30, 20, 0.5]))).toEqual([9, 9, 22, 12])
  })
  it('hits the outline of a circle, not the figure inside it', () => {
    expect(annotHit(ellipse, 180, 120, 3)).toBe(true)
    expect(annotHit(ellipse, 140, 120, 3)).toBe(false)
  })
  it('hits between two far-apart points of a fast stroke', () => {
    expect(annotHit(stroke([0, 0, 0.5, 200, 0, 0.5]), 100, 2, 2)).toBe(true)
  })
  it('hits a highlighted line of text', () => {
    const m: TextMarkAnnot = {
      ...base,
      type: 'highlight',
      rects: [[10, 10, 100, 12]],
      text: 'x',
      opacity: 0.5,
    }
    expect(annotHit(m, 50, 15, 4)).toBe(true)
    expect(annotHit(m, 50, 40, 4)).toBe(false)
  })
})

describe('moving, resizing and scaling', () => {
  it('moves and resizes a shape', () => {
    expect(mapAnnot(ellipse, [100, 100, 80, 40], [0, 0, 160, 80])).toMatchObject({
      x: 0,
      y: 0,
      w: 160,
      h: 80,
    })
  })
  it('carries a page mark into a crop: offset first, then enlarge, line width too', () => {
    const line: LineAnnot = {
      ...base,
      type: 'arrow',
      x1: 110,
      y1: 210,
      x2: 130,
      y2: 220,
      width: 1.5,
      opacity: 1,
    }
    expect(scaleAnnot(line, -100, -200, 2)).toMatchObject({ x1: 20, y1: 20, x2: 60, y2: 40, width: 3 })
  })
  it('does not change the original mark', () => {
    const s = stroke([1, 2, 0.5, 3, 4, 0.5])
    mapAnnot(s, [0, 0, 1, 1], [10, 10, 1, 1])
    expect(s.pts).toEqual([1, 2, 0.5, 3, 4, 0.5])
  })
})

describe('partial eraser', () => {
  it('cuts a straight stroke in two where the eraser crossed it', () => {
    const pieces = eraseFromStroke(stroke([0, 0, 0.5, 100, 0, 0.5]), [50, 0], 5)!
    expect(pieces).toHaveLength(2)
    expect(pieces[0]!.at(-3)!).toBeLessThan(45)
    expect(pieces[1]![0]!).toBeGreaterThan(55)
  })
  it('returns null when it misses', () => {
    expect(eraseFromStroke(stroke([0, 0, 0.5, 100, 0, 0.5]), [50, 40], 5)).toBeNull()
  })
  it('removes a stroke that is completely covered', () => {
    expect(eraseFromStroke(stroke([50, 0, 0.5, 52, 0, 0.5]), [50, 0], 10)).toEqual([])
  })
})

describe('strokes', () => {
  it('straightens a nearly level highlighter stroke and leaves a curved one alone', () => {
    expect(straighten([0, 10, 0.5, 50, 12, 0.5, 100, 11, 0.5], 12)).toEqual([0, 10.5, 0.5, 100, 10.5, 0.5])
    const curve = [0, 0, 0.5, 50, 40, 0.5, 100, 0, 0.5]
    expect(straighten(curve, 12)).toBe(curve)
  })
  it('draws a dot for a tap', () => {
    expect(penOutline([5, 5, 0.5], 2).length).toBeGreaterThan(3)
  })
  it('gives every mark type something to draw', () => {
    const r = { rects: [[0, 0, 10, 10] as [number, number, number, number]], text: 't', opacity: 1 }
    const all = [
      stroke([0, 0, 0.2, 5, 5, 0.9, 9, 2, 0.5]),
      { ...stroke([0, 0, 0.5, 5, 5, 0.5]), type: 'highlighter' as const },
      ellipse,
      { ...ellipse, type: 'rect' as const },
      { ...base, type: 'arrow' as const, x1: 0, y1: 0, x2: 9, y2: 9, width: 1, opacity: 1 },
      { ...base, type: 'line' as const, x1: 0, y1: 0, x2: 9, y2: 9, width: 1, opacity: 1 },
      { ...base, type: 'highlight' as const, ...r },
      { ...base, type: 'underline' as const, ...r },
      { ...base, type: 'strike' as const, ...r },
    ]
    for (const a of all)
      expect(paintsOf(a).every((p) => p.path.length > 0 && (p.fill ?? p.stroke))).toBeTruthy()
  })
})

it('finds points inside a hand-drawn loop', () => {
  const loop: [number, number][] = [
    [0, 0],
    [10, 0],
    [10, 10],
    [0, 10],
  ]
  expect(pointInPolygon(5, 5, loop)).toBe(true)
  expect(pointInPolygon(15, 5, loop)).toBe(false)
})

describe('text wrapping', () => {
  const w = (s: string) => s.length
  it('wraps at spaces and keeps line breaks', () => {
    expect(wrapText('one two three\nfour', 8, w)).toEqual(['one two', 'three', 'four'])
  })
  it('breaks a word that is too long', () => {
    expect(wrapText('abcdefghij', 4, w)).toEqual(['abcd', 'efgh', 'ij'])
  })
  it('keeps empty lines', () => {
    expect(wrapText('a\n\nb', 4, w)).toEqual(['a', '', 'b'])
  })
})
