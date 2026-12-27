import type { AnnotStore } from './annotStore'
import { polygonBounds, rectsOverlap, scaleAnnot } from './geometry'
import { annotBounds, drawAnnots, LINE_HEIGHT, wrapText } from './ink'
import { pageWords, releaseCanvas, renderPage, type PDFDocumentProxy } from './pdf'
import { sourceLine } from './prompts'
import { drawPaper, sheetH, sheetW, type SheetInfo } from './sheets'
import { joinWords, wordsInRect } from './text'
import {
  SNIPPET_SHEET,
  uid,
  type Annot,
  type DocRec,
  type NoteSide,
  type Rect,
  type SnippetRec,
} from './types'

/** The drawing surface of a snippet is this big, so that handwriting has the same size on every crop. */
const SURFACE_W = 640
const SURFACE_H = 460
const MAX_ENLARGE = 3
const MAX_EDGE = 3200
const MAX_PIXELS = 14_000_000

export const cropScale = (w: number, h: number) => Math.min(SURFACE_W / w, SURFACE_H / h, MAX_ENLARGE)

/** Device pixels per PDF point: sharp for a small equation, bounded for a whole page. */
export function cropResolution(w: number, h: number): number {
  return Math.min(6, MAX_EDGE / Math.max(w, h), Math.sqrt(MAX_PIXELS / (w * h)))
}

/** Wide crops get their note space below, tall ones beside. */
export function defaultNoteSpace(w: number, h: number): { side: NoteSide; size: number } {
  return w >= h * 1.15 ? { side: 'below', size: 260 } : { side: 'right', size: 340 }
}

/**
 * Encode a canvas. Chromium encodes in idle time and can put it off for ten seconds on a busy page,
 * so after a moment the picture is encoded directly instead.
 */
export function canvasBlob(c: HTMLCanvasElement, type = 'image/png', quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const direct = setTimeout(() => {
      try {
        const [, data = ''] = c.toDataURL(type, quality).split(',')
        if (!data) throw new Error('empty picture')
        resolve(new Blob([Uint8Array.from(atob(data), (ch) => ch.charCodeAt(0))], { type }))
      } catch (e) {
        reject(e instanceof Error ? e : new Error(String(e)))
      }
    }, 600)
    c.toBlob(
      (b) => {
        clearTimeout(direct)
        if (b) resolve(b)
        else reject(new Error('The picture could not be created.'))
      },
      type,
      quality,
    )
  })
}

export interface CropRequest {
  sheet: SheetInfo
  rect: Rect
  lasso: [number, number][] | null
}

/** Draw part of a sheet from the PDF itself, not from the screen. */
export async function renderRegion(
  pdf: PDFDocumentProxy | null,
  sheet: SheetInfo,
  rect: Rect,
  scale: number,
): Promise<HTMLCanvasElement> {
  const out = document.createElement('canvas')
  out.width = Math.max(1, Math.round(rect[2] * scale))
  out.height = Math.max(1, Math.round(rect[3] * scale))
  const ctx = out.getContext('2d')!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, out.width, out.height)
  if (sheet.kind === 'pdf' && pdf && sheet.pageIndex !== null) {
    const x1 = Math.max(rect[0], 0)
    const y1 = Math.max(rect[1], 0)
    const x2 = Math.min(rect[0] + rect[2], sheet.w)
    const y2 = Math.min(rect[1] + rect[3], sheet.h)
    if (x2 > x1 && y2 > y1) {
      const part = await renderPage(pdf, sheet.pageIndex, scale, [x1, y1, x2 - x1, y2 - y1], () => -1).promise
      if (part) ctx.drawImage(part, Math.round((x1 - rect[0]) * scale), Math.round((y1 - rect[1]) * scale))
      releaseCanvas(part)
    }
  } else {
    ctx.setTransform(scale, 0, 0, scale, -rect[0] * scale, -rect[1] * scale)
    drawPaper(ctx, sheet.paper, sheetW(sheet), sheetH(sheet))
    ctx.setTransform(1, 0, 0, 1, 0, 0)
  }
  return out
}

function maskOutside(canvas: HTMLCanvasElement, poly: [number, number][], rect: Rect, scale: number) {
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#fff'
  ctx.beginPath()
  ctx.rect(0, 0, canvas.width, canvas.height)
  poly.forEach(([x, y], i) => {
    const px = (x - rect[0]) * scale
    const py = (y - rect[1]) * scale
    if (i) ctx.lineTo(px, py)
    else ctx.moveTo(px, py)
  })
  ctx.closePath()
  ctx.fill('evenodd')
}

