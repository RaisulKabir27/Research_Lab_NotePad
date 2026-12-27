import { TextLayer } from 'pdfjs-dist/legacy/build/pdf.mjs'
import type { AnnotStore, SheetEvent } from './annotStore'
import { clampRect, unionRects } from './geometry'
import { annotBounds, drawAnnot, isHighlight } from './ink'
import { getPage, releaseCanvas, renderPage, type PDFDocumentProxy, type RenderHandle } from './pdf'
import { drawPaper, sheetH, sheetW, type SheetInfo } from './sheets'
import type { Annot, Rect } from './types'

/** Safari refuses or drops canvases much larger than this. */
const MAX_CANVAS_PIXELS = 12_000_000

const pixelRatio = () => Math.min(3, Math.max(1, window.devicePixelRatio || 1))

function makeCanvas(host: HTMLElement, cls: string): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.className = cls
  host.append(c)
  return c
}

let scratch: HTMLCanvasElement | null = null

interface InkLayer {
  canvas: HTMLCanvasElement | null
  region: Rect | null
  cls: string
  wants: (a: Annot) => boolean
}

/**
 * Draws one page: the paper, the highlights and the ink.
 * Only pages near the window have a painter, which keeps memory use steady in long papers.
 */
export class SheetPainter {
  private scale = 1
  private base: HTMLCanvasElement | null = null
  private baseRes = 0
  private detail: HTMLCanvasElement | null = null
  private detailKey = ''
  private detailRegion: Rect | null = null
  private baseJob: RenderHandle | null = null
  private detailJob: RenderHandle | null = null
  private timer = 0
  private image: HTMLImageElement | null = null
  private textDiv: HTMLDivElement | null = null
  private wantText = false
  private dead = false
  private unsubscribe: () => void
  private layers: InkLayer[] = [
    { canvas: null, region: null, cls: 'layer-highlight', wants: isHighlight },
    { canvas: null, region: null, cls: 'layer-ink', wants: (a) => !isHighlight(a) },
  ]

  constructor(
    private host: HTMLElement,
    private sheet: SheetInfo,
    private store: AnnotStore,
    private pdf: PDFDocumentProxy | null,
    private imageUrl: string | null,
    /** The part of this sheet that is on screen, in sheet points. */
    private visible: () => Rect | null,
    private onDrawn: () => void,
  ) {
    this.unsubscribe = store.subscribeSheet(sheet.id, (e) => this.onStore(e))
  }

  private get needed() {
    return this.scale * pixelRatio()
  }

  setSheet(sheet: SheetInfo) {
    this.sheet = sheet
    this.setScale(this.scale, true)
  }

  setScale(scale: number, force = false) {
    if (scale === this.scale && this.base && !force) return
    this.scale = scale
    if (this.image) this.fit(this.image, [0, 0, this.sheet.w, this.sheet.h])
    if (this.base) this.fit(this.base, [0, 0, this.sheet.w, this.sheet.h])
    this.dropDetail()
    this.sizeText()
    this.drawInk()
    clearTimeout(this.timer)
    this.timer = window.setTimeout(() => void this.drawBase(), this.base ? 140 : 0)
  }

  /** Called when scrolling stops. */
  settle() {
    void this.drawDetail()
    if (this.layers.some((l) => l.region && !this.regionIsWhole(l))) this.drawInk()
  }

  private fit(el: HTMLElement, [x, y, w, h]: Rect) {
    el.style.left = `${x * this.scale}px`
    el.style.top = `${y * this.scale}px`
    el.style.width = `${w * this.scale}px`
    el.style.height = `${h * this.scale}px`
  }

  private async drawBase() {
    const { sheet, pdf } = this
    if (sheet.kind === 'snippet') {
      if (!this.image && this.imageUrl) {
        const img = new Image()
        img.className = 'layer-paper'
        img.alt = ''
        img.draggable = false
        img.onload = () => {
          if (!this.dead) this.remix()
        }
        img.src = this.imageUrl
        this.fit(img, [0, 0, sheet.w, sheet.h])
        this.host.prepend(img)
        this.image = img
        this.onDrawn()
      }
      return
    }
    const cap = Math.sqrt(MAX_CANVAS_PIXELS / (sheet.w * sheet.h))
    const res = Math.min(this.needed, cap)
    if (this.base && Math.abs(res - this.baseRes) < 0.01) {
      void this.drawDetail()
      return
    }
    let canvas: HTMLCanvasElement | null
    if (sheet.kind === 'note' || !pdf || sheet.pageIndex === null) {
      canvas = document.createElement('canvas')
      canvas.width = Math.round(sheet.w * res)
      canvas.height = Math.round(sheet.h * res)
      const ctx = canvas.getContext('2d')!
      ctx.scale(res, res)
      drawPaper(ctx, sheet.paper, sheet.w, sheet.h)
    } else {
      this.baseJob?.cancel()
      const job = renderPage(pdf, sheet.pageIndex, res, undefined, () => (this.visible() ? 0 : 1))
      this.baseJob = job
      canvas = await job.promise.catch(() => null)
      if (this.baseJob !== job) {
        releaseCanvas(canvas)
        return
      }
    }
    if (!canvas || this.dead) {
      releaseCanvas(canvas)
      return
    }
    canvas.className = 'layer-paper'
    this.fit(canvas, [0, 0, sheet.w, sheet.h])
    const old = this.base
    this.host.prepend(canvas)
    old?.remove()
    releaseCanvas(old)
    this.base = canvas
    this.baseRes = res
    this.host.dataset.drawn = '1'
    this.remix()
    this.onDrawn()
    void this.drawDetail()
    if (this.wantText) void this.drawText()
  }

