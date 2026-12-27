import { ChevronDown, ChevronUp, Search, Trash2, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { AnnotStore } from '../lib/annotStore'
import { db } from '../lib/db'
import { annotBounds, drawAnnots } from '../lib/ink'
import {
  getOutline,
  pageWords,
  releaseCanvas,
  renderPage,
  resolveDest,
  type OutlineNode,
  type PDFDocumentProxy,
} from '../lib/pdf'
import { save } from '../lib/saveStatus'
import { noteChange } from '../lib/settings'
import { drawPaper, usedSpace, type SheetInfo } from '../lib/sheets'
import { findInWords } from '../lib/text'
import {
  pdfSheetId,
  type Annot,
  type BookmarkRec,
  type DocRec,
  type Id,
  type Rect,
  type SheetId,
  type SnippetRec,
} from '../lib/types'
import { SnippetCard } from './SnippetCard'
import { useStoreVersion } from './Toolbar'
import { Button, IconButton } from './ui'

export type PanelTab = 'pages' | 'contents' | 'find' | 'marks' | 'snippets'
const TABS: { id: PanelTab; label: string }[] = [
  { id: 'pages', label: 'Pages' },
  { id: 'contents', label: 'Contents' },
  { id: 'find', label: 'Find' },
  { id: 'marks', label: 'Marks' },
  { id: 'snippets', label: 'Snippets' },
]

interface Props {
  tab: PanelTab
  onTab: (t: PanelTab) => void
  docked: boolean
  doc: DocRec
  pdf: PDFDocumentProxy
  store: AnnotStore
  sheets: SheetInfo[]
  currentId: SheetId
  bookmarks: BookmarkRec[]
  snippets: SnippetRec[]
  onGo: (id: SheetId, y?: number) => void
  onFound: (f: { sheetId: SheetId; rects: Rect[] } | null) => void
  onOpenSnippet: (id: Id) => void
  onClose: () => void
}

export function SidePanel(p: Props) {
  return (
    <aside className={`side-panel ${p.docked ? 'docked' : 'floating'}`} aria-label="Side panel">
      <div className="side-head">
        <div className="side-tabs" role="tablist">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={p.tab === t.id}
              onClick={() => p.onTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>
        <IconButton label="Close panel" onClick={p.onClose}>
          <X />
        </IconButton>
      </div>
      <div className="side-body">
        {p.tab === 'pages' && <Pages {...p} />}
        {p.tab === 'contents' && <Contents {...p} />}
        {p.tab === 'find' && <Find {...p} />}
        {p.tab === 'marks' && <Marks {...p} />}
        {p.tab === 'snippets' && (
          <div className="side-list">
            {p.snippets.length === 0 && (
              <p className="muted">Crops and passages you ask about are kept here.</p>
            )}
            {p.snippets
              .slice()
              .sort((a, b) => (a.page ?? 0) - (b.page ?? 0) || a.createdAt - b.createdAt)
              .map((s) => (
                <SnippetCard key={s.id} snippet={s} onOpen={() => p.onOpenSnippet(s.id)} />
              ))}
          </div>
        )}
      </div>
    </aside>
  )
}

function Pages({ sheets, pdf, store, currentId, bookmarks, onGo }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    ref.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'center' })
    // Only when the panel opens; following every scroll would be distracting.
  }, [])
  return (
    <div className="thumbs" ref={ref}>
      {sheets.map((s) => (
        <button
          key={s.id}
          type="button"
          className="thumb"
          aria-current={s.id === currentId ? 'page' : undefined}
          aria-label={s.kind === 'pdf' ? `Page ${s.label}` : s.label}
          onClick={() => onGo(s.id)}
        >
          <Thumb sheet={s} pdf={pdf} store={store} />
          <span>
            {s.kind === 'pdf' ? s.label : 'Notes'}
            {bookmarks.some((b) => b.sheetId === s.id) && (
              <i className="thumb-mark" aria-label="Bookmarked" />
            )}
          </span>
        </button>
      ))}
    </div>
  )
}

