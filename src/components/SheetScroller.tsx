import {
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from 'react'
import type { AnnotStore } from '../lib/annotStore'
import { clamp } from '../lib/geometry'
import { SheetPainter } from '../lib/painter'
import { pageWords, type PDFDocumentProxy } from '../lib/pdf'
import {
  PointerController,
  type PointerHost,
  type SheetHit,
  type Tool,
  type WordSelection,
} from '../lib/pointer'
import { settings } from '../lib/settings'
import { sheetH, sheetW, type SheetInfo } from '../lib/sheets'
import type { Word } from '../lib/text'
import type { Id, Rect, SheetId, ZoomMode } from '../lib/types'

const GAP = 14
const PAD = 12
export const MIN_ZOOM = 0.25
export const MAX_ZOOM = 6
/** In narrower windows, a page with space on both sides would be too small to read. */
const SPACE_FITS = 700

interface Placed {
  sheet: SheetInfo
  x: number
  y: number
  w: number
  h: number
  /** Pixels per point. Pages wider than the rest are drawn smaller, so that they fit too. */
  k: number
}
interface Layout {
  placed: Placed[]
  width: number
  height: number
  scale: number
}

/** A point on a sheet that must stay at the same place on screen when the layout changes. */
interface Anchor {
  sheetId: SheetId
  x: number
  y: number
  atX: number
  atY: number
}

export interface ScrollerHandle {
  scrollTo: (sheetId: SheetId, y?: number) => void
  zoomBy: (factor: number) => void
  position: () => { sheetId: SheetId; offset: number } | null
}

export interface SheetScrollerProps {
  sheets: SheetInfo[]
  store: AnnotStore
  pdf: PDFDocumentProxy | null
  imageUrl?: string | null
  tool: Tool
  zoomMode: ZoomMode
  zoom: number
  onZoom: (mode: ZoomMode, zoom: number) => void
  /** The scale in use, and which fit it came from. */
  onScale?: (scale: number, mode: ZoomMode) => void
  initial?: { sheetId: SheetId; offset: number } | null
  onPosition?: (p: { sheetId: SheetId; offset: number }) => void
  selection: { sheetId: SheetId; ids: Id[] } | null
  onSelection: PointerHost['onSelection']
  onCropDraft?: PointerHost['onCropDraft']
  onCropDone?: PointerHost['onCropDone']
  onWords?: (s: WordSelection | null, reason?: 'scan') => void
  onText: PointerHost['onText']
  onStart?: () => void
  /** Things placed on a sheet, positioned in points times `scale`. */
  overlay?: (sheet: SheetInfo, scale: number) => ReactNode
  label: string
  ref?: Ref<ScrollerHandle>
}

function fitScale(mode: ZoomMode, zoom: number, sheets: SheetInfo[], cw: number, ch: number): number {
  if (mode === 'custom') return clamp(zoom, MIN_ZOOM, MAX_ZOOM)
  // Most pages share one size; a few odd ones must not shrink the rest.
  const ref = commonSheet(sheets)
  if (!ref || cw < 10) return 1
  const paper = (cw - PAD * 2) / ref.w
  const sheet = (cw - PAD * 2) / sheetW(ref)
  if (mode === 'page') {
    // A crop is fitted with its note area; a page is fitted by itself.
    const across = ref.kind === 'snippet' ? sheet : paper
    return clamp(Math.min(across, (ch - PAD * 2) / sheetH(ref)), MIN_ZOOM, MAX_ZOOM)
  }
  return clamp(mode === 'sheet' ? sheet : paper, MIN_ZOOM, MAX_ZOOM)
}

function commonSheet(sheets: SheetInfo[]): SheetInfo | undefined {
  const pool = sheets.some((s) => s.kind !== 'note') ? sheets.filter((s) => s.kind !== 'note') : sheets
  const count = new Map<number, number>()
  for (const s of pool) count.set(Math.round(s.w), (count.get(Math.round(s.w)) ?? 0) + 1)
  let best = 0
  let width = -1
  for (const [w, n] of count) if (n > best) [best, width] = [n, w]
  return pool.find((s) => Math.round(s.w) === width)
}

function layOut(sheets: SheetInfo[], scale: number, cw: number, ch: number): Layout {
  const ref = commonSheet(sheets)
  const kOf = (s: SheetInfo) => (ref && s.w > ref.w * 1.02 ? (scale * ref.w) / s.w : scale)
  const widest = Math.max(0, ...sheets.map((s) => sheetW(s) * kOf(s)))
  const width = Math.max(cw, widest + PAD * 2)
  const placed: Placed[] = []
  let y = PAD
  for (const sheet of sheets) {
    const k = kOf(sheet)
    const w = sheetW(sheet) * k
    const h = sheetH(sheet) * k
    placed.push({ sheet, x: (width - w) / 2, y, w, h, k })
    y += h + GAP
  }
  const total = y - GAP + PAD
  // A single short sheet sits in the middle of the window.
  if (total < ch && placed.length === 1) placed[0]!.y = Math.max(PAD, (ch - placed[0]!.h) / 2)
  return { placed, width, height: Math.max(total, ch), scale }
}

/** Horizontal scroll that shows the page itself: centered if it fits, otherwise from its left edge. */
function pageLeft(p: Placed, cw: number): number {
  const left = p.x + p.sheet.ml * p.k
  const w = p.sheet.w * p.k
  return w + PAD * 2 <= cw ? left - (cw - w) / 2 : left - PAD
}

export function SheetScroller(props: SheetScrollerProps) {
  const { sheets, store, pdf, tool, zoomMode, zoom, overlay, imageUrl = null } = props
  const rootRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const [box, setBox] = useState({ w: 0, h: 0 })
  const [range, setRange] = useState<[number, number]>([0, 1])
  const painters = useRef(new Map<SheetId, SheetPainter>())
  const anchor = useRef<Anchor | null>(null)
  const pinned = useRef<Anchor | null>(null)
  const started = useRef(false)
  const words = useRef(new Map<SheetId, Word[]>())
  const latest = useRef(props)
  const propsScale = useRef(0)
  const lastMode = useRef<ZoomMode | null>(null)

  const mode = zoomMode !== 'auto' ? zoomMode : box.w >= SPACE_FITS ? 'sheet' : 'paper'
  const scale = useMemo(() => fitScale(mode, zoom, sheets, box.w, box.h), [mode, zoom, sheets, box])
  const layout = useMemo(() => layOut(sheets, scale, box.w, box.h), [sheets, scale, box])
  const layoutRef = useRef(layout)

  useLayoutEffect(() => {
    latest.current = props
    layoutRef.current = layout
  })

  useLayoutEffect(() => {
    const el = rootRef.current!
    const measure = () =>
      setBox((b) =>
        b.w === el.clientWidth && b.h === el.clientHeight ? b : { w: el.clientWidth, h: el.clientHeight },
      )
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // --- What is on screen ----------------------------------------------------

  const visibleRect = useCallback((sheetId: SheetId): Rect | null => {
    const el = rootRef.current
    const l = layoutRef.current
    const p = l.placed.find((q) => q.sheet.id === sheetId)
    if (!el || !p) return null
    const x1 = Math.max(el.scrollLeft, p.x)
    const y1 = Math.max(el.scrollTop, p.y)
    const x2 = Math.min(el.scrollLeft + el.clientWidth, p.x + p.w)
    const y2 = Math.min(el.scrollTop + el.clientHeight, p.y + p.h)
    if (x2 <= x1 || y2 <= y1) return null
    return [(x1 - p.x) / p.k - p.sheet.ml, (y1 - p.y) / p.k, (x2 - x1) / p.k, (y2 - y1) / p.k]
  }, [])

  const measureRange = useCallback(() => {
    const el = rootRef.current
    const { placed } = layoutRef.current
    if (!el || !placed.length) return
    const top = el.scrollTop
    const bottom = top + el.clientHeight
    let first = placed.findIndex((p) => p.y + p.h > top)
    if (first < 0) first = placed.length - 1
    let last = first
    while (last + 1 < placed.length && placed[last + 1]!.y < bottom) last++
    first = Math.max(0, first - 1)
    last = Math.min(placed.length - 1, last + 1)
    setRange((r) => (r[0] === first && r[1] === last ? r : [first, last]))
  }, [])

  const recordAnchor = useCallback(() => {
    const el = rootRef.current
    const { placed } = layoutRef.current
    if (!el || !placed.length) return
    const atX = el.clientWidth / 2
    const atY = Math.min(90, el.clientHeight / 4)
    const cy = el.scrollTop + atY
    const p = placed.find((q) => q.y + q.h + GAP > cy) ?? placed[placed.length - 1]!
    anchor.current = {
      sheetId: p.sheet.id,
      x: (el.scrollLeft + atX - p.x) / p.k - p.sheet.ml,
      y: (cy - p.y) / p.k,
      atX,
      atY,
    }
  }, [])

  const position = useCallback(() => {
    const el = rootRef.current
    const { placed } = layoutRef.current
    if (!el || !placed.length) return null
    const cy = el.scrollTop + Math.min(90, el.clientHeight / 4)
    const p = placed.find((q) => q.y + q.h + GAP > cy) ?? placed[placed.length - 1]!
    return { sheetId: p.sheet.id, offset: clamp((el.scrollTop - p.y) / p.h, 0, 1) }
  }, [])

  const scrollTo = useCallback((sheetId: SheetId, y = 0) => {
    const el = rootRef.current
    const l = layoutRef.current
    const p = l.placed.find((q) => q.sheet.id === sheetId)
    if (!el || !p) return
    // Show a little of what comes before the target, but stay on its page.
    el.scrollTop = p.y + Math.max(-PAD, y * p.k - el.clientHeight * 0.2)
  }, [])

  // Keep the same words under the reader's eyes when the window, zoom or margin changes.
  useLayoutEffect(() => {
    const el = rootRef.current!
    if (!box.w || !layout.placed.length) return
    contentRef.current!.style.transform = ''
    if (!started.current) {
      started.current = true
      const init = latest.current.initial
      const p = init && layout.placed.find((q) => q.sheet.id === init.sheetId)
      if (p) el.scrollTop = init.offset ? p.y + p.h * init.offset : p.y - PAD
      el.scrollLeft = pageLeft(p ?? layout.placed[0]!, el.clientWidth)
    } else {
      const a = pinned.current ?? anchor.current
      const p = a && layout.placed.find((q) => q.sheet.id === a.sheetId)
      if (a && p) {
        el.scrollTop = p.y + a.y * p.k - a.atY
        // These two fit the page itself; its writing space is a swipe to either side.
        const refit =
          (mode === 'paper' || mode === 'page') &&
          (lastMode.current !== mode || propsScale.current !== layout.scale)
        el.scrollLeft = refit ? pageLeft(p, el.clientWidth) : p.x + (a.x + p.sheet.ml) * p.k - a.atX
      }
    }
    pinned.current = null
    if (propsScale.current !== layout.scale || lastMode.current !== mode) {
      propsScale.current = layout.scale
      lastMode.current = mode
      latest.current.onScale?.(layout.scale, mode)
    }
    recordAnchor()
    measureRange()
  }, [layout, box, mode, measureRange, recordAnchor])

  useEffect(() => {
    const el = rootRef.current!
    let raf = 0
    let idle = 0
    const onScroll = () => {
      raf ||= requestAnimationFrame(() => {
        raf = 0
        recordAnchor()
        measureRange()
      })
      clearTimeout(idle)
      idle = window.setTimeout(() => {
        for (const p of painters.current.values()) p.settle()
        const pos = position()
        if (pos) latest.current.onPosition?.(pos)
      }, 160)
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      el.removeEventListener('scroll', onScroll)
      cancelAnimationFrame(raf)
      clearTimeout(idle)
    }
  }, [measureRange, position, recordAnchor])

  // --- Words for the text tool ----------------------------------------------

  const [first, last] = range
  useEffect(() => {
    if (tool !== 'words' || !pdf) return
    let stop = false
    void (async () => {
      for (const s of sheets.slice(first, last + 1)) {
        if (s.pageIndex === null || words.current.has(s.id)) continue
        const w = await pageWords(pdf, s.pageIndex).catch(() => [])
        if (stop) return
        words.current.set(s.id, w)
      }
    })()
    return () => {
      stop = true
    }
  }, [tool, pdf, sheets, first, last])

  // --- Zoom -----------------------------------------------------------------

  const pinch = useRef({ px: 0, py: 0, fx: 0, fy: 0, k: 1, sx: 0, sy: 0 })
  const zoomAround = useCallback(
    (clientX: number, clientY: number, contentX: number, contentY: number, k: number) => {
      const el = rootRef.current!
      const l = layoutRef.current
      const r = el.getBoundingClientRect()
      const p = l.placed.find((q) => contentY < q.y + q.h + GAP / 2) ?? l.placed[l.placed.length - 1]
      if (p)
        pinned.current = {
          sheetId: p.sheet.id,
          x: (contentX - p.x) / p.k - p.sheet.ml,
          y: (contentY - p.y) / p.k,
          atX: clientX - r.left,
          atY: clientY - r.top,
        }
      latest.current.onZoom('custom', clamp(l.scale * k, MIN_ZOOM, MAX_ZOOM))
    },
    [],
  )

  useEffect(() => {
    const root = rootRef.current!
    const host: PointerHost = {
      root,
      store,
      tool: () => latest.current.tool,
      settings: settings.get,
      sheetAt: (cx, cy): SheetHit | null => {
        const r = root.getBoundingClientRect()
        const l = layoutRef.current
        const x = cx - r.left + root.scrollLeft
        const y = cy - r.top + root.scrollTop
        const p = l.placed.find((q) => x >= q.x && x <= q.x + q.w && y >= q.y && y <= q.y + q.h)
        const el =
          p && root.querySelector<HTMLElement>(`[data-sheet="${CSS.escape(p.sheet.id)}"] .sheet-page`)
        if (!p || !el) return null
        return {
          sheetId: p.sheet.id,
          el,
          left: r.left + p.x + p.sheet.ml * p.k - root.scrollLeft,
          top: r.top + p.y - root.scrollTop,
          minX: -p.sheet.ml,
          maxX: p.sheet.w + p.sheet.mr,
          h: sheetH(p.sheet),
          scale: p.k,
        }
      },
      words: (id) => words.current.get(id) ?? null,
      selection: () => latest.current.selection,
      onSelection: (s) => latest.current.onSelection(s),
      onCropDraft: (id, r) => latest.current.onCropDraft?.(id, r),
      onCropDone: (id, r, poly) => latest.current.onCropDone?.(id, r, poly),
      onWords: (s, reason) => latest.current.onWords?.(s, reason),
      onText: (id, x, y, ex) => latest.current.onText(id, x, y, ex),
      onStart: () => latest.current.onStart?.(),
      pinch: {
        start: (x, y) => {
          const r = root.getBoundingClientRect()
          pinch.current = {
            px: x - r.left + root.scrollLeft,
            py: y - r.top + root.scrollTop,
            fx: x,
            fy: y,
            k: 1,
            sx: root.scrollLeft,
            sy: root.scrollTop,
          }
        },
        move: (x, y, factor) => {
          const g = pinch.current
          const r = root.getBoundingClientRect()
          const s = layoutRef.current.scale
          g.k = clamp(s * factor, MIN_ZOOM, MAX_ZOOM) / s
          g.fx = x
          g.fy = y
          if (g.k === 1) {
            root.scrollLeft = g.px - (x - r.left)
            root.scrollTop = g.py - (y - r.top)
            contentRef.current!.style.transform = ''
          } else {
            const tx = x - r.left + root.scrollLeft - g.px * g.k
            const ty = y - r.top + root.scrollTop - g.py * g.k
            contentRef.current!.style.transform = `translate(${tx}px, ${ty}px) scale(${g.k})`
          }
        },
        end: () => {
          const g = pinch.current
          if (g.k !== 1) zoomAround(g.fx, g.fy, g.px, g.py, g.k)
        },
      },
    }
    const controller = new PointerController(host)
    return () => controller.destroy()
  }, [store, zoomAround])

  useImperativeHandle(
    props.ref,
    () => ({
      scrollTo,
      position,
      zoomBy: (k) => {
        const el = rootRef.current!
        const r = el.getBoundingClientRect()
        const x = el.clientWidth / 2
        const y = el.clientHeight / 2
        zoomAround(r.left + x, r.top + y, el.scrollLeft + x, el.scrollTop + y, k)
      },
    }),
    [scrollTo, position, zoomAround],
  )

  return (
    <div
      ref={rootRef}
      className="scroller mat"
      data-tool={tool}
      role="region"
      aria-label={props.label}
      tabIndex={0}
    >
      <div
        ref={contentRef}
        className="scroller-content"
        style={{ width: layout.width, height: layout.height }}
      >
        {box.w > 0 &&
          layout.placed.slice(first, last + 1).map((p) => (
            <SheetView
              key={p.sheet.id}
              placed={p}
              scale={p.k}
              store={store}
              pdf={pdf}
              imageUrl={imageUrl}
              text={tool === 'read'}
              visibleRect={visibleRect}
              painters={painters.current}
            >
              {overlay?.(p.sheet, p.k)}
            </SheetView>
          ))}
      </div>
    </div>
  )
}

interface SheetViewProps {
  placed: Placed
  scale: number
  store: AnnotStore
  pdf: PDFDocumentProxy | null
  imageUrl: string | null
  text: boolean
  visibleRect: (id: SheetId) => Rect | null
  painters: Map<SheetId, SheetPainter>
  children?: ReactNode
}

const SheetView = memo(function SheetView(props: SheetViewProps) {
  const { placed, scale, store, pdf, imageUrl, text, visibleRect, painters, children } = props
  const { sheet } = placed
  const layerRef = useRef<HTMLDivElement>(null)
  const painter = useRef<SheetPainter | null>(null)
  const [drawn, setDrawn] = useState(false)
  const sheetRef = useRef(sheet)
  const { w, h, ml, mr, mb, paper, id, kind } = sheet

  useEffect(() => {
    sheetRef.current = sheet
  })

  useEffect(() => {
    const p = new SheetPainter(
      layerRef.current!,
      sheetRef.current,
      store,
      pdf,
      imageUrl,
      () => visibleRect(id),
      () => setDrawn(true),
    )
    painter.current = p
    painters.set(id, p)
    return () => {
      p.destroy()
      painters.delete(id)
      painter.current = null
      setDrawn(false)
    }
  }, [id, store, pdf, imageUrl, visibleRect, painters])

  useEffect(() => {
    painter.current?.setSheet(sheetRef.current)
  }, [w, h, ml, mr, mb, paper, store, pdf, imageUrl])
  useEffect(() => {
    painter.current?.setScale(scale)
  }, [scale, store, pdf, imageUrl])
  useEffect(() => {
    painter.current?.setText(text)
  }, [text, store, pdf, imageUrl])

  return (
    <div
      className={`sheet sheet-${kind}`}
      data-sheet={id}
      style={{ left: placed.x, top: placed.y, width: placed.w, height: placed.h }}
      role="group"
      aria-label={kind === 'pdf' ? `Page ${sheet.label}` : kind === 'note' ? sheet.label : 'Crop'}
    >
      {ml > 0 && <div className="sheet-margin sheet-margin-left" style={{ width: ml * scale }} />}
      {mr > 0 && (
        <div
          className="sheet-margin sheet-margin-right"
          style={{ left: (ml + w) * scale, width: mr * scale }}
        />
      )}
      {mb > 0 && (
        <div className="sheet-margin sheet-margin-below" style={{ top: h * scale, height: mb * scale }} />
      )}
      <div className="sheet-layers">
        <div
          ref={layerRef}
          className="sheet-page"
          style={{ left: ml * scale, width: w * scale, height: h * scale }}
        />
      </div>
      {!drawn && kind === 'pdf' && <span className="sheet-wait">{sheet.label}</span>}
      <div className="sheet-over" style={{ left: ml * scale }}>
        {children}
      </div>
    </div>
  )
})
