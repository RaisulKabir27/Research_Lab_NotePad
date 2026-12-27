import type { AnnotStore, Change } from './annotStore'
import {
  clamp,
  distToSegment,
  eraseFromStroke,
  isMovable,
  mapAnnot,
  normRect,
  pointInPolygon,
  rectContains,
  round2,
  unionRects,
} from './geometry'
import { annotBounds, annotHit, drawAnnot, isHighlight } from './ink'
import type { Settings, ToolStyle } from './settings'
import { joinWords, lineRects, wordAt, type Word } from './text'
import { uid, type Annot, type Id, type Rect, type SheetId, type StrokeAnnot } from './types'

export type Tool =
  | 'read'
  | 'words'
  | 'select'
  | 'pen'
  | 'highlighter'
  | 'line'
  | 'arrow'
  | 'rect'
  | 'ellipse'
  | 'text'
  | 'eraser'
  | 'crop'
  | 'lasso'

export interface SheetHit {
  sheetId: SheetId
  /** The page's element and where its top left corner is on screen. */
  el: HTMLElement
  left: number
  top: number
  /** How far one can write, in page points. The left writing space has negative x. */
  minX: number
  maxX: number
  h: number
  scale: number
}

export interface WordSelection {
  sheetId: SheetId
  words: Word[]
  rects: Rect[]
  text: string
}

export interface PointerHost {
  root: HTMLElement
  store: AnnotStore
  tool: () => Tool
  settings: () => Settings
  sheetAt: (x: number, y: number) => SheetHit | null
  words: (sheetId: SheetId) => Word[] | null
  selection: () => { sheetId: SheetId; ids: Id[] } | null
  onSelection: (s: { sheetId: SheetId; ids: Id[] } | null) => void
  onCropDraft: (sheetId: SheetId, rect: Rect) => void
  onCropDone: (sheetId: SheetId, rect: Rect, lasso: [number, number][] | null) => void
  onWords: (s: WordSelection | null, reason?: 'scan') => void
  onText: (sheetId: SheetId, x: number, y: number, existing: Id | null) => void
  onStart: () => void
  pinch: {
    start: (x: number, y: number) => void
    move: (x: number, y: number, factor: number) => void
    end: () => void
  }
}

interface Point {
  x: number
  y: number
  p: number
}
interface Gesture {
  move: (pts: Point[], e: PointerEvent) => void
  end: () => void
  cancel: () => void
}

/** Fingers that land this soon after the pencil are taken to be a resting palm. */
const PALM_MS = 450
const FINGER_TOOLS: Tool[] = ['crop', 'lasso', 'words', 'select']

const newAnnotBase = (store: AnnotStore, sheetId: SheetId, color: string) => {
  const now = Date.now()
  return { id: uid(), ownerId: store.ownerId, sheetId, color, createdAt: now, updatedAt: now }
}

/** A highlighter stroke that is almost straight is made straight. */
export function straighten(pts: number[], width: number): number[] {
  const n = pts.length
  if (n < 9) return pts
  const x1 = pts[0]!
  const y1 = pts[1]!
  const x2 = pts[n - 3]!
  const y2 = pts[n - 2]!
  if (Math.hypot(x2 - x1, y2 - y1) < Math.max(24, width * 2)) return pts
  for (let i = 3; i < n - 3; i += 3)
    if (distToSegment(pts[i]!, pts[i + 1]!, x1, y1, x2, y2) > width * 0.45) return pts
  // Text lines are level, so a stroke that is nearly level becomes level.
  if (Math.abs(y2 - y1) < Math.abs(x2 - x1) * 0.07) {
    const y = round2((y1 + y2) / 2)
    return [x1, y, 0.5, x2, y, 0.5]
  }
  return [x1, y1, 0.5, x2, y2, 0.5]
}

/**
 * Turns pencil, finger and mouse input into marks. The pencil draws while fingers keep scrolling
 * and zooming: the browser scrolls by itself, and this class only stops it when a touch is
 * meant for drawing.
 */
export class PointerController {
  private live: HTMLCanvasElement
  private gesture: Gesture | null = null
  private pointerId: number | null = null
  private hit: SheetHit | null = null
  private penDown = false
  private lastPen = -1e9
  private pinching = false
  private pinchStart = { d: 1, zooming: false }
  private raf = 0
  private paint: (() => void) | null = null
  private tap: { x: number; y: number; t: number } | null = null
  private abort = new AbortController()