function Thumb({ sheet, pdf, store }: { sheet: SheetInfo; pdf: PDFDocumentProxy; store: AnnotStore }) {
  const ref = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(false)
  // Only space that has notes in it is shown, so that the page stays large enough to recognise.
  const [{ left, right }] = useState(() => usedSpace(sheet, store.sheet(sheet.id)))
  const width = left + sheet.w + right
  useEffect(() => {
    const io = new IntersectionObserver((e) => setNear(e.some((x) => x.isIntersecting)), {
      rootMargin: '300px',
    })
    io.observe(ref.current!)
    return () => io.disconnect()
  }, [])
  useEffect(() => {
    if (!near) return
    const host = ref.current!
    const scale = 240 / width
    let gone = false
    let shown: HTMLCanvasElement | null = null
    const job = sheet.kind === 'pdf' ? renderPage(pdf, sheet.pageIndex!, scale, undefined, () => 2) : null
    void (async () => {
      const page = job ? await job.promise.catch(() => null) : null
      if (gone || (job && !page)) return releaseCanvas(page)
      const c = document.createElement('canvas')
      c.width = Math.round(width * scale)
      c.height = Math.round(sheet.h * scale)
      const ctx = c.getContext('2d')!
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, c.width, c.height)
      if (page) ctx.drawImage(page, Math.round(left * scale), 0)
      releaseCanvas(page)
      ctx.setTransform(scale, 0, 0, scale, left * scale, 0)
      if (sheet.kind === 'note') drawPaper(ctx, sheet.paper, sheet.w, sheet.h)
      drawAnnots(ctx, store.sheet(sheet.id))
      host.replaceChildren(c)
      shown = c
    })()
    return () => {
      gone = true
      job?.cancel()
      shown?.remove()
      releaseCanvas(shown)
    }
  }, [near, sheet, pdf, store, left, width])
  return <div ref={ref} className="thumb-page" style={{ aspectRatio: `${width} / ${sheet.h}` }} />
}

function Contents({ pdf, bookmarks, sheets, onGo }: Props) {
  const [outline, setOutline] = useState<OutlineNode[] | null>(null)
  useEffect(() => {
    let gone = false
    void getOutline(pdf)
      .then((o) => {
        if (!gone) setOutline(o)
      })
      .catch(() => {
        if (!gone) setOutline([])
      })
    return () => {
      gone = true
    }
  }, [pdf])
  const order = new Map(sheets.map((s, i) => [s.id, i]))
  const sorted = bookmarks.slice().sort((a, b) => (order.get(a.sheetId) ?? 0) - (order.get(b.sheetId) ?? 0))
  const go = (n: OutlineNode) => {
    void resolveDest(pdf, n.dest).then((t) => t && onGo(pdfSheetId(t.pageIndex), t.y))
  }
  return (
    <div className="side-list">
      <h3>Bookmarks</h3>
      {sorted.length === 0 && <p className="muted">Bookmark a page to find it here.</p>}
      {sorted.map((b) => (
        <BookmarkRow key={b.id} mark={b} onGo={() => onGo(b.sheetId)} />
      ))}
      <h3>Contents of the paper</h3>
      {outline?.length === 0 && <p className="muted">This PDF has no table of contents.</p>}
      {outline && <Outline nodes={outline} onPick={go} />}
    </div>
  )
}

function BookmarkRow({ mark, onGo }: { mark: BookmarkRec; onGo: () => void }) {
  const [label, setLabel] = useState(mark.label)
  const put = (p: Partial<BookmarkRec>) =>
    void save(() => db.bookmarks.put({ ...mark, ...p, updatedAt: Date.now() }))
      .then(noteChange)
      .catch(() => undefined)
  return (
    <div className="bookmark-row">
      <Button kind="quiet" onClick={onGo}>
        Go
      </Button>
      <input
        aria-label="Bookmark name"
        value={label}
        onChange={(e) => setLabel(e.target.value)}
        onBlur={() => label.trim() && label !== mark.label && put({ label: label.trim() })}
      />
      <IconButton label="Remove bookmark" onClick={() => put({ deleted: 1 })}>
        <Trash2 />
      </IconButton>
    </div>
  )
}

function Outline({ nodes, onPick }: { nodes: OutlineNode[]; onPick: (n: OutlineNode) => void }) {
  return (
    <ul className="outline">
      {nodes.map((n, i) => (
        <li key={i}>
          <button type="button" onClick={() => onPick(n)}>
            {n.title}
          </button>
          {n.items.length > 0 && <Outline nodes={n.items} onPick={onPick} />}
        </li>
      ))}
    </ul>
  )
}

interface Hit {
  sheetId: SheetId
  page: number
  rects: Rect[]
  context: string
}

