import { Copy, Trash2 } from 'lucide-react'
import { useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import type { AnnotStore } from '../lib/annotStore'
import { clamp, isMovable, unionRects } from '../lib/geometry'
import { annotBounds, LINE_HEIGHT, TEXT_FONT } from '../lib/ink'
import { COLORS } from '../lib/settings'
import { sheetH, sheetW, type SheetInfo } from '../lib/sheets'
import { uid, type Annot, type Id, type Rect, type TextAnnot } from '../lib/types'
import { Swatch, useStoreVersion } from './Toolbar'
import { IconButton } from './ui'

export interface TextDraft {
  sheetId: string
  x: number
  y: number
  existing: TextAnnot | null
}

/** A text box being typed. It looks the same as the finished note. */
export function TextEditor(props: {
  draft: TextDraft
  sheet: SheetInfo
  scale: number
  color: string
  size: number
  store: AnnotStore
  onDone: () => void
}) {
  const { draft, sheet, scale, store, onDone } = props
  const ex = draft.existing
  const ref = useRef<HTMLTextAreaElement>(null)
  const [text, setText] = useState(ex?.text ?? '')
  const size = ex?.size ?? props.size
  const color = ex?.color ?? props.color
  const right = sheet.w + sheet.mr
  const x = ex?.x ?? clamp(draft.x, -sheet.ml, Math.max(-sheet.ml, right - 60))
  const y = ex?.y ?? clamp(draft.y - size * 0.6, 0, sheetH(sheet) - size)
  // A note that starts in the left space stays there and does not run over the page.
  const room = x < -64 ? -x - 6 : right - x - 4
  const w = ex?.w ?? Math.min(Math.max(150, size * 14), room)
  const finished = useRef(false)

  // Safari opens the keyboard only if the box is focused during the tap itself.
  useLayoutEffect(() => {
    ref.current?.focus({ preventScroll: true })
  }, [])
  useLayoutEffect(() => {
    const el = ref.current!
    el.style.height = '0'
    el.style.height = `${Math.max(el.scrollHeight, size * LINE_HEIGHT * scale)}px`
  }, [text, scale, size])

  const finish = () => {
    if (finished.current) return
    finished.current = true
    const value = text.trimEnd()
    if (ex) {
      if (!value.trim()) store.apply([{ before: ex, after: null }])
      else if (value !== ex.text) store.apply([{ before: ex, after: { ...ex, text: value } }])
    } else if (value.trim()) {
      const now = Date.now()
      store.apply([
        {
          before: null,
          after: {
            id: uid(),
            ownerId: store.ownerId,
            sheetId: draft.sheetId,
            type: 'text',
            color,
            createdAt: now,
            updatedAt: now,
            x,
            y,
            w,
            text: value,
            size,
          },
        },
      ])
    }
    onDone()
  }

  return (
    <textarea
      ref={ref}
      data-ui
      className="text-editor"
      aria-label="Typed note"
      placeholder="Type here"
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={finish}
      onKeyDown={(e) => {
        if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) e.currentTarget.blur()
      }}
      style={{
        left: x * scale,
        top: y * scale,
        width: w * scale,
        fontSize: size * scale,
        lineHeight: LINE_HEIGHT,
        fontFamily: TEXT_FONT,
        color,
      }}
    />
  )
}

/** Outline, handle and actions for the marks that are selected. */
export function SelectionBox(props: {
  ids: Id[]
  sheet: SheetInfo
  scale: number
  store: AnnotStore
  onSelect: (ids: Id[] | null) => void
  onEditText: (a: TextAnnot) => void
}) {
  const { ids, sheet, scale, store, onSelect, onEditText } = props
  useStoreVersion(store)
  const annots = ids.map((id) => store.get(id)).filter((a): a is Annot => !!a)
  const box = unionRects(annots.map(annotBounds))
  if (!box) return null
  const [x, y, w, h] = box
  const movable = annots.every(isMovable)
  const above = y * scale > 64
  const one = annots.length === 1 ? annots[0]! : null
  const change = (fn: (a: Annot) => Annot) => store.apply(annots.map((a) => ({ before: a, after: fn(a) })))
  return (
    <>
      <div
        className="sel-box"
        style={{ left: x * scale - 5, top: y * scale - 5, width: w * scale + 10, height: h * scale + 10 }}
      >
        {movable && <i className="sel-handle" />}
      </div>
      <div
        className="float-bar"
        data-ui
        style={{
          left: clamp(
            x * scale + (w * scale) / 2,
            150 - sheet.ml * scale,
            Math.max(150 - sheet.ml * scale, (sheet.w + sheet.mr) * scale - 150),
          ),
          top: above ? y * scale - 62 : (y + h) * scale + 14,
        }}
      >
        {COLORS.map((c) => (
          <Swatch
            key={c.hex}
            hex={c.hex}
            name={c.name}
            on={annots.every((a) => a.color === c.hex)}
            pick={(color) => change((a) => ({ ...a, color }))}
          />
        ))}
        {one?.type === 'text' && (
          <button type="button" className="float-text" onClick={() => onEditText(one)}>
            Edit
          </button>
        )}
        {movable && (
          <IconButton
            label="Duplicate"
            onClick={() => {
              const now = Date.now()
              const copies = annots.map((a, i) => ({ ...shift(a, 14), id: uid(), createdAt: now + i }))
              store.apply(copies.map((after) => ({ before: null, after })))
              onSelect(copies.map((c) => c.id))
            }}
          >
            <Copy />
          </IconButton>
        )}
        <IconButton
          label="Delete"
          onClick={() => {
            store.apply(annots.map((a) => ({ before: a, after: null })))
            onSelect(null)
          }}
        >
          <Trash2 />
        </IconButton>
      </div>
    </>
  )
}

