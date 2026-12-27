import type { DocRec, NotePaper, NoteSheetRec, SheetId } from './types'
import { pdfSheetId } from './types'

/** One page in a scrolling view: a PDF page, an inserted note page, or a snippet's surface. */
export interface SheetInfo {
  id: SheetId
  kind: 'pdf' | 'note' | 'snippet'
  pageIndex: number | null
  /** Size of the paper itself. */
  w: number
  h: number
  /** Extra writing space beside and below the paper. */
  mr: number
  mb: number
  paper: NotePaper
  label: string
}

export const sheetW = (s: SheetInfo) => s.w + s.mr
export const sheetH = (s: SheetInfo) => s.h + s.mb

export function buildSheets(doc: DocRec, notes: NoteSheetRec[]): SheetInfo[] {
  const after = new Map<number, NoteSheetRec[]>()
  for (const n of notes) if (!n.deleted) after.set(n.afterPage, [...(after.get(n.afterPage) ?? []), n])
  for (const list of after.values()) list.sort((a, b) => a.order - b.order || a.createdAt - b.createdAt)
  const out: SheetInfo[] = []
  const pushNotes = (page: number) => {
    for (const n of after.get(page) ?? [])
      out.push({
        id: n.id,
        kind: 'note',
        pageIndex: null,
        w: n.w,
        h: n.h,
        mr: 0,
        mb: 0,
        paper: n.paper,
        label: page < 0 ? 'Notes' : `Notes after ${page + 1}`,
      })
  }
  pushNotes(-1)
  doc.pageSizes.forEach(([w, h], i) => {
    out.push({
      id: pdfSheetId(i),
      kind: 'pdf',
      pageIndex: i,
      w,
      h,
      mr: Math.round(w * doc.margin),
      mb: 0,
      paper: 'blank',
      label: String(i + 1),
    })
    pushNotes(i)
  })
  return out
}

export interface PaperLine {
  x1: number
  y1: number
  x2: number
  y2: number
}

export const PAPER_COLOR = '#b9cfc6'
export const PAPER_STEP = 22

/** Ruling for note pages. Dots are drawn as very short lines with round ends. */
export function paperLines(paper: NotePaper, w: number, h: number): PaperLine[] {
  const out: PaperLine[] = []
  const top = PAPER_STEP * 2
  if (paper === 'ruled')
    for (let y = top; y < h - 10; y += PAPER_STEP) out.push({ x1: 0, y1: y, x2: w, y2: y })
  if (paper === 'grid') {
    for (let y = PAPER_STEP; y < h; y += PAPER_STEP) out.push({ x1: 0, y1: y, x2: w, y2: y })
    for (let x = PAPER_STEP; x < w; x += PAPER_STEP) out.push({ x1: x, y1: 0, x2: x, y2: h })
  }
  if (paper === 'dots')
    for (let y = PAPER_STEP; y < h; y += PAPER_STEP)
      for (let x = PAPER_STEP; x < w; x += PAPER_STEP) out.push({ x1: x, y1: y, x2: x + 0.01, y2: y })
  return out
}

export function drawPaper(ctx: CanvasRenderingContext2D, paper: NotePaper, w: number, h: number): void {
  ctx.strokeStyle = PAPER_COLOR
  ctx.lineCap = 'round'
  ctx.lineWidth = paper === 'dots' ? 1.6 : 0.6
  ctx.beginPath()
  for (const l of paperLines(paper, w, h)) {
    ctx.moveTo(l.x1, l.y1)
    ctx.lineTo(l.x2, l.y2)
  }
  ctx.stroke()
}
