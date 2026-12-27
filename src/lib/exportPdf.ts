import {
  appendBezierCurve,
  beginText,
  closePath,
  concatTransformationMatrix,
  drawObject,
  endText,
  fill,
  lineTo,
  moveTo,
  PDFDocument,
  PDFName,
  popGraphicsState,
  pushGraphicsState,
  setFillingRgbColor,
  setFontAndSize,
  setGraphicsState,
  setLineCap,
  setLineJoin,
  setLineWidth,
  setStrokingRgbColor,
  setTextMatrix,
  showText,
  StandardFonts,
  stroke,
  type PDFFont,
  type PDFOperator,
  type PDFPage,
} from '@cantoo/pdf-lib'
import { rectsOverlap } from './geometry'
import {
  annotBounds,
  ASCENT,
  hexToRgb,
  isHighlight,
  LINE_HEIGHT,
  paintsOf,
  rectPath,
  textLines,
  TEXT_FONT,
  type PathCmd,
} from './ink'
import { PAPER_COLOR, paperLines, usedSpace, type SheetInfo, type Space } from './sheets'
import type { Annot, SheetId, TextAnnot } from './types'

export type PageChoice = { kind: 'all' } | { kind: 'marked' } | { kind: 'range'; pages: number[] }

export interface ExportInput {
  original: ArrayBuffer
  sheets: SheetInfo[]
  marks: (sheetId: SheetId) => Annot[]
  pages: PageChoice
  onProgress?: (done: number, total: number) => void
}

export type Matrix = [number, number, number, number, number, number]

interface Frame {
  /** Displayed page points (top left, y down) to PDF user space. */
  matrix: Matrix
  box: [x0: number, y0: number, x1: number, y1: number]
}

/**
 * Work out where a displayed point is in the PDF's own coordinates, allowing for page rotation
 * and crop boxes, and widen the page when there is writing space beside it.
 */
export function pageFrame(
  crop: [number, number, number, number],
  rotation: number,
  unit: number,
  space: Space,
): Frame {
  let [x0, y0, x1, y1] = crop
  const left = space.left / unit
  const right = space.right / unit
  const k = 1 / unit
  const r = ((rotation % 360) + 360) % 360
  let matrix: Matrix
  if (r === 90) {
    matrix = [0, k, k, 0, x0, y0]
    y0 -= left
    y1 += right
  } else if (r === 180) {
    matrix = [-k, 0, 0, k, x1, y0]
    x1 += left
    x0 -= right
  } else if (r === 270) {
    matrix = [0, -k, -k, 0, x1, y1]
    y1 += left
    y0 -= right
  } else {
    matrix = [k, 0, 0, -k, x0, y1]
    x0 -= left
    x1 += right
  }
  return { matrix, box: [x0, y0, x1, y1] }
}

function pathOps(path: PathCmd[]): PDFOperator[] {
  const ops: PDFOperator[] = []
  let cx = 0
  let cy = 0
  for (const c of path) {
    if (c[0] === 'M') {
      ops.push(moveTo(c[1], c[2]))
      ;[cx, cy] = [c[1], c[2]]
    } else if (c[0] === 'L') {
      ops.push(lineTo(c[1], c[2]))
      ;[cx, cy] = [c[1], c[2]]
    } else if (c[0] === 'Q') {
      const [, qx, qy, x, y] = c
      ops.push(
        appendBezierCurve(
          cx + (2 / 3) * (qx - cx),
          cy + (2 / 3) * (qy - cy),
          x + (2 / 3) * (qx - x),
          y + (2 / 3) * (qy - y),
          x,
          y,
        ),
      )
      ;[cx, cy] = [x, y]
    } else if (c[0] === 'C') {
      ops.push(appendBezierCurve(c[1], c[2], c[3], c[4], c[5], c[6]))
      ;[cx, cy] = [c[5], c[6]]
    } else ops.push(closePath())
  }
  return ops
}

const rgb = (hex: string): [number, number, number] => {
  const [r, g, b] = hexToRgb(hex)
  return [r / 255, g / 255, b / 255]
}

/** Draws marks on PDF pages, sharing one font and one set of transparency states. */
class MarkWriter {
  private font: PDFFont | null = null
  private known: Set<number> | null = null
  constructor(private doc: PDFDocument) {}

  private gstate(page: PDFPage, alpha: number, multiply: boolean): PDFOperator {
    const dict = this.doc.context.obj({
      Type: 'ExtGState',
      ca: alpha,
      CA: alpha,
      BM: multiply ? 'Multiply' : 'Normal',
    })
    return setGraphicsState(page.node.newExtGState('RLgs', dict))
  }