  private dropDetail() {
    this.detailJob?.cancel()
    this.detailJob = null
    this.detail?.remove()
    releaseCanvas(this.detail)
    this.detail = null
    this.detailKey = ''
    this.detailRegion = null
  }

  /** At high zoom the whole page does not fit in one canvas, so the part in view is drawn again, sharp. */
  private async drawDetail() {
    const { sheet, pdf } = this
    if (sheet.kind !== 'pdf' || !pdf || !this.base || this.baseRes >= this.needed * 0.97) return
    const vis = this.visible()
    if (!vis) return this.dropDetail()
    const padX = vis[2] * 0.15
    const padY = vis[3] * 0.15
    const region = clampRect(
      [vis[0] - padX, vis[1] - padY, vis[2] + 2 * padX, vis[3] + 2 * padY],
      sheet.w,
      sheet.h,
    )
    if (region[2] < 1 || region[3] < 1) return
    const key = region.map((v) => v.toFixed(1)).join()
    if (key === this.detailKey) return
    const res = Math.min(this.needed, Math.sqrt(MAX_CANVAS_PIXELS / (region[2] * region[3])))
    this.detailJob?.cancel()
    const job = renderPage(pdf, sheet.pageIndex!, res, region, () => -0.5)
    this.detailJob = job
    const canvas = await job.promise.catch(() => null)
    if (this.detailJob !== job || !canvas || this.dead) {
      releaseCanvas(canvas)
      return
    }
    canvas.className = 'layer-paper'
    this.fit(canvas, region)
    const old = this.detail
    this.base.after(canvas)
    old?.remove()
    releaseCanvas(old)
    this.detail = canvas
    this.detailKey = key
    this.detailRegion = region
    this.remix()
  }

  private onStore(e: SheetEvent) {
    if (e.kind === 'add') {
      for (const layer of this.layers) {
        if (!layer.wants(e.annot)) continue
        const b = annotBounds(e.annot)
        const r = layer.region
        if (
          layer.wants !== isHighlight &&
          layer.canvas &&
          r &&
          b[0] >= r[0] &&
          b[1] >= r[1] &&
          b[0] + b[2] <= r[0] + r[2] &&
          b[1] + b[3] <= r[1] + r[3]
        )
          drawAnnot(this.context(layer), e.annot)
        else this.drawLayer(layer)
      }
    } else this.drawInk()
  }

  private context(layer: InkLayer) {
    const ctx = layer.canvas!.getContext('2d')!
    const [x, y, w] = layer.region!
    const res = layer.canvas!.width / w
    ctx.setTransform(res, 0, 0, res, -x * res, -y * res)
    return ctx
  }

  private wantedRegion(annots: Annot[]): Rect | null {
    const used = unionRects(annots.map(annotBounds))
    if (!used) return null
    const pad = 90
    const all = clampRect(
      [used[0] - pad, used[1] - pad, used[2] + 2 * pad, used[3] + 2 * pad],
      sheetW(this.sheet),
      sheetH(this.sheet),
    )
    if (all[2] < 1 || all[3] < 1) return null
    if (all[2] * all[3] * this.needed ** 2 <= MAX_CANVAS_PIXELS) return all
    const vis = this.visible()
    if (!vis) return null
    const x1 = Math.max(all[0], vis[0] - vis[2] * 0.3)
    const y1 = Math.max(all[1], vis[1] - vis[3] * 0.3)
    const x2 = Math.min(all[0] + all[2], vis[0] + vis[2] * 1.3)
    const y2 = Math.min(all[1] + all[3], vis[1] + vis[3] * 1.3)
    return x2 - x1 > 1 && y2 - y1 > 1 ? [x1, y1, x2 - x1, y2 - y1] : null
  }

  private regionIsWhole(layer: InkLayer): boolean {
    const used = unionRects(this.store.visible(this.sheet.id).filter(layer.wants).map(annotBounds))
    const r = layer.region
    if (!used || !r) return true
    const u = clampRect(used, sheetW(this.sheet), sheetH(this.sheet))
    return u[0] >= r[0] && u[1] >= r[1] && u[0] + u[2] <= r[0] + r[2] && u[1] + u[3] <= r[1] + r[3]
  }

