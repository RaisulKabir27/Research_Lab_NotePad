import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist/types/src/display/api'
import { errorName } from './db'
import type { Rect } from './types'
import { wordsFromContent, type Word } from './text'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

export type { PDFDocumentProxy, PDFPageProxy }

export class PdfError extends Error {
  constructor(
    readonly reason: 'not-pdf' | 'password' | 'damaged' | 'empty',
    message: string,
  ) {
    super(message)
  }
}

const assetBase = () => new URL('pdfjs/', document.baseURI).href

export function looksLikePdf(data: ArrayBuffer): boolean {
  // The marker may follow a few stray bytes, so search the first kilobyte as PDF readers do.
  const head = new TextDecoder('latin1').decode(new Uint8Array(data, 0, Math.min(1024, data.byteLength)))
  return head.includes('%PDF-')
}

/** Opens a copy: PDF.js takes ownership of the bytes it is given. */
export async function openPdf(data: ArrayBuffer): Promise<PDFDocumentProxy> {
  if (!data.byteLength) throw new PdfError('empty', 'This file is empty.')
  if (!looksLikePdf(data)) throw new PdfError('not-pdf', 'This file is not a PDF.')
  const base = assetBase()
  try {
    const task = pdfjs.getDocument({
      data: new Uint8Array(data.slice(0)),
      cMapUrl: `${base}cmaps/`,
      cMapPacked: true,
      standardFontDataUrl: `${base}standard_fonts/`,
      wasmUrl: `${base}wasm/`,
      iccUrl: `${base}iccs/`,
      disableWorkerRendering: true,
      verbosity: 0,
    })
    return (await task.promise) as unknown as PDFDocumentProxy
  } catch (e) {
    if (errorName(e) === 'PasswordException')
      throw new PdfError(
        'password',
        'This PDF is locked with a password. Open it in the app it came from, save a copy without the password, then import that copy.',
      )
    throw new PdfError(
      'damaged',
      'This PDF is damaged or uses a format that cannot be opened. Try downloading it again.',
    )
  }
}

const pageCache = new WeakMap<PDFDocumentProxy, Map<number, Promise<PDFPageProxy>>>()
export function getPage(pdf: PDFDocumentProxy, pageIndex: number): Promise<PDFPageProxy> {
  let map = pageCache.get(pdf)
  if (!map) pageCache.set(pdf, (map = new Map()))
  let p = map.get(pageIndex)
  if (!p) map.set(pageIndex, (p = pdf.getPage(pageIndex + 1)))
  return p
}

export async function readPageSizes(pdf: PDFDocumentProxy): Promise<[number, number][]> {
  const sizes: [number, number][] = []
  for (let i = 0; i < pdf.numPages; i++) {
    const { width, height } = (await getPage(pdf, i)).getViewport({ scale: 1 })
    sizes.push([Math.round(width * 100) / 100, Math.round(height * 100) / 100])
  }
  return sizes
}

export const releaseCanvas = (c: HTMLCanvasElement | null | undefined) => {
  // Safari frees canvas memory late unless the canvas is shrunk first.
  if (c) c.width = c.height = 0
}

// Pages are drawn one at a time, most urgent first, so that scrolling stays responsive.
interface Job {
  priority: () => number
  run: () => Promise<void>
}
const queue: Job[] = []
let running = false
async function pump() {
  if (running) return
  running = true
  while (queue.length) {
    let best = 0
    for (let i = 1; i < queue.length; i++) if (queue[i]!.priority() < queue[best]!.priority()) best = i
    const [job] = queue.splice(best, 1)
    await job!.run()
  }
  running = false
}

export interface RenderHandle {
  promise: Promise<HTMLCanvasElement | null>
  cancel: () => void
}

/**
 * Draw a page, or part of one, straight from the PDF. `scale` is device pixels per PDF point.
 * Resolves to null when cancelled.
 */
export function renderPage(
  pdf: PDFDocumentProxy,
  pageIndex: number,
  scale: number,
  region?: Rect,
  priority: () => number = () => 0,
): RenderHandle {
  let cancelled = false
  let task: RenderTask | null = null
  let job: Job | null = null
  const promise = new Promise<HTMLCanvasElement | null>((resolve, reject) => {
    job = {
      priority,
      run: async () => {
        if (cancelled) return resolve(null)
        const canvas = document.createElement('canvas')
        try {
          const page = await getPage(pdf, pageIndex)
          const [rx, ry, rw, rh] = region ?? [0, 0, ...sizeOf(page)]
          canvas.width = Math.max(1, Math.round(rw * scale))
          canvas.height = Math.max(1, Math.round(rh * scale))
          if (cancelled) return resolve(null)
          task = page.render({
            canvas,
            viewport: page.getViewport({ scale, offsetX: -rx * scale, offsetY: -ry * scale }),
          })
          await task.promise
          resolve(canvas)
        } catch (e) {
          releaseCanvas(canvas)
          if (cancelled || errorName(e) === 'RenderingCancelledException') resolve(null)
          else reject(e instanceof Error ? e : new Error(String(e)))
        }
      },
    }
    queue.push(job)
    void pump()
  })
  return {
    promise,
    cancel: () => {
      cancelled = true
      task?.cancel()
    },
  }
}

