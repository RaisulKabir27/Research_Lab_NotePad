import {
  BookOpen,
  Bookmark,
  BookmarkCheck,
  ChevronLeft,
  Copy,
  Ellipsis,
  FileDown,
  FileText,
  FoldHorizontal,
  HardDriveDownload,
  Highlighter,
  Info,
  Maximize2,
  MessageCircleQuestionMark,
  Minimize2,
  Minus,
  NotebookPen,
  PanelRight,
  PanelRightOpen,
  Plus,
  Search,
  Strikethrough,
  Trash2,
  Underline,
  Undo2,
  UnfoldHorizontal,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnnotStore } from '../lib/annotStore'
import { canvasBlob, createCrop, cropResolution, renderRegion } from '../lib/crop'
import { db } from '../lib/db'
import { rectsOverlap, round2 } from '../lib/geometry'
import { annotBounds, drawAnnots } from '../lib/ink'
import { addCover, importPdf, indexText, patchDoc } from '../lib/library'
import {
  openPdf,
  pageLinks,
  pageWords,
  PdfError,
  resolveDest,
  type PageLink,
  type PDFDocumentProxy,
} from '../lib/pdf'
import type { Tool, WordSelection } from '../lib/pointer'
import { save } from '../lib/saveStatus'
import { noteChange, settings, updateSettings, useSettings } from '../lib/settings'
import { copyImage, copyText } from '../lib/share'
import { buildSheets, type SheetInfo } from '../lib/sheets'
import { putSnippet } from '../lib/snippets'
import { joinWords, lineRects } from '../lib/text'
import {
  pageIndexOf,
  pdfSheetId,
  uid,
  type DocRec,
  type Id,
  type NotePaper,
  type NoteSheetRec,
  type Rect,
  type SheetId,
  type SnippetRec,
  type SpaceSide,
  type TextMarkAnnot,
  type ZoomMode,
} from '../lib/types'
import { ExportDialog } from './ExportDialog'
import { PaperDialog } from './PaperDialog'
import { SaveBadge } from './SaveBadge'
import { CropBox, SelectionBox, TextEditor, type TextDraft } from './SheetOverlays'
import { SheetScroller, type ScrollerHandle } from './SheetScroller'
import { SidePanel, type PanelTab } from './SidePanel'
import { SnippetWorkspace } from './SnippetWorkspace'
import { isDrawTool, StyleStrip, Toolbar } from './Toolbar'
import {
  Button,
  confirmAction,
  Dialog,
  IconButton,
  MenuItem,
  Popover,
  Segmented,
  toast,
  useLive,
  useMedia,
} from './ui'
import { BackupDialog } from './BackupDialog'

interface Passage extends WordSelection {
  from: 'tool' | 'browser'
}
interface CropState {
  sheetId: SheetId
  rect: Rect
  lasso: [number, number][] | null
  done: boolean
}
interface Place {
  sheetId: SheetId
  y: number
}

const EMPTY_NOTES: NoteSheetRec[] = []

/** In a wide window "auto" shows the space, and still fits the page when the window gets narrow later. */
const showSpace = (): ZoomMode => (window.innerWidth >= 780 ? 'auto' : 'sheet')

export function Reader({
  docId,
  startAt,
  onExit,
}: {
  docId: Id
  startAt: number | null
  onExit: () => void
}) {
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null)
  const [store, setStore] = useState<AnnotStore | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [missing, setMissing] = useState(false)
  const [first, setFirst] = useState<DocRec | null>(null)
  const [reload, setReload] = useState(0)

  useEffect(() => {
    let gone = false
    let opened: PDFDocumentProxy | null = null
    void (async () => {
      try {
        const [doc, file, marks] = await Promise.all([
          db.docs.get(docId),
          db.files.get(docId),
          AnnotStore.load(docId),
        ])
        if (gone) return
        if (!doc || doc.deleted) return setProblem('This paper is no longer in your library.')
        if (!file) {
          setFirst(doc)
          return setMissing(true)
        }
        opened = await openPdf(file.data)
        if (gone) return void opened.loadingTask.destroy()
        setMissing(false)
        setFirst(doc)
        setStore(marks)
        setPdf(opened)
        void patchDoc(
          docId,
          {
            openedAt: Date.now(),
            space: doc.space ?? settings.get().defaultSpace,
            ...(doc.status === 'to-read' ? { status: 'reading' as const } : {}),
          },
          doc.status === 'to-read',
        ).catch(() => undefined)
        void indexText(doc, opened, () => gone)
        void addCover(docId, opened)
      } catch (e) {
        if (!gone)
          setProblem(
            e instanceof PdfError
              ? e.message
              : 'This paper could not be opened. Close the app fully and try again.',
          )
      }
    })()
    return () => {
      gone = true
      void opened?.loadingTask.destroy()
    }
  }, [docId, reload])

  if (problem || missing)
    return (
      <div className="reader-message">
        <h1>{first?.title ?? 'Paper'}</h1>
        <p>
          {problem ??
            'The marks and notes for this paper are here, but its PDF is not on this device. Choose the same PDF file to continue.'}
        </p>
        <div className="row">
          {missing && !problem && (
            <label className="btn btn-primary">
              <span>Choose PDF</span>
              <input
                type="file"
                accept="application/pdf,.pdf"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  e.target.value = ''
                  if (!f) return
                  void importPdf(f)
                    .then((r) => {
                      if (r.doc.id === docId) setReload((n) => n + 1)
                      else toast('That is a different PDF. It was added to your library as a separate paper.')
                    })
                    .catch((err: unknown) =>
                      toast(err instanceof PdfError ? err.message : 'That file could not be read.'),
                    )
                }}
              />
            </label>
          )}
          <Button onClick={onExit}>Back to library</Button>
        </div>
      </div>
    )
  if (!pdf || !store || !first)
    return (
      <div className="reader-message" aria-busy="true">
        <p>Opening</p>
      </div>
    )
  return <OpenPaper key={docId} first={first} pdf={pdf} store={store} startAt={startAt} onExit={onExit} />
}

