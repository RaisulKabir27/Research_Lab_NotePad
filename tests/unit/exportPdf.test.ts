import { PDFDocument } from '@cantoo/pdf-lib'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { describe, expect, it } from 'vitest'
import { chosenSheets, exportAnnotatedPdf, pageFrame, parsePageRange } from '../../src/lib/exportPdf'
import { buildSheets, type SheetInfo } from '../../src/lib/sheets'
import type { Annot, DocRec, NoteSheetRec } from '../../src/lib/types'
import { sample } from './setup'

const fonts = { standardFontDataUrl: 'node_modules/pdfjs-dist/standard_fonts/', verbosity: 0 }
const open = (data: ArrayBuffer | Uint8Array) =>
  getDocument({ data: data.slice(0) as Uint8Array, ...fonts }).promise

const at = { ownerId: 'd', color: '#d92d2d', createdAt: 1, updatedAt: 1 }
const box = (sheetId: string, x: number, y: number): Annot => ({
  ...at,
  id: `${sheetId}-${x}`,
  sheetId,
  type: 'rect',
  x,
  y,
  w: 40,
  h: 30,
  width: 2,
  opacity: 1,
})
const doc = (pageSizes: [number, number][]) => ({ pageSizes }) as unknown as DocRec
const note = (id: string, afterPage: number): NoteSheetRec => ({
  id,
  docId: 'd',
  afterPage,
  order: 0,
  paper: 'ruled',
  w: 612,
  h: 792,
  createdAt: 1,
  updatedAt: 1,
})
const sizesOf = async (data: ArrayBuffer) => {
  const pdf = await open(data)
  const out: [number, number][] = []
  for (let i = 1; i <= pdf.numPages; i++) {
    const v = (await pdf.getPage(i)).getViewport({ scale: 1 })
    out.push([v.width, v.height])
  }
  return out
}
const textOf = async (data: Uint8Array, page: number) => {
  const c = await (await (await open(data)).getPage(page)).getTextContent()
  return c.items.map((i) => ('str' in i ? i.str : '')).join(' ')
}

describe('page coordinates', () => {
  it('agrees with PDF.js for every rotation, crop box and user unit', async () => {
    const data = sample('odd-pages.pdf')
    const viewer = await open(data)
    const lib = await PDFDocument.load(data.slice(0))
    for (let i = 0; i < viewer.numPages; i++) {
      const v = (await viewer.getPage(i + 1)).getViewport({ scale: 1 })
      const p = lib.getPage(i)
      const c = p.getCropBox()
      const unit = i === 6 ? 2 : 1
      const { matrix: m } = pageFrame(
        [c.x, c.y, c.x + c.width, c.y + c.height],
        p.getRotation().angle,
        unit,
        { left: 0, right: 0 },
      )
      for (const [x, y] of [
        [0, 0],
        [37, 91],
        [v.width, v.height],
      ] as const) {
        const [ux, uy] = v.convertToPdfPoint(x, y) as [number, number]
        expect(m[0] * x + m[2] * y + m[4]).toBeCloseTo(ux, 3)
        expect(m[1] * x + m[3] * y + m[5]).toBeCloseTo(uy, 3)
      }
    }
  })

  it('adds writing space to the sides as the reader sees them, whatever the rotation', async () => {
    const data = sample('odd-pages.pdf')
    const sizes = await sizesOf(data)
    const sheets = buildSheets(doc(sizes), [], { side: 'both', width: 0.5 })
    const w = (id: string) => sheets.find((s) => s.id === id)!.w
    const widthsWith = async (marks: (id: string) => Annot[]) => {
      const out = await exportAnnotatedPdf({ original: data, sheets, marks, pages: { kind: 'all' } })
      return sizesOf(out.slice().buffer)
    }
    const both = await widthsWith((id) => [box(id, -100, 50), box(id, w(id) + 20, 50)])
    const left = await widthsWith((id) => [box(id, -100, 50)])
    const none = await widthsWith((id) => [box(id, 50, 50)])
    sizes.forEach(([pw, ph], i) => {
      const side = Math.round(pw * 0.5)
      expect(both[i]![0]).toBeCloseTo(pw + 2 * side, 0)
      expect(left[i]![0]).toBeCloseTo(pw + side, 0)
      expect(none[i]![0]).toBeCloseTo(pw, 0)
      expect(both[i]![1]).toBeCloseTo(ph, 0)
    })
  })
})