function sizeOf(page: PDFPageProxy): [number, number] {
  const v = page.getViewport({ scale: 1 })
  return [v.width, v.height]
}

const wordCache = new WeakMap<PDFDocumentProxy, Map<number, Promise<Word[]>>>()

/** The words on a page with their positions. Empty for scans. */
export function pageWords(pdf: PDFDocumentProxy, pageIndex: number): Promise<Word[]> {
  let map = wordCache.get(pdf)
  if (!map) wordCache.set(pdf, (map = new Map()))
  let p = map.get(pageIndex)
  if (!p) {
    p = (async () => {
      const page = await getPage(pdf, pageIndex)
      const content = await page.getTextContent()
      return wordsFromContent(
        content as Parameters<typeof wordsFromContent>[0],
        page.getViewport({ scale: 1 }).transform,
      )
    })()
    map.set(pageIndex, p)
    p.catch(() => map.delete(pageIndex))
  }
  return p
}

export interface PageLink {
  rect: Rect
  url: string | null
  dest: unknown
}

export async function pageLinks(pdf: PDFDocumentProxy, pageIndex: number): Promise<PageLink[]> {
  const page = await getPage(pdf, pageIndex)
  const viewport = page.getViewport({ scale: 1 })
  const annots = (await page.getAnnotations()) as {
    subtype: string
    rect: number[]
    url?: string
    dest?: unknown
  }[]
  return annots
    .filter((a) => a.subtype === 'Link' && (a.url || a.dest))
    .map((a) => {
      const [x1, y1] = viewport.convertToViewportPoint(a.rect[0]!, a.rect[1]!) as [number, number]
      const [x2, y2] = viewport.convertToViewportPoint(a.rect[2]!, a.rect[3]!) as [number, number]
      const rect: Rect = [Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1)]
      return { rect, url: a.url ?? null, dest: a.dest ?? null }
    })
}

export interface DestTarget {
  pageIndex: number
  /** Distance from the top of the page in points. */
  y: number
}

export async function resolveDest(pdf: PDFDocumentProxy, dest: unknown): Promise<DestTarget | null> {
  try {
    const explicit = (typeof dest === 'string' ? await pdf.getDestination(dest) : dest) as unknown[] | null
    if (!Array.isArray(explicit)) return null
    const ref = explicit[0]
    const pageIndex =
      typeof ref === 'number' ? ref : await pdf.getPageIndex(ref as Parameters<typeof pdf.getPageIndex>[0])
    const viewport = (await getPage(pdf, pageIndex)).getViewport({ scale: 1 })
    const kind = (explicit[1] as { name?: string } | undefined)?.name
    const top = kind === 'XYZ' ? explicit[3] : kind === 'FitH' || kind === 'FitBH' ? explicit[2] : null
    if (typeof top !== 'number') return { pageIndex, y: 0 }
    const [, y] = viewport.convertToViewportPoint(0, top) as [number, number]
    return { pageIndex, y: Math.max(0, y - 12) }
  } catch {
    return null
  }
}

export interface OutlineNode {
  title: string
  dest: unknown
  items: OutlineNode[]
}

export const getOutline = async (pdf: PDFDocumentProxy) => ((await pdf.getOutline()) ?? []) as OutlineNode[]

export async function pdfTitle(pdf: PDFDocumentProxy, fileName: string): Promise<string> {
  const fromFile =
    fileName
      .replace(/\.pdf$/i, '')
      .replace(/_/g, ' ')
      .trim() || 'Untitled paper'
  try {
    const { info } = (await pdf.getMetadata()) as { info: { Title?: string } }
    const t = info.Title?.trim() ?? ''
    // Many PDFs carry a leftover title such as "Microsoft Word - draft3.docx" or "untitled".
    const junk =
      t.length < 6 || /^(microsoft word|untitled|arxiv:|\\|paper\d*$)|\.(docx?|tex|dvi|pdf|indd)$/i.test(t)
    return junk ? fromFile : t
  } catch {
    return fromFile
  }
}