function shift(a: Annot, d: number): Annot {
  if (a.type === 'pen' || a.type === 'highlighter')
    return { ...a, pts: a.pts.map((v, i) => (i % 3 === 2 ? v : v + d)) }
  if (a.type === 'line' || a.type === 'arrow')
    return { ...a, x1: a.x1 + d, y1: a.y1 + d, x2: a.x2 + d, y2: a.y2 + d }
  if ('x' in a) return { ...a, x: a.x + d, y: a.y + d }
  return a
}

const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const

/** The crop box, with edges that can still be adjusted. */
export function CropBox(props: {
  rect: Rect
  lasso: [number, number][] | null
  sheet: SheetInfo
  scale: number
  adjustable: boolean
  onChange: (r: Rect) => void
}) {
  const { rect, lasso, sheet, scale, adjustable, onChange } = props
  const [x, y, w, h] = rect
  const drag = useRef<{ id: number; sx: number; sy: number; rect: Rect } | null>(null)
  if (w * scale < 2 || h * scale < 2) return null
  const down = (e: ReactPointerEvent) => {
    e.preventDefault()
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { id: e.pointerId, sx: e.clientX, sy: e.clientY, rect }
  }
  const move = (e: ReactPointerEvent, handle: string) => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    const dx = (e.clientX - d.sx) / scale
    const dy = (e.clientY - d.sy) / scale
    let [x1, y1] = d.rect
    let x2 = x1 + d.rect[2]
    let y2 = y1 + d.rect[3]
    const min = 14 / scale
    if (handle.includes('w')) x1 = clamp(x1 + dx, -sheet.ml, x2 - min)
    if (handle.includes('e')) x2 = clamp(x2 + dx, x1 + min, sheet.w + sheet.mr)
    if (handle.includes('n')) y1 = clamp(y1 + dy, 0, y2 - min)
    if (handle.includes('s')) y2 = clamp(y2 + dy, y1 + min, sheetH(sheet))
    onChange([x1, y1, x2 - x1, y2 - y1])
  }
  const up = () => {
    drag.current = null
  }
  const edge = sheet.ml * scale
  const W = sheetW(sheet) * scale
  const H = sheetH(sheet) * scale
  return (
    <>
      <svg
        className="crop-shade"
        style={{ left: -edge, width: W, height: H }}
        viewBox={`${-edge} 0 ${W} ${H}`}
        aria-hidden
      >
        <path
          fillRule="evenodd"
          d={`M${-edge} 0H${W - edge}V${H}H${-edge}Z ${
            lasso
              ? `M${lasso.map(([a, b]) => `${a * scale} ${b * scale}`).join('L')}Z`
              : `M${x * scale} ${y * scale}h${w * scale}v${h * scale}h${-w * scale}Z`
          }`}
        />
      </svg>
      <div
        className={`crop-box ${lasso ? 'crop-lasso' : ''}`}
        style={{ left: x * scale, top: y * scale, width: w * scale, height: h * scale }}
      >
        {adjustable &&
          !lasso &&
          HANDLES.map((k) => (
            <i
              key={k}
              data-ui
              className={`crop-handle crop-${k}`}
              onPointerDown={down}
              onPointerMove={(e) => move(e, k)}
              onPointerUp={up}
              onPointerCancel={up}
            />
          ))}
      </div>
    </>
  )
}