  constructor(private host: PointerHost) {
    this.live = document.createElement('canvas')
    this.live.className = 'layer-live'
    const o = { signal: this.abort.signal }
    const passive = { signal: this.abort.signal, passive: false }
    const r = host.root
    r.addEventListener('pointerdown', this.onDown, o)
    r.addEventListener('pointermove', this.onMove, o)
    r.addEventListener('pointerup', this.onUp, o)
    r.addEventListener('pointercancel', this.onCancel, o)
    r.addEventListener('touchstart', this.onTouchStart, passive)
    r.addEventListener('touchmove', this.onTouchMove, passive)
    r.addEventListener('touchend', this.onTouchEnd, o)
    r.addEventListener('touchcancel', this.onTouchEnd, o)
    r.addEventListener('wheel', this.onWheel, passive)
    // Safari's own pinch gesture would zoom the whole app.
    for (const t of ['gesturestart', 'gesturechange'])
      r.addEventListener(t, (e) => e.preventDefault(), passive)
    r.addEventListener(
      'contextmenu',
      (e) => {
        if (this.host.tool() !== 'read') e.preventDefault()
      },
      o,
    )
  }

  destroy() {
    this.gesture?.cancel()
    this.abort.abort()
    cancelAnimationFrame(this.raf)
    this.live.remove()
    this.live.width = this.live.height = 0
  }

  get busy() {
    return this.gesture !== null || this.pinching
  }

  // --- Who may draw ---------------------------------------------------------

  private draws(type: string): boolean {
    const tool = this.host.tool()
    if (tool === 'read') return false
    if (tool === 'text') return type !== 'touch' || this.host.settings().fingerDraws
    if (type === 'touch') return this.host.settings().fingerDraws || FINGER_TOOLS.includes(tool)
    return true
  }
  private isPalm() {
    return this.penDown || performance.now() - this.lastPen < PALM_MS
  }
  private isUi = (t: EventTarget | null) => t instanceof Element && t.closest('[data-ui]') !== null

  // --- Touch events: scrolling and pinching --------------------------------

  private onTouchStart = (e: TouchEvent) => {
    if (this.isUi(e.target)) return
    const pencil = [...e.changedTouches].some(
      (t) => (t as Touch & { touchType?: string }).touchType === 'stylus',
    )
    const type = pencil || this.penDown ? 'pen' : 'touch'
    const drawing = this.host.tool() !== 'read'
    if (type === 'touch' && drawing && this.isPalm() && !this.host.settings().fingerDraws) {
      if (e.cancelable) e.preventDefault()
      return
    }
    if (e.touches.length === 2 && type === 'touch') {
      if (e.cancelable) e.preventDefault()
      if (this.gesture) this.cancelGesture()
      const [x, y, d] = this.spread(e)
      this.pinching = true
      this.pinchStart = { d, zooming: false }
      this.host.pinch.start(x, y)
      return
    }
    if (e.touches.length === 1 && this.draws(type) && e.cancelable) e.preventDefault()
  }