interface OpenPaperProps {
  first: DocRec
  pdf: PDFDocumentProxy
  store: AnnotStore
  startAt: number | null
  onExit: () => void
}

function OpenPaper({ first, pdf, store, startAt, onExit }: OpenPaperProps) {
  const docId = first.id
  const doc = useLive(() => db.docs.get(docId).then((d) => d ?? first), [docId]) ?? first
  const notes = useLive(() => db.sheets.where('docId').equals(docId).toArray(), [docId])
  const bookmarks =
    useLive(
      () =>
        db.bookmarks
          .where('docId')
          .equals(docId)
          .filter((b) => !b.deleted)
          .toArray(),
      [docId],
    ) ?? []
  const snippets =
    useLive(
      () =>
        db.snippets
          .where('docId')
          .equals(docId)
          .filter((x) => !x.deleted)
          .toArray(),
      [docId],
    ) ?? []

  const s = useSettings()
  const scroller = useRef<ScrollerHandle>(null)
  const [tool, setTool] = useState<Tool>('read')
  const [zoom, setZoom] = useState<{ mode: ZoomMode; zoom: number }>({
    // A paper last opened before there was writing space on both sides starts by showing it.
    mode: first.space === undefined ? 'auto' : (first.position?.zoomMode ?? 'auto'),
    zoom: first.position?.zoom ?? 1,
  })
  const [{ scale, fit }, setScale] = useState<{ scale: number; fit: ZoomMode }>({ scale: 1, fit: 'paper' })
  const [here, setHere] = useState<{ sheetId: SheetId; offset: number } | null>(
    startAt !== null ? { sheetId: pdfSheetId(startAt), offset: 0 } : first.position,
  )
  const [selection, setSelection] = useState<{ sheetId: SheetId; ids: Id[] } | null>(null)
  const [draft, setDraft] = useState<TextDraft | null>(null)
  const [crop, setCrop] = useState<CropState | null>(null)
  const [cropBusy, setCropBusy] = useState(false)
  const [passage, setPassage] = useState<Passage | null>(null)
  const [panel, setPanel] = useState<PanelTab | null>(null)
  const [lastPanel, setLastPanel] = useState<PanelTab>('pages')
  const [focus, setFocus] = useState(false)
  const [dialog, setDialog] = useState<'export' | 'paper' | 'backup' | 'note' | null>(null)
  const [openSnippet, setOpenSnippet] = useState<{ id: Id; tab?: 'ask' | 'answer'; fresh?: boolean } | null>(
    null,
  )
  const [back, setBack] = useState<Place | null>(null)
  const [found, setFound] = useState<{ sheetId: SheetId; rects: Rect[] } | null>(null)
  const [initial] = useState(here)

  const wideRail = useMedia('(min-width: 820px) and (min-height: 600px)')
  const dockPanel = useMedia('(min-width: 1000px)')

  const pageSizes = first.pageSizes
  const space = doc.space ?? s.defaultSpace
  const sheets = useMemo(
    () =>
      buildSheets({ pageSizes }, notes ?? EMPTY_NOTES, { side: space, width: s.marginWidth }, (id) =>
        store.sheet(id),
      ),
    [pageSizes, notes, space, s.marginWidth, store],
  )
  const sheetById = useMemo(() => new Map(sheets.map((x) => [x.id, x])), [sheets])
  const current = (here && sheetById.get(here.sheetId)) ?? sheets[0]!
  const currentPage = useMemo(() => {
    let page = 0
    for (const x of sheets) {
      if (x.pageIndex !== null) page = x.pageIndex
      if (x.id === current.id) break
    }
    return page
  }, [sheets, current])

  useEffect(() => store.subscribe(noteChange), [store])

  // --- Reading position -----------------------------------------------------

  const zoomRef = useRef(zoom)
  useEffect(() => {
    zoomRef.current = zoom
  })
  const savePosition = useCallback(
    (p: { sheetId: SheetId; offset: number }) => {
      setHere(p)
      void save(() =>
        db.docs.update(docId, {
          position: {
            ...p,
            offset: round2(p.offset),
            zoomMode: zoomRef.current.mode,
            zoom: zoomRef.current.zoom,
            at: Date.now(),
          },
        }),
      ).catch(() => undefined)
    },
    [docId],
  )
  useEffect(() => {
    const p = scroller.current?.position()
    if (p) savePosition(p)
  }, [zoom, savePosition])

  const goTo = useCallback(
    (sheetId: SheetId, y = 0, remember = true) => {
      const from = scroller.current?.position()
      if (remember && from && from.sheetId !== sheetId) {
        const f = sheetById.get(from.sheetId)
        setBack({ sheetId: from.sheetId, y: f ? from.offset * f.h : 0 })
      }
      scroller.current?.scrollTo(sheetId, y)
    },
    [sheetById],
  )

  // --- Tools ----------------------------------------------------------------

  const pickTool = useCallback((t: Tool) => {
    setTool(t)
    setSelection(null)
    setCrop(null)
    setPassage(null)
    setFound(null)
  }, [])

  const reveal = useCallback((sheetId: SheetId | null) => {
    setSelection(null)
    if (sheetId && scroller.current?.position()?.sheetId !== sheetId) {
      const visible = document.querySelector(`[data-sheet="${CSS.escape(sheetId)}"]`)?.getBoundingClientRect()
      if (!visible || visible.bottom < 60 || visible.top > window.innerHeight - 60)
        scroller.current?.scrollTo(sheetId)
    }
  }, [])
  const undo = useCallback(() => reveal(store.undo()), [store, reveal])
  const redo = useCallback(() => reveal(store.redo()), [store, reveal])

  const overlayOpen = openSnippet !== null || dialog !== null
  useEffect(() => {
    if (overlayOpen) return
    const key = (e: KeyboardEvent) => {
      if ((e.target as Element).closest?.('input, textarea, dialog, select')) return
      const mod = e.metaKey || e.ctrlKey
      const k = e.key.toLowerCase()
      if (mod && k === 'z') {
        e.preventDefault()
        if (e.shiftKey) redo()
        else undo()
      } else if (mod && k === 'y') {
        e.preventDefault()
        redo()
      } else if (mod && k === 'f') {
        e.preventDefault()
        setPanel('find')
      } else if (mod && (k === '=' || k === '+')) {
        e.preventDefault()
        scroller.current?.zoomBy(1.2)
      } else if (mod && k === '-') {
        e.preventDefault()
        scroller.current?.zoomBy(1 / 1.2)
      } else if (e.key === 'Escape') {
        if (crop || passage || selection) {
          setCrop(null)
          setPassage(null)
          setSelection(null)
        } else if (focus) setFocus(false)
        else pickTool('read')
      } else if (!mod) {
        const map: Record<string, Tool> = {
          v: 'read',
          t: 'words',
          p: 'pen',
          h: 'highlighter',
          e: 'eraser',
          c: 'crop',
          s: 'select',
          n: 'text',
        }
        if (map[k]) pickTool(map[k])
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [undo, redo, pickTool, overlayOpen, crop, passage, selection, focus])

  // --- Selected text --------------------------------------------------------

  const barBusy = useRef(false)
  useEffect(() => {
    if (tool !== 'read') return
    let timer = 0
    const onChange = () => {
      clearTimeout(timer)
      timer = window.setTimeout(() => {
        const sel = document.getSelection()
        const node = sel?.anchorNode
        const layer = (node instanceof Element ? node : node?.parentElement)?.closest('.textLayer')
        if (!sel || sel.isCollapsed || !layer) {
          if (!barBusy.current) setPassage((p) => (p?.from === 'browser' ? null : p))
          return
        }
        const sheetEl = layer.closest<HTMLElement>('[data-sheet]')!
        const sheetId = sheetEl.dataset.sheet!
        const box = sheetEl.querySelector('.sheet-page')!.getBoundingClientRect()
        const page = pageIndexOf(sheetId)
        if (page === null) return
        const info = sheetById.get(sheetId)
        if (!info) return
        const px = box.width / info.w
        const boxes = [...sel.getRangeAt(0).getClientRects()]
          .filter((r) => r.width > 1 && r.height > 1)
          .map((r): Rect => [(r.left - box.left) / px, (r.top - box.top) / px, r.width / px, r.height / px])
        void pageWords(pdf, page).then((words) => {
          // Match the browser's selection to the page's words, to keep code and line breaks intact.
          const chosen = words.filter((w) => {
            const c: Rect = [w.rect[0] + w.rect[2] / 2 - 0.5, w.rect[1] + w.rect[3] / 2 - 0.5, 1, 1]
            return boxes.some((b) => rectsOverlap(b, c))
          })
          const text = chosen.length ? joinWords(chosen) : sel.toString()
          if (text.trim())
            setPassage({ sheetId, words: chosen, rects: lineRects(chosen), text, from: 'browser' })
        })
      }, 220)
    }
    document.addEventListener('selectionchange', onChange)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('selectionchange', onChange)
    }
  }, [tool, pdf, sheetById])

  const clearPassage = () => {
    setPassage(null)
    document.getSelection()?.removeAllRanges()
  }
  const markPassage = (type: TextMarkAnnot['type']) => {
    if (!passage) return
    const now = Date.now()
    const color = type === 'highlight' ? s.styles.highlighter.color : '#d92d2d'
    const mark: TextMarkAnnot = {
      id: uid(),
      ownerId: docId,
      sheetId: passage.sheetId,
      type,
      color,
      opacity: type === 'highlight' ? s.styles.highlighter.opacity : 1,
      rects: passage.rects.map((r) => r.map(round2) as Rect),
      text: passage.text,
      createdAt: now,
      updatedAt: now,
    }
    store.apply([{ before: null, after: mark }])
    clearPassage()
  }
  const passageSnippet = (p: Passage): SnippetRec => {
    const now = Date.now()
    const page = pageIndexOf(p.sheetId)
    return {
      id: uid(),
      docId,
      docTitle: doc.title,
      sheetId: p.sheetId,
      page: page === null ? null : page + 1,
      kind: 'text',
      title: '',
      tags: [],
      rects: p.rects,
      text: p.text,
      image: null,
      w: 0,
      h: 0,
      noteSide: 'none',
      noteSize: 0,
      question: '',
      presetId:
        p.words.length && p.words.filter((w) => w.mono).length > p.words.length * 0.6 ? 'code' : 'simple',
      note: '',
      answer: '',
      revisit: false,
      asks: [],
      createdAt: now,
      updatedAt: now,
    }
  }
  const askPassage = async () => {
    if (!passage) return
    const snip = passageSnippet(passage)
    clearPassage()
    await putSnippet(snip).catch(() => undefined)
    setOpenSnippet({ id: snip.id, tab: 'ask', fresh: true })
  }

  // --- Crop -----------------------------------------------------------------

  const cropRequest = (c: CropState) => {
    const sheet = sheetById.get(c.sheetId)
    return sheet ? { sheet, rect: c.rect, lasso: c.lasso } : null
  }
  const makeSnippet = async () => {
    const req = crop && cropRequest(crop)
    if (!req || cropBusy) return
    setCropBusy(true)
    try {
      const { snippet, annots } = await createCrop(req, doc, pdf, store)
      const handwritten = annots.some((a) => a.type === 'pen')
      await putSnippet({ ...snippet, presetId: handwritten ? 'question' : s.defaultPreset }, annots)
      setCrop(null)
      setTool('read')
      setOpenSnippet({ id: snippet.id })
    } catch {
      toast('The crop could not be made. Try a smaller area.')
    } finally {
      setCropBusy(false)
    }
  }
  const copyCrop = async () => {
    const req = crop && cropRequest(crop)
    if (!req || cropBusy) return
    setCropBusy(true)
    try {
      const [x, y, w, h] = req.rect
      const res = Math.min(cropResolution(w, h), 2000 / Math.max(w, h))
      const make = async () => {
        const canvas = await renderRegion(pdf, req.sheet, req.rect, res)
        const ctx = canvas.getContext('2d')!
        ctx.setTransform(res, 0, 0, res, -x * res, -y * res)
        drawAnnots(
          ctx,
          store.sheet(req.sheet.id).filter((a) => rectsOverlap(annotBounds(a), req.rect)),
        )
        const blob = await canvasBlob(canvas)
        canvas.width = canvas.height = 0
        return blob
      }
      if (await copyImage(make())) {
        toast('Picture copied. Paste it anywhere.')
        setCrop(null)
      } else toast('This browser did not allow copying a picture. Use Ask AI instead.')
    } finally {
      setCropBusy(false)
    }
  }

  // --- Note pages, bookmarks, writing space ---------------------------------------

  const addNotePage = async (paper: NotePaper) => {
    updateSettings({ notePaper: paper })
    const here2 = sheetById.get(current.id)
    const noteRec = notes?.find((n) => n.id === here2?.id)
    const afterPage = noteRec ? noteRec.afterPage : currentPage
    const siblings = (notes ?? []).filter((n) => n.afterPage === afterPage && !n.deleted)
    const order = noteRec ? noteRec.order + 0.5 : Math.min(0, ...siblings.map((n) => n.order)) - 1
    const [w, h] = pageSizes[Math.max(0, currentPage)] ?? [612, 792]
    const now = Date.now()
    const rec: NoteSheetRec = {
      id: uid(),
      docId,
      afterPage,
      order,
      paper,
      w,
      h,
      createdAt: now,
      updatedAt: now,
    }
    await save(() => db.sheets.put(rec)).catch(() => undefined)
    noteChange()
    setDialog(null)
    setTimeout(() => {
      scroller.current?.scrollTo(rec.id)
      pickTool('pen')
    }, 120)
  }
  const removeNotePage = async (id: SheetId) => {
    const marks = store.sheet(id).slice()
    if (
      marks.length &&
      !(await confirmAction({
        title: 'Delete this note page?',
        body: `The page and the ${marks.length === 1 ? 'mark' : `${marks.length} marks`} on it will be removed.`,
        action: 'Delete page',
        danger: true,
      }))
    )
      return
    const rec = notes?.find((n) => n.id === id)
    if (!rec) return
    await save(() => db.sheets.put({ ...rec, deleted: 1, updatedAt: Date.now() })).catch(() => undefined)
    noteChange()
    toast('Note page deleted.', {
      label: 'Undo',
      run: () => void save(() => db.sheets.put({ ...rec, updatedAt: Date.now() })),
    })
  }
  const bookmark = bookmarks.find((b) => b.sheetId === current.id)
  const toggleBookmark = () => {
    const now = Date.now()
    const label = current.kind === 'pdf' ? `Page ${current.label}` : current.label
    void save(() =>
      db.bookmarks.put(
        bookmark
          ? { ...bookmark, deleted: 1, updatedAt: now }
          : { id: uid(), docId, sheetId: current.id, label, updatedAt: now },
      ),
    )
      .then(noteChange)
      .catch(() => undefined)
  }
  const setSpace = (side: SpaceSide) => {
    void patchDoc(docId, { space: side }).catch(() => undefined)
    setZoom({ mode: side === 'none' ? 'paper' : showSpace(), zoom: 1 })
  }

  const exit = async () => {
    await store.flush().catch(() => undefined)
    onExit()
  }

  const openPanel = (t: PanelTab | null) => {
    setPanel(t)
    if (t) setLastPanel(t)
  }
  const vertical = wideRail

  return (
    <div className={`reader rail-${s.railSide}`} data-focus={focus} data-vertical={vertical}>
      {!focus && (
        <header className="topbar">
          <IconButton label="Library" onClick={() => void exit()}>
            <ChevronLeft />
          </IconButton>
          <button type="button" className="doc-title" onClick={() => setDialog('paper')} title={doc.title}>
            {doc.title}
          </button>
          <SaveBadge />
          <PageButton
            page={currentPage}
            count={doc.pageCount}
            note={current.kind === 'note'}
            onGo={(p) => goTo(pdfSheetId(p))}
          />
          <ZoomMenu
            scale={scale}
            mode={fit}
            hasSpace={space !== 'none'}
            onBy={(k) => scroller.current?.zoomBy(k)}
            onMode={(mode) => setZoom({ mode, zoom: 1 })}
          />
          {space !== 'none' && (
            <IconButton
              label={fit === 'sheet' ? 'Fit page width' : 'Show writing space'}
              onClick={() => setZoom({ mode: fit === 'sheet' ? 'paper' : showSpace(), zoom: 1 })}
            >
              {fit === 'sheet' ? <FoldHorizontal /> : <UnfoldHorizontal />}
            </IconButton>
          )}
          <IconButton
            label="Find in this paper"
            className="hide-narrow"
            active={panel === 'find'}
            onClick={() => openPanel(panel === 'find' ? null : 'find')}
          >
            <Search />
          </IconButton>
          <IconButton
            label={bookmark ? 'Remove bookmark' : 'Bookmark this page'}
            active={!!bookmark}
            className="hide-narrow"
            onClick={toggleBookmark}
          >
            {bookmark ? <BookmarkCheck /> : <Bookmark />}
          </IconButton>
          <IconButton
            label={panel ? 'Hide side panel' : 'Pages, bookmarks and notes'}
            active={panel !== null}
            onClick={() => openPanel(panel ? null : lastPanel)}
          >
            {panel ? <PanelRightOpen /> : <PanelRight />}
          </IconButton>
          <Popover
            label="More"
            align="end"
            button={({ toggle }) => (
              <IconButton label="More" onClick={toggle}>
                <Ellipsis />
              </IconButton>
            )}
          >
            {(close) => {
              const go = (fn: () => void) => () => {
                close()
                fn()
              }
              return (
                <div className="menu">
                  <div className="menu-group">
                    <b>Writing space beside the pages</b>
                    <Segmented<SpaceSide>
                      label="Writing space beside the pages"
                      value={space}
                      options={[
                        { value: 'left', label: 'Left' },
                        { value: 'both', label: 'Both' },
                        { value: 'right', label: 'Right' },
                        { value: 'none', label: 'Off' },
                      ]}
                      onChange={setSpace}
                    />
                  </div>
                  <MenuItem icon={<NotebookPen />} onClick={go(() => setDialog('note'))}>
                    Add a note page here
                  </MenuItem>
                  <MenuItem icon={<Search />} onClick={go(() => openPanel('find'))}>
                    Find in this paper
                  </MenuItem>
                  <MenuItem icon={bookmark ? <BookmarkCheck /> : <Bookmark />} onClick={go(toggleBookmark)}>
                    {bookmark ? 'Remove bookmark' : 'Bookmark this page'}
                  </MenuItem>
                  <MenuItem icon={<Info />} onClick={go(() => setDialog('paper'))}>
                    Paper details and takeaway
                  </MenuItem>
                  <MenuItem icon={<Maximize2 />} onClick={go(() => setFocus(true))}>
                    Hide the controls
                  </MenuItem>
                  <hr />
                  <MenuItem icon={<FileDown />} onClick={go(() => setDialog('export'))}>
                    Export PDF
                  </MenuItem>
                  <MenuItem icon={<HardDriveDownload />} onClick={go(() => setDialog('backup'))}>
                    Send this paper to another device
                  </MenuItem>
                </div>
              )
            }}
          </Popover>
        </header>
      )}

      <div className="reader-body">
        {!focus && vertical && s.railSide === 'left' && (
          <Rail tool={tool} pick={pickTool} store={store} undo={undo} redo={redo} />
        )}
        <main className="reader-main">
          {notes && (
            <SheetScroller
              ref={scroller}
              label={doc.title}
              sheets={sheets}
              store={store}
              pdf={pdf}
              tool={tool}
              zoomMode={zoom.mode}
              zoom={zoom.zoom}
              onZoom={(mode, z) => setZoom({ mode, zoom: z })}
              onScale={(k, m) => setScale({ scale: k, fit: m })}
              initial={initial}
              onPosition={savePosition}
              selection={selection}
              onSelection={setSelection}
              onStart={() => {
                if (found) setFound(null)
              }}
              onCropDraft={(sheetId, rect) => setCrop({ sheetId, rect, lasso: null, done: false })}
              onCropDone={(sheetId, rect, lasso) => setCrop({ sheetId, rect, lasso, done: true })}
              onWords={(sel, reason) => {
                setPassage(sel && { ...sel, from: 'tool' })
                if (reason === 'scan')
                  toast('This page has no selectable text. It is probably a scan. Use Crop instead.')
              }}
              onText={(sheetId, x, y, existing) => {
                const a = existing ? store.get(existing) : undefined
                setDraft({ sheetId, x, y, existing: a?.type === 'text' ? a : null })
              }}
              overlay={(sheet, k) => (
                <>
                  {tool === 'read' && sheet.kind === 'pdf' && (
                    <Links
                      pdf={pdf}
                      pageIndex={sheet.pageIndex!}
                      scale={k}
                      onGo={(p, y) => goTo(pdfSheetId(p), y)}
                    />
                  )}
                  {tool === 'read' &&
                    snippets
                      .filter((x) => x.sheetId === sheet.id)
                      .map((x) => (
                        <Pin
                          key={x.id}
                          snippet={x}
                          scale={k}
                          onOpen={() => setOpenSnippet({ id: x.id, tab: x.answer ? 'answer' : 'ask' })}
                        />
                      ))}
                  {sheet.kind === 'note' && tool === 'read' && (
                    <span className="note-tools" data-ui style={{ left: sheet.w * k - 54 }}>
                      <IconButton label="Delete this note page" onClick={() => void removeNotePage(sheet.id)}>
                        <Trash2 />
                      </IconButton>
                    </span>
                  )}
                  {passage?.sheetId === sheet.id && passage.from === 'tool' && (
                    <Boxes rects={passage.rects} scale={k} className="passage-box" />
                  )}
                  {found?.sheetId === sheet.id && (
                    <Boxes rects={found.rects} scale={k} className="found-box" />
                  )}
                  {crop?.sheetId === sheet.id && (
                    <CropBox
                      rect={crop.rect}
                      lasso={crop.lasso}
                      sheet={sheet}
                      scale={k}
                      adjustable={crop.done}
                      onChange={(rect) => setCrop((c) => c && { ...c, rect })}
                    />
                  )}
                  {selection?.sheetId === sheet.id && tool === 'select' && (
                    <SelectionBox
                      ids={selection.ids}
                      sheet={sheet}
                      scale={k}
                      store={store}
                      onSelect={(ids) => setSelection(ids && { sheetId: sheet.id, ids })}
                      onEditText={(a) => {
                        setSelection(null)
                        setDraft({ sheetId: sheet.id, x: a.x, y: a.y, existing: a })
                      }}
                    />
                  )}
                  {draft?.sheetId === sheet.id && (
                    <TextEditor
                      key={`${draft.x},${draft.y}`}
                      draft={draft}
                      sheet={sheet}
                      scale={k}
                      color={s.styles.text.color}
                      size={s.styles.text.width}
                      store={store}
                      onDone={() => setDraft(null)}
                    />
                  )}
                </>
              )}
            />
          )}

          {back && !crop && !passage && (
            <div className="back-pill" data-ui>
              <Button
                icon={<Undo2 />}
                onClick={() => {
                  goTo(back.sheetId, back.y, false)
                  setBack(null)
                }}
              >
                Back to {sheetName(sheetById.get(back.sheetId))}
              </Button>
              <IconButton label="Stay here" onClick={() => setBack(null)}>
                <X />
              </IconButton>
            </div>
          )}

          {(tool === 'crop' || tool === 'lasso') && (
            <div className="action-bar" data-ui>
              {crop?.done ? (
                <>
                  <Button
                    kind="primary"
                    icon={<MessageCircleQuestionMark />}
                    disabled={cropBusy}
                    onClick={() => void makeSnippet()}
                  >
                    Ask or write a note
                  </Button>
                  <Button icon={<Copy />} disabled={cropBusy} onClick={() => void copyCrop()}>
                    Copy
                  </Button>
                  <IconButton label="Cancel crop" onClick={() => setCrop(null)}>
                    <X />
                  </IconButton>
                </>
              ) : (
                <p>
                  {tool === 'lasso'
                    ? 'Draw around what you want to crop'
                    : 'Drag a box over a figure, equation, table or code'}
                </p>
              )}
            </div>
          )}
          {tool === 'words' && !passage && (
            <div className="action-bar" data-ui>
              <p>Drag across the words you want</p>
            </div>
          )}
          {passage && (
            <div
              className="action-bar"
              data-ui
              onPointerDown={(e) => {
                // Pressing a button must not clear the browser's text selection first.
                barBusy.current = true
                e.preventDefault()
                setTimeout(() => (barBusy.current = false), 600)
              }}
            >
              <Button kind="primary" icon={<MessageCircleQuestionMark />} onClick={() => void askPassage()}>
                Ask AI
              </Button>
              <IconButton
                label="Highlight"
                onClick={() => markPassage('highlight')}
                disabled={!passage.rects.length}
              >
                <Highlighter />
              </IconButton>
              <IconButton
                label="Underline"
                onClick={() => markPassage('underline')}
                disabled={!passage.rects.length}
              >
                <Underline />
              </IconButton>
              <IconButton
                label="Strike through"
                onClick={() => markPassage('strike')}
                disabled={!passage.rects.length}
              >
                <Strikethrough />
              </IconButton>
              <IconButton
                label="Copy text"
                onClick={() => {
                  void copyText(passage.text).then((ok) =>
                    toast(ok ? 'Text copied.' : 'Copying was not allowed.', undefined, 2200),
                  )
                  clearPassage()
                }}
              >
                <Copy />
              </IconButton>
              <IconButton label="Cancel selection" onClick={clearPassage}>
                <X />
              </IconButton>
            </div>
          )}
          {focus && (
            <div className="focus-tools" data-ui>
              {isDrawTool(tool) && (
                <IconButton label="Undo" onClick={undo} disabled={!store.canUndo}>
                  <Undo2 />
                </IconButton>
              )}
              <IconButton label="Show the controls" onClick={() => setFocus(false)}>
                <Minimize2 />
              </IconButton>
            </div>
          )}
        </main>
        {!focus && vertical && s.railSide === 'right' && (
          <Rail tool={tool} pick={pickTool} store={store} undo={undo} redo={redo} />
        )}
        {panel && !focus && (
          <SidePanel
            tab={panel}
            onTab={openPanel}
            docked={dockPanel}
            doc={doc}
            pdf={pdf}
            store={store}
            sheets={sheets}
            currentId={current.id}
            bookmarks={bookmarks}
            snippets={snippets}
            onGo={(id, y) => {
              goTo(id, y)
              if (!dockPanel) openPanel(null)
            }}
            onFound={(f) => {
              setFound(f)
              if (f) scroller.current?.scrollTo(f.sheetId, f.rects[0]?.[1] ?? 0)
            }}
            onOpenSnippet={(id) => setOpenSnippet({ id })}
            onClose={() => openPanel(null)}
          />
        )}
      </div>
      {!focus && !vertical && (
        <>
          <StyleStrip tool={tool} vertical={false} />
          <Toolbar tool={tool} onTool={pickTool} store={store} onUndo={undo} onRedo={redo} vertical={false} />
        </>
      )}

      {openSnippet && (
        <SnippetWorkspace
          key={openSnippet.id}
          id={openSnippet.id}
          startTab={openSnippet.tab}
          discardIfUntouched={openSnippet.fresh}
          onClose={() => setOpenSnippet(null)}
          onSource={(x) => goTo(x.sheetId, x.rects[0]?.[1] ?? 0, false)}
        />
      )}
      {dialog === 'export' && (
        <ExportDialog doc={doc} sheets={sheets} store={store} pdf={pdf} onClose={() => setDialog(null)} />
      )}
      {dialog === 'paper' && <PaperDialog doc={doc} onClose={() => setDialog(null)} />}
      {dialog === 'backup' && <BackupDialog doc={doc} onClose={() => setDialog(null)} />}
      {dialog === 'note' && (
        <NotePageDialog onAdd={(p) => void addNotePage(p)} onClose={() => setDialog(null)} />
      )}
    </div>
  )
}

const sheetName = (s: SheetInfo | undefined) =>
  !s ? 'where you were' : s.kind === 'pdf' ? `page ${s.label}` : 'your notes'

function Rail(p: {
  tool: Tool
  pick: (t: Tool) => void
  store: AnnotStore
  undo: () => void
  redo: () => void
}) {
  return (
    <div className="rail">
      <Toolbar tool={p.tool} onTool={p.pick} store={p.store} onUndo={p.undo} onRedo={p.redo} vertical />
      <StyleStrip tool={p.tool} vertical />
    </div>
  )
}

function PageButton(p: { page: number; count: number; note: boolean; onGo: (page: number) => void }) {
  const [value, setValue] = useState('')
  return (
    <Popover
      label="Go to page"
      align="end"
      button={({ toggle }) => (
        <button
          type="button"
          className="page-btn"
          onClick={toggle}
          aria-label={`Page ${p.page + 1} of ${p.count}. Go to page`}
        >
          {p.note ? 'Notes' : p.page + 1}
          {!p.note && <span> of {p.count}</span>}
        </button>
      )}
    >
      {(close) => (
        <form
          className="go-page"
          onSubmit={(e) => {
            e.preventDefault()
            const n = Number(value)
            if (Number.isInteger(n) && n >= 1 && n <= p.count) {
              p.onGo(n - 1)
              close()
              setValue('')
            } else toast(`Enter a page from 1 to ${p.count}.`)
          }}
        >
          <label className="field">
            Go to page
            <input
              inputMode="numeric"
              autoFocus
              value={value}
              placeholder={`1 to ${p.count}`}
              onChange={(e) => setValue(e.target.value)}
            />
          </label>
          <Button kind="primary" type="submit">
            Go
          </Button>
          <div className="row">
            <Button disabled={p.page === 0} onClick={() => p.onGo(p.page - 1)}>
              Previous
            </Button>
            <Button disabled={p.page >= p.count - 1} onClick={() => p.onGo(p.page + 1)}>
              Next
            </Button>
          </div>
        </form>
      )}
    </Popover>
  )
}

function ZoomMenu(p: {
  scale: number
  mode: ZoomMode
  hasSpace: boolean
  onBy: (k: number) => void
  onMode: (m: ZoomMode) => void
}) {
  return (
    <Popover
      label="Zoom"
      align="end"
      button={({ toggle }) => (
        <button
          type="button"
          className="page-btn"
          onClick={toggle}
          aria-label={`Zoom ${Math.round(p.scale * 75)} percent`}
        >
          {Math.round(p.scale * 75)}%
        </button>
      )}
    >
      {(close) => (
        <div className="menu">
          <div className="zoom-row">
            <IconButton label="Zoom out" onClick={() => p.onBy(1 / 1.25)}>
              <Minus />
            </IconButton>
            <b>{Math.round(p.scale * 75)}%</b>
            <IconButton label="Zoom in" onClick={() => p.onBy(1.25)}>
              <Plus />
            </IconButton>
          </div>
          {(
            [
              ['paper', 'Fit page width'],
              ...(p.hasSpace ? [['sheet', 'Fit page and writing space'] as const] : []),
              ['page', 'Fit whole page'],
            ] as const
          ).map(([m, label]) => (
            <MenuItem
              key={m}
              icon={m === 'page' ? <FileText /> : m === 'sheet' ? <NotebookPen /> : <BookOpen />}
              aria-pressed={p.mode === m}
              onClick={() => {
                p.onMode(m)
                close()
              }}
            >
              {label}
            </MenuItem>
          ))}
        </div>
      )}
    </Popover>
  )
}

function Boxes({ rects, scale, className }: { rects: Rect[]; scale: number; className: string }) {
  return rects.map(([x, y, w, h], i) => (
    <i
      key={i}
      className={className}
      style={{ left: x * scale - 1, top: y * scale - 1, width: w * scale + 2, height: h * scale + 2 }}
    />
  ))
}

/** Marks the place a snippet came from. Tap it to see the question and answer. */
function Pin({ snippet, scale, onOpen }: { snippet: SnippetRec; scale: number; onOpen: () => void }) {
  const r = snippet.rects[0]
  if (!r) return null
  const right = Math.max(...snippet.rects.map((q) => q[0] + q[2]))
  const state = snippet.revisit ? 'revisit' : snippet.answer ? 'answered' : 'open'
  const label = { revisit: 'Snippet to revisit', answered: 'Snippet with an answer', open: 'Snippet' }[state]
  return (
    <button
      type="button"
      data-ui
      className={`pin pin-${state}`}
      style={{ left: right * scale, top: r[1] * scale }}
      aria-label={`${label}: ${snippet.title || snippet.question || 'open'}`}
      title={label}
      onClick={onOpen}
    >
      <MessageCircleQuestionMark />
    </button>
  )
}

/** Citations and other links inside the paper. */
function Links(p: {
  pdf: PDFDocumentProxy
  pageIndex: number
  scale: number
  onGo: (page: number, y: number) => void
}) {
  const [links, setLinks] = useState<PageLink[]>([])
  const { pdf, pageIndex } = p
  useEffect(() => {
    let gone = false
    void pageLinks(pdf, pageIndex)
      .then((l) => {
        if (!gone) setLinks(l)
      })
      .catch(() => undefined)
    return () => {
      gone = true
    }
  }, [pdf, pageIndex])
  return links.map(({ rect: [x, y, w, h], url, dest }, i) => {
    const style = { left: x * p.scale, top: y * p.scale, width: w * p.scale, height: h * p.scale }
    return url && /^(https?|mailto):/i.test(url) ? (
      <a
        key={i}
        data-ui
        className="page-link"
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        style={style}
        aria-label={`Link to ${url}`}
      />
    ) : dest ? (
      <button
        key={i}
        type="button"
        data-ui
        className="page-link"
        style={style}
        aria-label="Go to reference"
        onClick={() => void resolveDest(pdf, dest).then((t) => t && p.onGo(t.pageIndex, t.y))}
      />
    ) : null
  })
}

function NotePageDialog({ onAdd, onClose }: { onAdd: (p: NotePaper) => void; onClose: () => void }) {
  const [paper, setPaper] = useState<NotePaper>(settings.get().notePaper)
  return (
    <Dialog
      title="Add a note page"
      size="small"
      onClose={onClose}
      footer={
        <Button kind="primary" onClick={() => onAdd(paper)}>
          Add page
        </Button>
      }
    >
      <p>A blank page is added after the one you are reading. It is included when you export the PDF.</p>
      <Segmented
        label="Paper"
        value={paper}
        options={[
          { value: 'ruled', label: 'Lines' },
          { value: 'grid', label: 'Grid' },
          { value: 'dots', label: 'Dots' },
          { value: 'blank', label: 'Blank' },
        ]}
        onChange={setPaper}
      />
    </Dialog>
  )
}