  async draw(page: PDFPage, matrix: Matrix, annots: Annot[]): Promise<void> {
    const ordered = [...annots.filter(isHighlight), ...annots.filter((a) => !isHighlight(a))]
    const ops: PDFOperator[] = [pushGraphicsState(), concatTransformationMatrix(...matrix)]
    for (const a of ordered) {
      if (a.type === 'text') {
        ops.push(...(await this.text(page, a)))
        continue
      }
      for (const p of paintsOf(a)) {
        if (!p.path.length) continue
        ops.push(pushGraphicsState())
        if (p.alpha < 1 || p.multiply) ops.push(this.gstate(page, p.alpha, p.multiply))
        if (p.fill) ops.push(setFillingRgbColor(...rgb(p.fill)), ...pathOps(p.path), fill())
        if (p.stroke) {
          const round = p.stroke.join === 'round' ? 1 : 0
          ops.push(
            setStrokingRgbColor(...rgb(p.stroke.color)),
            setLineWidth(p.stroke.width),
            setLineCap(round),
            setLineJoin(round),
            ...pathOps(p.path),
            stroke(),
          )
        }
        ops.push(popGraphicsState())
      }
    }
    ops.push(popGraphicsState())
    page.pushOperators(...ops)
  }

  private async text(page: PDFPage, a: TextAnnot): Promise<PDFOperator[]> {
    this.font ??= await this.doc.embedFont(StandardFonts.Helvetica)
    const lines = textLines(a)
    // The library writes "?" for characters the font lacks, so check them here.
    this.known ??= new Set(this.font.getCharacterSet())
    if (lines.every((l) => [...l].every((ch) => this.known!.has(ch.codePointAt(0)!)))) {
      const encoded = lines.map((l) => this.font!.encodeText(l))
      const name = page.node.newFontDictionary('RLfont', this.font.ref)
      return [
        beginText(),
        setFillingRgbColor(...rgb(a.color)),
        setFontAndSize(name, a.size),
        ...encoded.flatMap((hex, i) => [
          setTextMatrix(1, 0, 0, -1, a.x, a.y + (i * LINE_HEIGHT + ASCENT) * a.size),
          showText(hex),
        ]),
        endText(),
      ]
    }
    return this.textAsPicture(page, a, lines)
  }

  /** Bangla, Cyrillic and other scripts outside the built-in PDF font are placed as a sharp picture. */
  private async textAsPicture(page: PDFPage, a: TextAnnot, lines: string[]): Promise<PDFOperator[]> {
    const scale = 5
    const h = lines.length * a.size * LINE_HEIGHT + a.size * 0.3
    const canvas = document.createElement('canvas')
    canvas.width = Math.ceil(a.w * scale)
    canvas.height = Math.ceil(h * scale)
    const ctx = canvas.getContext('2d')!
    ctx.scale(scale, scale)
    ctx.fillStyle = a.color
    ctx.font = `${a.size}px ${TEXT_FONT}`
    lines.forEach((l, i) => ctx.fillText(l, 0, (i * LINE_HEIGHT + ASCENT) * a.size))
    const blob = await new Promise<Blob>((res, rej) =>
      canvas.toBlob((b) => (b ? res(b) : rej(new Error('Text could not be drawn.'))), 'image/png'),
    )
    canvas.width = canvas.height = 0
    const image = await this.doc.embedPng(await blob.arrayBuffer())
    const name = page.node.newXObject('RLimg', image.ref)
    return [
      pushGraphicsState(),
      concatTransformationMatrix(a.w, 0, 0, -h, a.x, a.y + h),
      drawObject(name),
      popGraphicsState(),
    ]
  }
}

/** Pages with notes beside them are exported with that writing space; other pages keep their size. */
export function exportSpace(sheet: SheetInfo, annots: Annot[]): Space {
  const used = usedSpace(sheet, annots)
  return {
    left: used.left && Math.max(used.left, sheet.ml),
    right: used.right && Math.max(used.right, sheet.mr),
  }
}

export const isMarked = (sheet: SheetInfo, annots: Annot[]) =>
  sheet.kind === 'note'
    ? annots.length > 0
    : annots.some((a) => rectsOverlap(annotBounds(a), [-1e4, -1e4, 2e4, 2e4]))

export function chosenSheets(input: Pick<ExportInput, 'sheets' | 'marks' | 'pages'>): SheetInfo[] {
  const { sheets, marks, pages } = input
  if (pages.kind === 'all') return sheets
  if (pages.kind === 'marked') return sheets.filter((s) => isMarked(s, marks(s.id)))
  const wanted = new Set(pages.pages)
  let current = -1
  return sheets.filter((s) => {
    if (s.pageIndex !== null) current = s.pageIndex
    return wanted.has(current)
  })
}

export function parsePageRange(text: string, count: number): number[] | null {
  const out = new Set<number>()
  for (const part of text.split(',')) {
    const t = part.trim()
    if (!t) continue
    const m = /^(\d+)(?:\s*[-–]\s*(\d+))?$/.exec(t)
    if (!m) return null
    const a = Number(m[1])
    const b = Number(m[2] ?? m[1])
    if (a < 1 || b < a || a > count) return null
    for (let i = a; i <= Math.min(b, count); i++) out.add(i - 1)
  }
  return out.size ? [...out].sort((x, y) => x - y) : null
}

export class ExportStructureError extends Error {}

const breathe = () => new Promise((r) => setTimeout(r, 0))

/**
 * Write a new PDF with the marks drawn on it. The original page content is left as it is, so its
 * text can still be searched and copied, and lines stay sharp at any zoom.
 */