/** Turn a selection on a page into a snippet. Marks already on that part of the page come along and stay editable. */
export async function createCrop(
  req: CropRequest,
  doc: DocRec,
  pdf: PDFDocumentProxy | null,
  pageMarks: AnnotStore,
): Promise<{ snippet: SnippetRec; annots: Annot[] }> {
  const { sheet, lasso } = req
  const rect = lasso ? polygonBounds(lasso) : req.rect
  const [x, y, w, h] = rect
  const res = cropResolution(w, h)
  const canvas = await renderRegion(pdf, sheet, rect, res)
  if (lasso) maskOutside(canvas, lasso, rect, res)
  const image = await (await canvasBlob(canvas)).arrayBuffer()
  releaseCanvas(canvas)

  const k = cropScale(w, h)
  const id = uid()
  const now = Date.now()
  const annots = pageMarks
    .sheet(sheet.id)
    .filter((a) => rectsOverlap(annotBounds(a), rect))
    .map((a, i) => ({
      ...scaleAnnot(a, -x, -y, k),
      id: uid(),
      ownerId: id,
      sheetId: SNIPPET_SHEET,
      createdAt: now + i,
      updatedAt: now,
    }))

  let text = ''
  if (pdf && sheet.pageIndex !== null) {
    try {
      text = joinWords(wordsInRect(await pageWords(pdf, sheet.pageIndex), rect))
    } catch {
      text = ''
    }
  }
  const note = defaultNoteSpace(w, h)
  return {
    annots,
    snippet: {
      id,
      docId: doc.id,
      docTitle: doc.title,
      sheetId: sheet.id,
      page: sheet.pageIndex === null ? null : sheet.pageIndex + 1,
      kind: 'image',
      title: '',
      tags: [],
      rects: [rect],
      text,
      image,
      w: Math.round(w * k),
      h: Math.round(h * k),
      noteSide: note.side,
      noteSize: note.size,
      question: '',
      presetId: '',
      note: '',
      answer: '',
      revisit: false,
      asks: [],
      createdAt: now,
      updatedAt: now,
    },
  }
}

export function snippetSheet(s: SnippetRec): SheetInfo {
  return {
    id: SNIPPET_SHEET,
    kind: 'snippet',
    pageIndex: null,
    w: s.w,
    h: s.h,
    ml: 0,
    mr: s.noteSide === 'right' ? s.noteSize : 0,
    mb: s.noteSide === 'below' ? s.noteSize : 0,
    paper: 'blank',
    label: '',
  }
}

/** Did the reader write in the space beside the crop, or on it? */
export const hasHandwriting = (annots: Annot[]) => annots.some((a) => a.type === 'pen')

/** The part of the surface worth sending: the crop plus whatever was written around it. */
export function usedArea(s: SnippetRec, annots: Annot[]): { w: number; h: number } {
  const sheet = snippetSheet(s)
  let right = s.w
  let bottom = s.h
  for (const a of annots) {
    const [x, y, w, h] = annotBounds(a)
    right = Math.max(right, x + w + 14)
    bottom = Math.max(bottom, y + h + 14)
  }
  return { w: Math.min(right, sheetW(sheet)), h: Math.min(bottom, sheetH(sheet)) }
}

export interface ComposeOptions {
  question: string
  showSource: boolean
  /** Longest side of the picture in pixels. */
  maxEdge?: number
}

/** The exact picture that goes to the AI app: crop, handwriting, typed question and source line. */
export async function composeSnippet(
  s: SnippetRec,
  annots: Annot[],
  opts: ComposeOptions,
): Promise<HTMLCanvasElement> {
  const area = usedArea(s, annots)
  const pad = 14
  const width = Math.max(area.w, 420)
  const font = '"Atkinson Hyperlegible Next Variable", Helvetica, Arial, sans-serif'
  const probe = document.createElement('canvas').getContext('2d')!
  const qSize = 17
  probe.font = `600 ${qSize}px ${font}`
  const qLines = opts.question.trim()
    ? wrapText(opts.question.trim(), width, (t) => probe.measureText(t).width)
    : []
  const srcSize = 12
  probe.font = `${srcSize}px ${font}`
  const srcLines = opts.showSource
    ? wrapText(sourceLine(s), width, (t) => probe.measureText(t).width).slice(0, 2)
    : []
  const headH = qLines.length ? qLines.length * qSize * LINE_HEIGHT + 12 : 0
  const footH = srcLines.length ? srcLines.length * srcSize * LINE_HEIGHT + 10 : 0
  const W = width + pad * 2
  const H = area.h + headH + footH + pad * 2

  const scale = Math.min((opts.maxEdge ?? 2000) / Math.max(W, H), 3)
  const out = document.createElement('canvas')
  out.width = Math.round(W * scale)
  out.height = Math.round(H * scale)
  const ctx = out.getContext('2d')!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, out.width, out.height)
  ctx.imageSmoothingQuality = 'high'
  ctx.setTransform(scale, 0, 0, scale, pad * scale, pad * scale)
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = '#14211c'
  ctx.font = `600 ${qSize}px ${font}`
  qLines.forEach((l, i) => ctx.fillText(l, 0, (i * LINE_HEIGHT + 0.95) * qSize))
  ctx.fillStyle = '#5b6b64'
  ctx.font = `${srcSize}px ${font}`
  srcLines.forEach((l, i) => ctx.fillText(l, 0, headH + area.h + 10 + (i * LINE_HEIGHT + 0.95) * srcSize))
  ctx.translate(0, headH)
  if (s.image) {
    const bmp = await loadImage(new Blob([s.image], { type: 'image/png' }))
    ctx.drawImage(bmp, 0, 0, s.w, s.h)
  }
  ctx.save()
  ctx.beginPath()
  ctx.rect(0, 0, area.w, area.h)
  ctx.clip()
  drawAnnots(ctx, annots)
  ctx.restore()
  return out
}

export function loadImage(blob: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(blob)
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve(img)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('The picture could not be opened.'))
    }
    img.src = url
  })
}
