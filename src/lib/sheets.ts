import { annotBounds } from './ink'
import type { Annot, DocRec, NotePaper, NoteSheetRec, Rect, SheetId, SpaceSide } from './types'
import { pdfSheetId } from './types'

/** One page in a scrolling view: a PDF page, an inserted note page, or a snippet's surface. */
export interface SheetInfo {
  id: SheetId
  kind: 'pdf' | 'note' | 'snippet'
  pageIndex: number | null
  /** Size of the paper itself. */
  w: number
  h: number
  /** Extra writing space to the left, to the right and below. The paper itself still starts at 0, 0. */
  ml: number
  mr: number
  mb: number
  paper: NotePaper
  label: string
}

export const sheetW = (s: SheetInfo) => s.ml + s.w + s.mr
export const sheetH = (s: SheetInfo) => s.h + s.mb
/** Everything that can be written on, in page coordinates. The left space has negative x. */
export const sheetBounds = (s: SheetInfo): Rect => [-s.ml, 0, sheetW(s), sheetH(s)]

export interface Space {
  left: number
  right: number
}

/** Room that the marks on a page take up beside the paper. */
export function usedSpace(sheet: Pick<SheetInfo, 'w'>, annots: Annot[]): Space {
  let left = 0
  let right = 0
  for (const a of annots) {
    const [x, , w] = annotBounds(a)
    if (x < -2) left = Math.max(left, 8 - x)
    if (x + w > sheet.w + 2) right = Math.max(right, x + w + 8 - sheet.w)
  }
  return { left: Math.ceil(left), right: Math.ceil(right) }
}

/**
 * The pages of a paper in reading order. Notes written beside a page are never hidden: such a page
 * keeps the space they need, even when writing space is turned off or made narrower.
 */
export function buildSheets(
  doc: Pick<DocRec, 'pageSizes'>,
  notes: NoteSheetRec[],
  space: { side: SpaceSide; width: number } = { side: 'none', width: 0 },
  marks: (id: SheetId) => Annot[] = () => [],
): SheetInfo[] {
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
        ml: 0,
        mr: 0,
        mb: 0,
        paper: n.paper,
        label: page < 0 ? 'Notes' : `Notes after ${page + 1}`,
      })
  }
  pushNotes(-1)
  const wide = (on: boolean, w: number) => (on ? Math.round(w * space.width) : 0)
  doc.pageSizes.forEach(([w, h], i) => {
    const id = pdfSheetId(i)
    const used = usedSpace({ w }, marks(id))
    out.push({
      id,
      kind: 'pdf',
      pageIndex: i,
      w,
      h,
      ml: Math.max(used.left, wide(space.side === 'both' || space.side === 'left', w)),
      mr: Math.max(used.right, wide(space.side === 'both' || space.side === 'right', w)),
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