export async function exportAnnotatedPdf(input: ExportInput): Promise<Uint8Array> {
  const { sheets, marks, onProgress } = input
  let doc: PDFDocument
  try {
    doc = await PDFDocument.load(new Uint8Array(input.original), { updateMetadata: false, password: '' })
  } catch (e) {
    throw new ExportStructureError(e instanceof Error ? e.message : String(e))
  }
  const keep = new Set(chosenSheets(input))
  const writer = new MarkWriter(doc)
  const pages = doc.getPages()
  const wantedIndexes: number[] = []
  let inserted = 0
  let done = 0
  for (const [i, sheet] of sheets.entries()) {
    if (!keep.has(sheet)) {
      continue
    }
    const annots = marks(sheet.id)
    if (sheet.kind === 'note') {
      const page = doc.insertPage(i - countSkippedNotes(sheets, keep, i), [sheet.w, sheet.h])
      inserted++
      drawNotePaper(doc, page, sheet)
      await writer.draw(page, [1, 0, 0, -1, 0, sheet.h], annots)
      wantedIndexes.push(doc.getPages().indexOf(page))
    } else {
      const page = pages[sheet.pageIndex!]
      if (!page) throw new ExportStructureError('Page count does not match')
      const space = exportSpace(sheet, annots)
      if (annots.length) {
        const c = page.getCropBox()
        const m = page.getMediaBox()
        const crop: [number, number, number, number] = [
          Math.max(c.x, m.x),
          Math.max(c.y, m.y),
          Math.min(c.x + c.width, m.x + m.width),
          Math.min(c.y + c.height, m.y + m.height),
        ]
        const unitObj = page.node.get(PDFName.of('UserUnit'))
        const unit = unitObj ? Number(unitObj.toString()) || 1 : 1
        const { matrix, box } = pageFrame(crop, page.getRotation().angle, unit, space)
        if (space.left || space.right) {
          const mx0 = Math.min(m.x, box[0])
          const my0 = Math.min(m.y, box[1])
          page.setMediaBox(
            mx0,
            my0,
            Math.max(m.x + m.width, box[2]) - mx0,
            Math.max(m.y + m.height, box[3]) - my0,
          )
          page.setCropBox(box[0], box[1], box[2] - box[0], box[3] - box[1])
          // Printers' marks may lie outside the visible page; cover them before writing there.
          page.pushOperators(
            pushGraphicsState(),
            concatTransformationMatrix(...matrix),
            setFillingRgbColor(1, 1, 1),
            ...pathOps(rectPath([-space.left, 0, space.left, sheet.h])),
            ...pathOps(rectPath([sheet.w, 0, space.right, sheet.h])),
            fill(),
            popGraphicsState(),
          )
        }
        await writer.draw(page, matrix, annots)
      }
      wantedIndexes.push(sheet.pageIndex! + inserted)
    }
    done++
    if (done % 4 === 0) {
      onProgress?.(done, keep.size)
      await breathe()
    }
  }
  let out = doc
  if (input.pages.kind !== 'all') {
    out = await PDFDocument.create()
    for (const p of await out.copyPages(doc, wantedIndexes)) out.addPage(p)
    const title = doc.getTitle()
    if (title) out.setTitle(title)
  }
  onProgress?.(keep.size, keep.size)
  return out.save()
}

/** Note pages that are not exported do not take up a place in the new file. */
function countSkippedNotes(sheets: SheetInfo[], keep: Set<SheetInfo>, before: number): number {
  let n = 0
  for (let i = 0; i < before; i++) if (sheets[i]!.kind === 'note' && !keep.has(sheets[i]!)) n++
  return n
}

function drawNotePaper(doc: PDFDocument, page: PDFPage, sheet: SheetInfo) {
  const dots = sheet.paper === 'dots'
  const lines = paperLines(sheet.paper, sheet.w, sheet.h)
  if (!lines.length) return
  page.pushOperators(
    pushGraphicsState(),
    concatTransformationMatrix(1, 0, 0, -1, 0, sheet.h),
    setStrokingRgbColor(...rgb(PAPER_COLOR)),
    setLineWidth(dots ? 1.6 : 0.6),
    setLineCap(1),
    ...lines.flatMap((l) => [moveTo(l.x1, l.y1), lineTo(l.x2, l.y2)]),
    stroke(),
    popGraphicsState(),
  )
  void doc
}

/**
 * A fallback for PDFs whose structure cannot be edited: every page becomes a picture. Text in the
 * result cannot be selected, so the reader is asked before this is used.
 */
export async function exportAsPictures(
  sheets: SheetInfo[],
  draw: (sheet: SheetInfo) => Promise<{ jpeg: ArrayBuffer; w: number; h: number }>,
  onProgress?: (done: number, total: number) => void,
): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  for (const [i, s] of sheets.entries()) {
    const { jpeg, w, h } = await draw(s)
    const page = doc.addPage([w, h])
    page.drawImage(await doc.embedJpg(jpeg), { x: 0, y: 0, width: w, height: h })
    onProgress?.(i + 1, sheets.length)
    await breathe()
  }
  return doc.save()
}