function Find({ pdf, onFound }: Props) {
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<Hit[]>([])
  const [at, setAt] = useState(-1)
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle')
  const found = useRef(onFound)
  useEffect(() => {
    found.current = onFound
  })

  useEffect(() => {
    const q = query.trim()
    if (q.length < 2) return
    let stop = false
    const t = setTimeout(() => {
      void (async () => {
        const all: Hit[] = []
        for (let i = 0; i < pdf.numPages && !stop && all.length < 500; i++) {
          const words = await pageWords(pdf, i).catch(() => [])
          for (const h of findInWords(words, q)) all.push({ sheetId: pdfSheetId(i), page: i + 1, ...h })
          if (!stop && (i % 10 === 9 || i === pdf.numPages - 1)) setHits(all.slice())
        }
        if (!stop) setState('done')
      })()
    }, 220)
    return () => {
      stop = true
      clearTimeout(t)
    }
  }, [query, pdf])

  const pick = (i: number) => {
    const h = hits[i]
    if (!h) return
    setAt(i)
    found.current({ sheetId: h.sheetId, rects: h.rects })
  }
  return (
    <div className="find">
      <form
        className="find-row"
        onSubmit={(e) => {
          e.preventDefault()
          pick((at + 1) % Math.max(1, hits.length))
        }}
      >
        <label className="search">
          <Search />
          <input
            autoFocus
            type="search"
            aria-label="Find in this paper"
            placeholder="Find in this paper"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setHits([])
              setAt(-1)
              setState(e.target.value.trim().length < 2 ? 'idle' : 'busy')
              found.current(null)
            }}
          />
        </label>
        <IconButton
          label="Previous"
          disabled={!hits.length}
          onClick={() => pick((at - 1 + hits.length) % hits.length)}
        >
          <ChevronUp />
        </IconButton>
        <IconButton label="Next" type="submit" disabled={!hits.length}>
          <ChevronDown />
        </IconButton>
      </form>
      <p className="muted" role="status">
        {state === 'busy' && !hits.length && 'Searching'}
        {state === 'done' && !hits.length && 'No matches. Scanned pages have no text to search.'}
        {hits.length > 0 &&
          `${at >= 0 ? `${at + 1} of ` : ''}${hits.length}${hits.length >= 500 ? '+' : ''} ${hits.length === 1 ? 'match' : 'matches'}`}
      </p>
      <div className="side-list">
        {hits.slice(0, 200).map((h, i) => (
          <button key={i} type="button" className="find-hit" aria-current={i === at} onClick={() => pick(i)}>
            <b>{h.page}</b>
            <span>{h.context}</span>
          </button>
        ))}
      </div>
    </div>
  )
}

const TYPE_NAMES: Record<Annot['type'], string> = {
  pen: 'Handwriting',
  highlighter: 'Highlighter',
  highlight: 'Highlight',
  underline: 'Underline',
  strike: 'Strikethrough',
  line: 'Line',
  arrow: 'Arrow',
  rect: 'Rectangle',
  ellipse: 'Circle',
  text: 'Typed note',
}

function Marks({ store, sheets, onGo }: Props) {
  useStoreVersion(store)
  const version = store.version
  const groups = useMemo(() => {
    void version
    return sheets
      .map((s) => {
        const all = store.sheet(s.id).slice()
        const items: { key: string; label: string; detail: string; color: string; y: number }[] = []
        for (const a of all) {
          const y = annotBounds(a)[1]
          const prev = items[items.length - 1]
          // Handwriting is many strokes; list it as one entry per spot.
          if (a.type === 'pen' && prev?.label === TYPE_NAMES.pen && Math.abs(prev.y - y) < 60) continue
          const detail = a.type === 'text' || 'rects' in a ? a.text : ''
          items.push({ key: a.id, label: TYPE_NAMES[a.type], detail, color: a.color, y })
        }
        return { sheet: s, items: items.sort((a, b) => a.y - b.y) }
      })
      .filter((g) => g.items.length)
  }, [store, sheets, version])
  return (
    <div className="side-list">
      {groups.length === 0 && (
        <p className="muted">Highlights, handwriting and notes you add are listed here.</p>
      )}
      {groups.map(({ sheet, items }) => (
        <section key={sheet.id}>
          <h3>{sheet.kind === 'pdf' ? `Page ${sheet.label}` : sheet.label}</h3>
          {items.map((m) => (
            <button key={m.key} type="button" className="mark-row" onClick={() => onGo(sheet.id, m.y)}>
              <i style={{ background: m.color }} />
              <span>{m.detail || m.label}</span>
            </button>
          ))}
        </section>
      ))}
    </div>
  )
}
