export type Id = string

/** Sheets are the pages a reader scrolls through: PDF pages (`p0`, `p1`, ...) and inserted note pages. */
export type SheetId = string

export const pdfSheetId = (pageIndex: number): SheetId => `p${pageIndex}`
export const pageIndexOf = (sheetId: SheetId): number | null => {
  const m = /^p(\d+)$/.exec(sheetId)
  return m ? Number(m[1]) : null
}
/** The single drawing surface of a snippet. */
export const SNIPPET_SHEET: SheetId = 'snippet'

export type ReadingStatus = 'to-read' | 'reading' | 'reviewed'
/** paper: the page fills the window. sheet: the page and its writing space do. auto: whichever suits the window. */
export type ZoomMode = 'auto' | 'paper' | 'sheet' | 'page' | 'custom'
/** Where a paper has blank writing space beside its pages. */
export type SpaceSide = 'both' | 'left' | 'right' | 'none'

export interface ReadingPosition {
  sheetId: SheetId
  /** How far down the sheet the top of the window is, 0..1. */
  offset: number
  zoomMode: ZoomMode
  zoom: number
  at: number
}

export interface DocRec {
  id: Id
  title: string
  fileName: string
  size: number
  sha256: string
  pageCount: number
  /** Displayed page sizes in PDF points, after page rotation. */
  pageSizes: [number, number][]
  addedAt: number
  openedAt: number | null
  updatedAt: number
  folderId: Id | null
  tags: string[]
  status: ReadingStatus | null
  important: boolean
  takeaway: string
  /** Not set until the paper is first opened in version 1.1 or later. */
  space?: SpaceSide
  position: ReadingPosition | null
  /** In "Recently deleted" since this time. */
  trashedAt: number | null
  /** Deleted for good. The record stays so that an older backup can be recognised. */
  deleted?: 1
}

export interface FileRec {
  id: Id
  data: ArrayBuffer
}

export interface FolderRec {
  id: Id
  name: string
  updatedAt: number
  deleted?: 1
}

export type NotePaper = 'blank' | 'ruled' | 'grid' | 'dots'

/** A blank page the reader inserted for handwriting. */
export interface NoteSheetRec {
  id: Id
  docId: Id
  /** Comes after this PDF page (zero-based). -1 is before the first page. */
  afterPage: number
  /** Order among note pages that follow the same PDF page. */
  order: number
  paper: NotePaper
  w: number
  h: number
  createdAt: number
  updatedAt: number
  deleted?: 1
}

export interface BookmarkRec {
  id: Id
  docId: Id
  sheetId: SheetId
  label: string
  updatedAt: number
  deleted?: 1
}

export type Rect = [x: number, y: number, w: number, h: number]

interface AnnotBase {
  id: Id
  /** The paper or snippet that this mark belongs to. */
  ownerId: Id
  sheetId: SheetId
  color: string
  createdAt: number
  updatedAt: number
  deleted?: 1
}
/** All coordinates are in PDF points from the top left of the sheet, never screen pixels. */
export interface StrokeAnnot extends AnnotBase {
  type: 'pen' | 'highlighter'
  /** Flat list of x, y, pressure. */
  pts: number[]
  width: number
  opacity: number
}
export interface LineAnnot extends AnnotBase {
  type: 'line' | 'arrow'
  x1: number
  y1: number
  x2: number
  y2: number
  width: number
  opacity: number
}
export interface BoxAnnot extends AnnotBase {
  type: 'rect' | 'ellipse'
  x: number
  y: number
  w: number
  h: number
  width: number
  opacity: number
}
export interface TextAnnot extends AnnotBase {
  type: 'text'
  x: number
  y: number
  w: number
  text: string
  size: number
}
export interface TextMarkAnnot extends AnnotBase {
  type: 'highlight' | 'underline' | 'strike'
  rects: Rect[]
  text: string
  opacity: number
}
export type Annot = StrokeAnnot | LineAnnot | BoxAnnot | TextAnnot | TextMarkAnnot
export type AnnotType = Annot['type']

export type AiTarget = 'claude' | 'chatgpt'
export const AI_NAMES: Record<AiTarget, string> = { claude: 'Claude', chatgpt: 'ChatGPT' }

export interface AskRec {
  at: number
  target: AiTarget
  prompt: string
  how: 'share' | 'copy-image' | 'copy-text' | 'save' | 'drag'
}

export type NoteSide = 'right' | 'below' | 'none'

/** A crop from a page, or a passage of text, with the question and answer that belong to it. */
export interface SnippetRec {
  id: Id
  docId: Id
  docTitle: string
  sheetId: SheetId
  /** 1-based PDF page number, or null for a note page. */
  page: number | null
  kind: 'image' | 'text'
  title: string
  tags: string[]
  /** Where on the page it came from. */
  rects: Rect[]
  /** Selected passage (text snippets), or the words under a crop when the PDF has them. */
  text: string
  /** PNG of the crop. */
  image: ArrayBuffer | null
  /** Size of the crop on the snippet's own drawing surface. */
  w: number
  h: number
  noteSide: NoteSide
  noteSize: number
  question: string
  presetId: string
  note: string
  answer: string
  revisit: boolean
  asks: AskRec[]
  createdAt: number
  updatedAt: number
  deleted?: 1
}

export interface PageTextRec {
  docId: Id
  page: number
  text: string
}

export interface CoverRec {
  docId: Id
  dataUrl: string
}

export const uid = (): Id =>
  typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')