  private drawInk() {
    for (const layer of this.layers) this.drawLayer(layer)
  }

  private drawLayer(layer: InkLayer) {
    const annots = this.store.visible(this.sheet.id).filter(layer.wants)
    const region = this.wantedRegion(annots)
    if (!region) {
      layer.canvas?.remove()
      releaseCanvas(layer.canvas)
      layer.canvas = null
      layer.region = annots.length ? [0, 0, 0, 0] : null
      return
    }
    if (!layer.canvas) {
      layer.canvas = makeCanvas(this.host, layer.cls)
      // Ink always lies on top of highlights.
      const [highlights, ink] = this.layers
      if (layer === highlights && ink?.canvas) ink.canvas.before(layer.canvas)
    }
    const res = Math.min(this.needed, Math.sqrt(MAX_CANVAS_PIXELS / (region[2] * region[3])))
    const w = Math.max(1, Math.round(region[2] * res))
    const h = Math.max(1, Math.round(region[3] * res))
    if (layer.canvas.width !== w || layer.canvas.height !== h) {
      layer.canvas.width = w
      layer.canvas.height = h
    } else {
      const c = layer.canvas.getContext('2d')!
      c.setTransform(1, 0, 0, 1, 0, 0)
      c.clearRect(0, 0, w, h)
    }
    layer.region = region
    this.fit(layer.canvas, region)
    const ctx = this.context(layer)
    for (const a of annots) drawAnnot(ctx, a)
    if (layer.wants === isHighlight) this.mixWithPage(layer.canvas, region)
  }

  /**
   * Multiply the highlights with the page under them, so that text stays black. CSS can do this
   * too, but WebKit does not always apply it to canvases, and then a highlight hides the words.
   */
  private mixWithPage(canvas: HTMLCanvasElement, region: Rect) {
    const { width: w, height: h } = canvas
    scratch ??= document.createElement('canvas')
    scratch.width = w
    scratch.height = h
    const ctx = scratch.getContext('2d')!
    const res = w / region[2]
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, w, h)
    const place = (img: CanvasImageSource, [x, y, pw, ph]: Rect) =>
      ctx.drawImage(img, (x - region[0]) * res, (y - region[1]) * res, pw * res, ph * res)
    const { sheet } = this
    if (this.base) place(this.base, [0, 0, sheet.w, sheet.h])
    if (this.detail && this.detailRegion) place(this.detail, this.detailRegion)
    if (this.image?.complete && this.image.naturalWidth) place(this.image, [0, 0, sheet.w, sheet.h])
    ctx.globalCompositeOperation = 'multiply'
    ctx.drawImage(canvas, 0, 0)
    // Keep only the highlighted parts; the page itself is already below.
    ctx.globalCompositeOperation = 'destination-in'
    ctx.drawImage(canvas, 0, 0)
    const out = canvas.getContext('2d')!
    out.setTransform(1, 0, 0, 1, 0, 0)
    out.globalAlpha = 1
    out.globalCompositeOperation = 'copy'
    out.drawImage(scratch, 0, 0)
    out.globalCompositeOperation = 'source-over'
    releaseCanvas(scratch)
  }

  /** The page picture changed, so highlights must be mixed with the new one. */
  private remix() {
    this.drawLayer(this.layers[0]!)
  }

  // Invisible, selectable copy of the page's words: gives long-press selection and VoiceOver.
  setText(on: boolean) {
    if (on === this.wantText) return
    this.wantText = on
    if (on && this.base) void this.drawText()
    if (!on) {
      this.textDiv?.remove()
      this.textDiv = null
    }
  }
  private sizeText() {
    this.textDiv?.style.setProperty('--total-scale-factor', String(this.scale))
  }
  private async drawText() {
    const { sheet, pdf } = this
    if (sheet.kind !== 'pdf' || !pdf || this.textDiv) return
    const div = document.createElement('div')
    div.className = 'textLayer'
    this.textDiv = div
    this.sizeText()
    try {
      const page = await getPage(pdf, sheet.pageIndex!)
      const layer = new TextLayer({
        textContentSource: await page.getTextContent(),
        container: div,
        viewport: page.getViewport({ scale: 1 }),
      })
      await layer.render()
      if (this.textDiv !== div || this.dead) return
      this.host.append(div)
    } catch {
      if (this.textDiv === div) this.textDiv = null
    }
  }

  destroy() {
    this.dead = true
    clearTimeout(this.timer)
    this.unsubscribe()
    this.baseJob?.cancel()
    this.dropDetail()
    for (const c of [this.base, ...this.layers.map((l) => l.canvas)]) {
      c?.remove()
      releaseCanvas(c)
    }
    this.image?.remove()
    this.textDiv?.remove()
    delete this.host.dataset.drawn
  }
}