describe('writing space', () => {
  const size: [number, number][] = [
    [600, 800],
    [900, 600],
  ]
  const sides = (s: SheetInfo[]) => s.map((x) => [x.ml, x.mr])
  it('is a share of each page on the chosen sides', () => {
    expect(sides(buildSheets(doc(size), [], { side: 'both', width: 0.5 }))).toEqual([
      [300, 300],
      [450, 450],
    ])
    expect(sides(buildSheets(doc(size), [], { side: 'left', width: 0.5 }))).toEqual([
      [300, 0],
      [450, 0],
    ])
    expect(sides(buildSheets(doc(size), [], { side: 'none', width: 0.5 }))).toEqual([
      [0, 0],
      [0, 0],
    ])
  })
  it('never hides notes, even when it is turned off or made narrower', () => {
    const marks = (id: string) => (id === 'p0' ? [box(id, -200, 10), box(id, 700, 10)] : [])
    const off = buildSheets(doc(size), [], { side: 'none', width: 0.5 }, marks)
    expect(sides(off)).toEqual([
      [209, 149],
      [0, 0],
    ])
    const narrow = buildSheets(doc(size), [], { side: 'both', width: 0.1 }, marks)
    expect(sides(narrow)).toEqual([
      [209, 149],
      [90, 90],
    ])
  })
})

describe('exported file', () => {
  const paper = async (notes: NoteSheetRec[] = []) => {
    const original = sample('sample-paper.pdf')
    return { original, sheets: buildSheets(doc(await sizesOf(original)), notes) }
  }

  it('keeps the text searchable and the original bytes unchanged', async () => {
    const { original, sheets } = await paper()
    const before = new Uint8Array(original.slice(0))
    const out = await exportAnnotatedPdf({
      original,
      sheets,
      marks: (id) => [box(id, 50, 60)],
      pages: { kind: 'all' },
    })
    expect(new Uint8Array(original)).toEqual(before)
    expect(await textOf(out, 1)).toContain('Delayed Invalidation')
    expect((await open(out)).numPages).toBe(4)
  })
  it('keeps typed notes as real text', async () => {
    const { original, sheets } = await paper()
    const text: Annot = {
      ...at,
      id: 't',
      sheetId: 'p1',
      type: 'text',
      x: 80,
      y: 80,
      w: 200,
      text: 'Check this step',
      size: 12,
    }
    const out = await exportAnnotatedPdf({
      original,
      sheets,
      marks: (id) => (id === 'p1' ? [text] : []),
      pages: { kind: 'all' },
    })
    expect(await textOf(out, 2)).toContain('Check this step')
  })
  it('puts note pages where the reader put them', async () => {
    const { original, sheets } = await paper([note('n0', -1), note('n2', 1)])
    expect(sheets.map((s) => s.id)).toEqual(['n0', 'p0', 'p1', 'n2', 'p2', 'p3'])
    const out = await exportAnnotatedPdf({ original, sheets, marks: () => [], pages: { kind: 'all' } })
    expect((await open(out)).numPages).toBe(6)
    expect(await textOf(out, 1)).toBe('')
    expect(await textOf(out, 2)).toContain('Delayed')
    expect(await textOf(out, 4)).toBe('')
    expect(await textOf(out, 5)).toContain('Results')
  })
  it('exports only the marked pages, in order', async () => {
    const { original, sheets } = await paper([note('n0', 0), note('n2', 1)])
    const marks = (id: string) => (id === 'n2' || id === 'p2' ? [box(id, 50, 50)] : [])
    const out = await exportAnnotatedPdf({ original, sheets, marks, pages: { kind: 'marked' } })
    expect((await open(out)).numPages).toBe(2)
    expect(await textOf(out, 2)).toContain('Results')
  })
  it('exports a page range together with the note pages inside it', async () => {
    const { sheets } = await paper([note('n1', 0)])
    const chosen = chosenSheets({ sheets, marks: () => [], pages: { kind: 'range', pages: [0, 2] } })
    expect(chosen.map((s: SheetInfo) => s.id)).toEqual(['p0', 'n1', 'p2'])
  })
  it('opens a PDF that only restricts printing', async () => {
    const original = sample('restricted.pdf')
    const sheets = buildSheets(doc(await sizesOf(original)), [])
    const out = await exportAnnotatedPdf({
      original,
      sheets,
      marks: (id) => [box(id, 50, 60)],
      pages: { kind: 'all' },
    })
    expect(await textOf(out, 1)).toContain('Delayed Invalidation')
  })
})

it('reads page ranges', () => {
  expect(parsePageRange('1-3, 8', 10)).toEqual([0, 1, 2, 7])
  expect(parsePageRange('9-20', 10)).toEqual([8, 9])
  for (const bad of ['', 'x', '0', '5-2', '11']) expect(parsePageRange(bad, 10)).toBeNull()
})