  private spread(e: TouchEvent): [number, number, number] {
    const a = e.touches[0]!
    const b = e.touches[1]!
    return [
      (a.clientX + b.clientX) / 2,
      (a.clientY + b.clientY) / 2,
      Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)),
    ]
  }

  private onTouchMove = (e: TouchEvent) => {
    if (this.pinching && e.touches.length >= 2) {
      if (e.cancelable) e.preventDefault()
      const [x, y, d] = this.spread(e)
      const k = d / this.pinchStart.d
      // Two fingers moving together scroll; zoom starts once they clearly spread or close.
      if (!this.pinchStart.zooming && Math.abs(k - 1) > 0.06) this.pinchStart = { d, zooming: true }
      this.host.pinch.move(x, y, this.pinchStart.zooming ? d / this.pinchStart.d : 1)
    } else if (this.gesture && e.cancelable) e.preventDefault()
  }

  private onTouchEnd = (e: TouchEvent) => {
    if (this.pinching && e.touches.length < 2) {
      this.pinching = false
      this.host.pinch.end()
    }
  }

  private onWheel = (e: WheelEvent) => {
    if (!e.ctrlKey && !e.metaKey) return
    e.preventDefault()
    this.host.pinch.start(e.clientX, e.clientY)
    this.host.pinch.move(e.clientX, e.clientY, Math.exp(-clamp(e.deltaY, -60, 60) * 0.01))
    this.host.pinch.end()
  }

  // --- Pointer events: drawing ---------------------------------------------

  private onDown = (e: PointerEvent) => {
    if (e.pointerType === 'pen') {
      this.penDown = true
      this.lastPen = performance.now()
    }
    if (this.isUi(e.target)) return
    this.host.onStart()
    if (e.pointerType === 'mouse' && e.button !== 0) return
    this.tap = { x: e.clientX, y: e.clientY, t: performance.now() }
    if (!this.draws(e.pointerType)) return
    if (e.pointerType === 'touch' && this.isPalm()) return
    if (this.gesture) {
      // The pencil takes over from a finger that was drawing.
      if (e.pointerType !== 'pen') return
      this.cancelGesture()
    }
    const hit = this.host.sheetAt(e.clientX, e.clientY)
    if (!hit) {
      this.host.onSelection(null)
      return
    }
    if (e.pointerType === 'mouse') e.preventDefault()
    this.hit = hit
    this.pointerId = e.pointerId
    try {
      this.host.root.setPointerCapture(e.pointerId)
    } catch {
      // The pointer has already gone.
    }
    this.gesture = this.begin(hit, this.point(e))
  }

  private point(e: PointerEvent): Point {
    const h = this.hit!
    return {
      x: round2(clamp((e.clientX - h.left) / h.scale, h.minX, h.maxX)),
      y: round2(clamp((e.clientY - h.top) / h.scale, 0, h.h)),
      p: e.pointerType === 'pen' && e.pressure > 0 ? Math.round(e.pressure * 100) / 100 : 0.5,
    }
  }

  private onMove = (e: PointerEvent) => {
    if (e.pointerType === 'pen' && this.penDown) this.lastPen = performance.now()
    if (!this.gesture || e.pointerId !== this.pointerId) return
    const events = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : []
    this.gesture.move(
      (events.length ? events : [e]).map((x) => this.point(x)),
      e,
    )
  }

  private onUp = (e: PointerEvent) => {
    if (e.pointerType === 'pen') {
      this.penDown = false
      this.lastPen = performance.now()
    }
    if (this.gesture && e.pointerId === this.pointerId) {
      const g = this.gesture
      this.gesture = null
      this.pointerId = null
      g.end()
      this.clearLive()
    } else if (this.tap && !this.isUi(e.target) && this.host.tool() === 'text' && !this.isPalm()) {
      // A finger tap places text too; a finger drag scrolls.
      const t = this.tap
      if (Math.hypot(e.clientX - t.x, e.clientY - t.y) < 10 && performance.now() - t.t < 500) {
        const hit = this.host.sheetAt(e.clientX, e.clientY)
        if (hit) this.placeText(hit, (e.clientX - hit.left) / hit.scale, (e.clientY - hit.top) / hit.scale)
      }
    }
    this.tap = null
  }

  private onCancel = (e: PointerEvent) => {
    if (e.pointerType === 'pen') this.penDown = false
    if (e.pointerId === this.pointerId) this.cancelGesture()
    this.tap = null
  }

  private cancelGesture() {
    const g = this.gesture
    this.gesture = null
    this.pointerId = null
    g?.cancel()
    this.clearLive()
  }

  // --- The layer for the mark being drawn ----------------------------------

  private liveContext(): { ctx: CanvasRenderingContext2D; clear: () => void } {
    const h = this.hit!
    const root = this.host.root.getBoundingClientRect()
    const dpr = Math.min(3, window.devicePixelRatio || 1)
    const w = Math.round(this.host.root.clientWidth * dpr)
    const hh = Math.round(this.host.root.clientHeight * dpr)
    if (this.live.width !== w || this.live.height !== hh) {
      this.live.width = w
      this.live.height = hh
    }
    if (this.live.parentElement !== h.el) h.el.append(this.live)
    const x = Math.max(h.minX * h.scale, root.left - h.left)
    const y = Math.max(0, root.top - h.top)
    Object.assign(this.live.style, {
      left: `${x}px`,
      top: `${y}px`,
      width: `${w / dpr}px`,
      height: `${hh / dpr}px`,
    })
    const ctx = this.live.getContext('2d')!
    const clear = () => {
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, w, hh)
      ctx.setTransform(h.scale * dpr, 0, 0, h.scale * dpr, -x * dpr, -y * dpr)
    }
    clear()
    return { ctx, clear }
  }

  private clearLive() {
    this.paint = null
    if (this.live.width) {
      const ctx = this.live.getContext('2d')
      ctx?.setTransform(1, 0, 0, 1, 0, 0)
      ctx?.clearRect(0, 0, this.live.width, this.live.height)
    }
  }

  private schedule(paint: () => void) {
    this.paint = paint
    this.raf ||= requestAnimationFrame(() => {
      this.raf = 0
      this.paint?.()
      this.paint = null
    })
  }

  // --- Tools ----------------------------------------------------------------

  private begin(hit: SheetHit, start: Point): Gesture | null {
    const tool = this.host.tool()
    switch (tool) {
      case 'pen':
      case 'highlighter':
        return this.stroke(hit, start, tool)
      case 'line':
      case 'arrow':
      case 'rect':
      case 'ellipse':
        return this.shape(hit, start, tool)
      case 'eraser':
        return this.erase(hit, start)
      case 'crop':
        return this.cropBox(hit, start)
      case 'lasso':
        return this.freeform(hit, start, (poly) => {
          const r = unionRects(poly.map(([x, y]): Rect => [x, y, 0, 0]))!
          if (r[2] * hit.scale > 12 && r[3] * hit.scale > 12) this.host.onCropDone(hit.sheetId, r, poly)
        })
      case 'words':
        return this.pickWords(hit, start)
      case 'select':
        return this.select(hit, start)
      case 'text':
        return {
          move: () => undefined,
          end: () => this.placeText(hit, start.x, start.y),
          cancel: () => undefined,
        }
      default:
        return null
    }
  }

  private stroke(hit: SheetHit, start: Point, type: 'pen' | 'highlighter'): Gesture {
    const { store } = this.host
    const style = this.host.settings().styles[type]
    const annot: StrokeAnnot = {
      ...newAnnotBase(store, hit.sheetId, style.color),
      type,
      pts: [start.x, start.y, start.p],
      width: style.width,
      opacity: style.opacity,
    }
    const { ctx, clear } = this.liveContext()
    const minStep = 0.35 / hit.scale
    const paint = () => {
      clear()
      drawAnnot(ctx, { ...annot }, { live: true })
    }
    paint()
    return {
      move: (pts) => {
        const p = annot.pts
        for (const q of pts) {
          if (Math.hypot(q.x - p[p.length - 3]!, q.y - p[p.length - 2]!) >= minStep) p.push(q.x, q.y, q.p)
        }
        this.schedule(paint)
      },
      end: () => {
        if (type === 'highlighter') annot.pts = straighten(annot.pts, annot.width)
        store.apply([{ before: null, after: annot }])
      },
      cancel: () => undefined,
    }
  }

  private shape(hit: SheetHit, start: Point, type: 'line' | 'arrow' | 'rect' | 'ellipse'): Gesture {
    const { store } = this.host
    const style: ToolStyle = this.host.settings().styles[type]
    const base = {
      ...newAnnotBase(store, hit.sheetId, style.color),
      width: style.width,
      opacity: style.opacity,
    }
    const make = (x: number, y: number): Annot => {
      if (type === 'line' || type === 'arrow')
        return { ...base, type, x1: start.x, y1: start.y, x2: x, y2: y }
      const [rx, ry, w, h] = normRect(start.x, start.y, x, y)
      return { ...base, type, x: rx, y: ry, w: round2(w), h: round2(h) }
    }
    const { ctx, clear } = this.liveContext()
    let cur = start
    return {
      move: (pts, e) => {
        cur = pts[pts.length - 1]!
        if (e.shiftKey) {
          const dx = cur.x - start.x
          const dy = cur.y - start.y
          if (type === 'rect' || type === 'ellipse') {
            const m = Math.max(Math.abs(dx), Math.abs(dy))
            cur = { ...cur, x: start.x + Math.sign(dx) * m, y: start.y + Math.sign(dy) * m }
          } else cur = Math.abs(dx) > Math.abs(dy) ? { ...cur, y: start.y } : { ...cur, x: start.x }
        }
        this.schedule(() => {
          clear()
          drawAnnot(ctx, make(cur.x, cur.y), { live: true })
        })
      },
      end: () => {
        if (Math.hypot(cur.x - start.x, cur.y - start.y) * hit.scale < 6) return
        store.apply([{ before: null, after: make(cur.x, cur.y) }])
      },
      cancel: () => undefined,
    }
  }

  private erase(hit: SheetHit, start: Point): Gesture {
    const { store } = this.host
    const { mode, size } = this.host.settings().eraser
    const r = size / 2 / hit.scale
    const { ctx, clear } = this.liveContext()
    const rub = (path: number[]) => {
      const changes: Change[] = []
      const [x, y] = path.slice(-2) as [number, number]
      const steps: [number, number][] = []
      for (let i = 0; i + 1 < path.length; i += 2) steps.push([path[i]!, path[i + 1]!])
      // Fast strokes leave gaps between samples; fill them in.
      const dense: [number, number][] = [steps[0]!]
      for (let i = 1; i < steps.length; i++) {
        const [ax, ay] = steps[i - 1]!
        const [bx, by] = steps[i]!
        const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / Math.max(r, 0.5)))
        for (let k = 1; k <= n; k++) dense.push([ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n])
      }
      for (const a of store.sheet(hit.sheetId).slice()) {
        if (!dense.some(([px, py]) => annotHit(a, px, py, r))) continue
        if (mode === 'part' && (a.type === 'pen' || a.type === 'highlighter')) {
          const pieces = eraseFromStroke(a, path, r)
          if (!pieces) continue
          changes.push({ before: a, after: null })
          pieces.forEach((pts, i) =>
            changes.push({
              before: null,
              after: { ...a, id: uid(), pts, createdAt: a.createdAt + i * 0.001 },
            }),
          )
        } else changes.push({ before: a, after: null })
      }
      store.apply(changes)
      clear()
      ctx.beginPath()
      ctx.arc(x, y, r, 0, Math.PI * 2)
      ctx.fillStyle = 'rgba(20,33,28,.14)'
      ctx.strokeStyle = 'rgba(20,33,28,.55)'
      ctx.lineWidth = 1 / hit.scale
      ctx.fill()
      ctx.stroke()
    }
    store.beginGesture()
    let last = start
    rub([start.x, start.y])
    return {
      move: (pts) => {
        rub([last.x, last.y, ...pts.flatMap((p) => [p.x, p.y])])
        last = pts[pts.length - 1]!
      },
      end: () => store.endGesture(),
      cancel: () => {
        store.endGesture()
      },
    }
  }

  private cropBox(hit: SheetHit, start: Point): Gesture {
    let rect: Rect = [start.x, start.y, 0, 0]
    return {
      move: (pts) => {
        const p = pts[pts.length - 1]!
        rect = normRect(start.x, start.y, p.x, p.y)
        this.host.onCropDraft(hit.sheetId, rect)
      },
      end: () => {
        if (rect[2] * hit.scale > 12 && rect[3] * hit.scale > 12)
          this.host.onCropDone(hit.sheetId, rect, null)
        else this.host.onCropDraft(hit.sheetId, [0, 0, 0, 0])
      },
      cancel: () => this.host.onCropDraft(hit.sheetId, [0, 0, 0, 0]),
    }
  }

  private freeform(hit: SheetHit, start: Point, done: (poly: [number, number][]) => void): Gesture {
    const poly: [number, number][] = [[start.x, start.y]]
    const { ctx, clear } = this.liveContext()
    return {
      move: (pts) => {
        for (const p of pts) poly.push([p.x, p.y])
        this.schedule(() => {
          clear()
          ctx.beginPath()
          poly.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)))
          ctx.closePath()
          ctx.fillStyle = 'rgba(14,107,80,.1)'
          ctx.fill()
          ctx.setLineDash([6 / hit.scale, 4 / hit.scale])
          ctx.lineWidth = 1.75 / hit.scale
          ctx.strokeStyle = '#0e6b50'
          ctx.stroke()
          ctx.setLineDash([])
        })
      },
      end: () => {
        if (poly.length > 2) done(poly)
      },
      cancel: () => undefined,
    }
  }

  private pickWords(hit: SheetHit, start: Point): Gesture | null {
    const words = this.host.words(hit.sheetId)
    if (!words?.length) {
      this.host.onWords(null, words ? 'scan' : undefined)
      return null
    }
    const from = wordAt(words, start.x, start.y)!
    let range: [number, number] = [from, from]
    const { ctx, clear } = this.liveContext()
    const paint = () => {
      clear()
      ctx.fillStyle = 'rgba(14,107,80,.24)'
      for (const [x, y, w, h] of lineRects(words.slice(range[0], range[1] + 1))) ctx.fillRect(x, y, w, h)
    }
    paint()
    return {
      move: (pts) => {
        const p = pts[pts.length - 1]!
        const to = wordAt(words, p.x, p.y)!
        range = [Math.min(from, to), Math.max(from, to)]
        this.schedule(paint)
      },
      end: () => {
        const chosen = words.slice(range[0], range[1] + 1)
        this.host.onWords({
          sheetId: hit.sheetId,
          words: chosen,
          rects: lineRects(chosen).map((r) => r.map(round2) as Rect),
          text: joinWords(chosen),
        })
      },
      cancel: () => undefined,
    }
  }

  private topAt(hit: SheetHit, x: number, y: number): Annot | null {
    const list = this.host.store.sheet(hit.sheetId)
    const r = 9 / hit.scale
    // Ink lies on top of highlights, so look there first.
    for (const pass of [false, true])
      for (let i = list.length - 1; i >= 0; i--) {
        const a = list[i]!
        if (isHighlight(a) === pass && annotHit(a, x, y, r)) return a
      }
    return null
  }

  private select(hit: SheetHit, start: Point): Gesture {
    const { store } = this.host
    const cur = this.host.selection()
    const picked =
      cur && cur.sheetId === hit.sheetId
        ? cur.ids.map((id) => store.get(id)).filter((a): a is Annot => !!a)
        : []
    const box = unionRects(picked.map(annotBounds))
    const movable = picked.length > 0 && picked.every(isMovable)
    if (box && movable) {
      const reach = 16 / hit.scale
      const corner: [number, number] = [box[0] + box[2], box[1] + box[3]]
      if (Math.hypot(start.x - corner[0], start.y - corner[1]) < reach)
        return this.transform(hit, picked, box, 'resize')
      if (rectContains(box, start.x, start.y, 6 / hit.scale))
        return this.transform(hit, picked, box, 'move', start)
    }
    const top = this.topAt(hit, start.x, start.y)
    if (top) {
      this.host.onSelection({ sheetId: hit.sheetId, ids: [top.id] })
      if (isMovable(top)) return this.transform(hit, [top], annotBounds(top), 'move', start)
      return { move: () => undefined, end: () => undefined, cancel: () => undefined }
    }
    this.host.onSelection(null)
    return this.freeform(hit, start, (poly) => {
      const ids = store
        .sheet(hit.sheetId)
        .filter((a) => samplePoints(a).some(([x, y]) => pointInPolygon(x, y, poly)))
        .map((a) => a.id)
      this.host.onSelection(ids.length ? { sheetId: hit.sheetId, ids } : null)
    })
  }

  private transform(
    hit: SheetHit,
    annots: Annot[],
    box: Rect,
    kind: 'move' | 'resize',
    start?: Point,
  ): Gesture {
    const { store } = this.host
    const { ctx, clear } = this.liveContext()
    const free = annots.every(
      (a) => a.type === 'rect' || a.type === 'ellipse' || a.type === 'line' || a.type === 'arrow',
    )
    let to: Rect = box
    let moved = false
    const paint = () => {
      clear()
      for (const a of annots) drawAnnot(ctx, mapAnnot(a, box, to), { live: true })
    }
    return {
      move: (pts) => {
        const p = pts[pts.length - 1]!
        if (kind === 'move') {
          const dx = p.x - start!.x
          const dy = p.y - start!.y
          if (!moved && Math.hypot(dx, dy) * hit.scale < 5) return
          to = [box[0] + dx, box[1] + dy, box[2], box[3]]
        } else {
          let w = Math.max(6, p.x - box[0])
          let h = Math.max(6, p.y - box[1])
          if (!free) {
            const k = Math.max(w / box[2], h / box[3])
            w = box[2] * k
            h = box[3] * k
          }
          to = [box[0], box[1], w, h]
        }
        if (!moved) {
          moved = true
          store.hide(annots.map((a) => a.id))
        }
        this.schedule(paint)
      },
      end: () => {
        if (!moved) return
        store.hide([])
        store.apply(annots.map((a) => ({ before: a, after: mapAnnot(a, box, to) })))
      },
      cancel: () => store.hide([]),
    }
  }

  private placeText(hit: SheetHit, x: number, y: number) {
    const existing = this.host.store
      .sheet(hit.sheetId)
      .slice()
      .reverse()
      .find((a) => a.type === 'text' && annotHit(a, x, y, 2))
    this.host.onText(hit.sheetId, x, y, existing?.id ?? null)
  }
}

function samplePoints(a: Annot): [number, number][] {
  if (a.type === 'pen' || a.type === 'highlighter') {
    const out: [number, number][] = []
    const step = Math.max(1, Math.floor(a.pts.length / 3 / 24)) * 3
    for (let i = 0; i < a.pts.length; i += step) out.push([a.pts[i]!, a.pts[i + 1]!])
    return out
  }
  const [x, y, w, h] = annotBounds(a)
  return [[x + w / 2, y + h / 2]]
}
