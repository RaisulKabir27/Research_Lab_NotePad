import { ChevronDown, ChevronUp, FileText, Rows2, Trash2, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnnotStore } from '../lib/annotStore'
import { snippetSheet } from '../lib/crop'
import { annotBounds } from '../lib/ink'
import { sheetH, sheetW, type SheetInfo } from '../lib/sheets'
import type { Tool } from '../lib/pointer'
import { noteChange, useSettings } from '../lib/settings'
import { deleteSnippet, putSnippet, useSnippet } from '../lib/snippets'
import {
  AI_NAMES,
  SNIPPET_SHEET,
  type AiTarget,
  type Annot,
  type Id,
  type NoteSide,
  type SnippetRec,
  type ZoomMode,
} from '../lib/types'
import { db } from '../lib/db'
import { AnswerBox } from './Answer'
import { AskDialog } from './AskDialog'
import { SaveBadge } from './SaveBadge'
import { SelectionBox, TextEditor, type TextDraft } from './SheetOverlays'
import { SheetScroller, type ScrollerHandle } from './SheetScroller'
import { StyleStrip, Toolbar, useStoreVersion } from './Toolbar'
import { Button, IconButton, Popover, Segmented, Switch, toast, useMedia } from './ui'

interface Props {
  id: Id
  onClose: () => void
  /** Go to the place in the paper that the snippet came from. */
  onSource?: (s: SnippetRec) => void
  startTab?: Tab
  /** A passage that was selected but never asked about is not worth keeping. */
  discardIfUntouched?: boolean
}
type Tab = 'ask' | 'answer' | 'details'

const NO_ANNOTS: Annot[] = []

export function SnippetWorkspace({ id, onClose, onSource, startTab, discardIfUntouched }: Props) {
  const { snippet, patch, flush } = useSnippet(id)
  const [store, setStore] = useState<AnnotStore | null>(null)
  const [tool, setTool] = useState<Tool>('pen')
  const [selection, setSelection] = useState<{ sheetId: string; ids: Id[] } | null>(null)
  const [draft, setDraft] = useState<TextDraft | null>(null)
  const [zoom, setZoom] = useState<{ mode: ZoomMode; zoom: number }>({ mode: 'page', zoom: 1 })
  const [tab, setTab] = useState<Tab>(startTab ?? 'ask')
  const [panelOpen, setPanelOpen] = useState(true)
  const [asking, setAsking] = useState<{ snippet: SnippetRec; annots: Annot[] } | null>(null)
  const s = useSettings()
  const [target, setTarget] = useState<AiTarget>(s.aiTarget)
  const wide = useMedia('(min-width: 820px)')
  const scroller = useRef<ScrollerHandle>(null)

  useEffect(() => {
    let gone = false
    void AnnotStore.load(id).then((st) => {
      if (!gone) setStore(st)
    })
    return () => {
      gone = true
    }
  }, [id])
  useEffect(() => store?.subscribe(noteChange), [store])

  const isImage = snippet?.kind === 'image'
  const image = snippet?.image ?? null
  const [imageUrl, setImageUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!image) return
    const url = URL.createObjectURL(new Blob([image], { type: 'image/png' }))
    setImageUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [image])

  const geometryKey = snippet ? `${snippet.w}|${snippet.h}|${snippet.noteSide}|${snippet.noteSize}` : ''
  const sheets = useMemo(
    () => (snippet ? [snippetSheet(snippet)] : []),
    // The surface only depends on its size; typing a question must not lay it out again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [geometryKey],
  )

  const pickTool = useCallback((t: Tool) => {
    setTool(t)
    setSelection(null)
  }, [])

  const undo = useCallback(() => {
    setSelection(null)
    store?.undo()
  }, [store])
  const redo = useCallback(() => {
    setSelection(null)
    store?.redo()
  }, [store])

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as Element).closest?.('input, textarea, dialog')) return
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) redo()
        else undo()
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [undo, redo])

  const close = async () => {
    await Promise.all([flush(), store?.flush()]).catch(() => undefined)
    if (discardIfUntouched) {
      const x = await db.snippets.get(id)
      if (x && !x.question && !x.answer && !x.note && !x.asks.length && !x.revisit)
        await db.snippets.delete(id)
    }
    onClose()
  }

  if (snippet === null)
    return (
      <div className="workspace workspace-empty">
        <p>This snippet was deleted.</p>
        <Button onClick={onClose}>Back</Button>
      </div>
    )
  if (!snippet || !store || (isImage && !imageUrl)) return <div className="workspace" aria-busy="true" />

  const ask = async (t: AiTarget) => {
    setTarget(t)
    await flush()
    setAsking({ snippet, annots: isImage ? store.sheet(SNIPPET_SHEET).slice() : NO_ANNOTS })
  }

  const remove = async () => {
    const annots = store.all()
    await flush()
    await deleteSnippet(snippet.id)
    onClose()
    toast('Snippet deleted.', {
      label: 'Undo',
      run: () => void putSnippet({ ...snippet, updatedAt: Date.now() }, annots),
    })
  }

  const panel = (
    <section className="ws-panel" aria-label="Question and answer" data-open={panelOpen}>
      <div className="ws-tabs">
        <Segmented
          label="Panel"
          value={tab}
          options={[
            { value: 'ask', label: 'Ask' },
            { value: 'answer', label: 'Answer' },
            { value: 'details', label: 'Details' },
          ]}
          onChange={(t) => {
            setTab(t)
            setPanelOpen(true)
          }}
        />
        {!wide && isImage && (
          <IconButton
            label={panelOpen ? 'Hide this panel' : 'Show this panel'}
            onClick={() => setPanelOpen((o) => !o)}
          >
            {panelOpen ? <ChevronDown /> : <ChevronUp />}
          </IconButton>
        )}
      </div>
      {(panelOpen || wide || !isImage) && (
        <div className="ws-scroll">
          {tab === 'ask' && (
            <>
              <div className="chips" role="radiogroup" aria-label="What to ask for">
                {s.presets.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    role="radio"
                    aria-checked={snippet.presetId === p.id}
                    className="chip"
                    onClick={() => patch({ presetId: p.id })}
                  >
                    {p.name}
                  </button>
                ))}
              </div>
              <label className="field">
                {isImage ? 'Question (or write it on the picture)' : 'Question'}
                <textarea
                  rows={wide ? 4 : 2}
                  value={snippet.question}
                  placeholder="What do you want to understand?"
                  onChange={(e) => patch({ question: e.target.value })}
                />
              </label>
              <div className="ask-buttons">
                {(['claude', 'chatgpt'] as const).map((t) => (
                  <Button key={t} kind={t === s.aiTarget ? 'primary' : 'plain'} onClick={() => void ask(t)}>
                    Ask {AI_NAMES[t]}
                  </Button>
                ))}
              </div>
              <Switch
                label="Revisit this later"
                checked={snippet.revisit}
                onChange={(revisit) => patch({ revisit })}
              />
            </>
          )}
          {tab === 'answer' && <AnswerBox value={snippet.answer} onChange={(answer) => patch({ answer })} />}
          {tab === 'details' && (
            <>
              <label className="field">
                Title
                <input
                  value={snippet.title}
                  placeholder="Name this snippet"
                  onChange={(e) => patch({ title: e.target.value })}
                />
              </label>
              <TagField tags={snippet.tags} onChange={(tags) => patch({ tags })} />
              <label className="field">
                Note
                <textarea rows={4} value={snippet.note} onChange={(e) => patch({ note: e.target.value })} />
              </label>
              {snippet.asks.length > 0 && (
                <div className="asks">
                  <h3>Asked before</h3>
                  <ul>
                    {snippet.asks
                      .slice()
                      .reverse()
                      .map((a) => (
                        <li key={a.at}>
                          {AI_NAMES[a.target]},{' '}
                          {new Date(a.at).toLocaleString(undefined, {
                            dateStyle: 'medium',
                            timeStyle: 'short',
                          })}
                        </li>
                      ))}
                  </ul>
                </div>
              )}
              <Button kind="danger" icon={<Trash2 />} onClick={() => void remove()}>
                Delete snippet
              </Button>
            </>
          )}
        </div>
      )}
    </section>
  )

  return (
    <div className="workspace" data-wide={wide} role="dialog" aria-label="Crop workspace">
      <header className="topbar">
        <IconButton label="Close" onClick={() => void close()}>
          <X />
        </IconButton>
        <button
          type="button"
          className="ws-source"
          disabled={!onSource}
          onClick={() => {
            void close().then(() => onSource?.(snippet))
          }}
        >
          <b>{snippet.title || (snippet.page === null ? 'From my notes' : `Page ${snippet.page}`)}</b>
          <span>{snippet.docTitle}</span>
        </button>
        <SaveBadge />
        {isImage && (
          <Popover
            label="Writing space"
            align="end"
            button={({ toggle }) => (
              <IconButton label="Writing space" onClick={toggle}>
                <Rows2 />
              </IconButton>
            )}
          >
            {() => (
              <div className="pop-section">
                <Segmented<NoteSide>
                  label="Writing space"
                  value={snippet.noteSide}
                  options={[
                    { value: 'below', label: 'Below' },
                    { value: 'right', label: 'Beside' },
                    { value: 'none', label: 'None' },
                  ]}
                  onChange={(noteSide) => patch({ noteSide })}
                />
                {snippet.noteSide !== 'none' && (
                  <Button onClick={() => patch({ noteSize: Math.min(snippet.noteSize + 160, 1400) })}>
                    More space
                  </Button>
                )}
              </div>
            )}
          </Popover>
        )}
        {onSource && (
          <IconButton label="Show in paper" onClick={() => void close().then(() => onSource(snippet))}>
            <FileText />
          </IconButton>
        )}
      </header>
      <div className={`ws-main ${wide ? 'ws-wide' : 'ws-narrow'} ${isImage ? '' : 'ws-text'}`}>
        {isImage ? (
          <div className="ws-surface">
            <SheetScroller
              ref={scroller}
              label="Crop"
              sheets={sheets}
              store={store}
              pdf={null}
              imageUrl={imageUrl}
              tool={tool}
              zoomMode={zoom.mode}
              zoom={zoom.zoom}
              onZoom={(mode, z) => setZoom({ mode, zoom: z })}
              selection={selection}
              onSelection={setSelection}
              onText={(sheetId, x, y, existing) => {
                const a = existing ? store.get(existing) : undefined
                setDraft({ sheetId, x, y, existing: a?.type === 'text' ? a : null })
              }}
              overlay={(sheet, scale) => (
                <>
                  {selection && (
                    <SelectionBox
                      ids={selection.ids}
                      sheet={sheet}
                      scale={scale}
                      store={store}
                      onSelect={(ids) => setSelection(ids && { sheetId: sheet.id, ids })}
                      onEditText={(a) => {
                        setSelection(null)
                        setDraft({ sheetId: sheet.id, x: a.x, y: a.y, existing: a })
                      }}
                    />
                  )}
                  {draft && (
                    <TextEditor
                      key={`${draft.x},${draft.y}`}
                      draft={draft}
                      sheet={sheet}
                      scale={scale}
                      color={s.styles.text.color}
                      size={s.styles.text.width}
                      store={store}
                      onDone={() => setDraft(null)}
                    />
                  )}
                  <SpaceHint sheet={sheet} scale={scale} store={store} />
                </>
              )}
            />
            <StyleStrip tool={tool} vertical={false} keepSpace />
            <Toolbar
              tool={tool}
              onTool={pickTool}
              store={store}
              onUndo={undo}
              onRedo={redo}
              vertical={false}
              inSnippet
            />
          </div>
        ) : (
          <blockquote className="ws-passage">{snippet.text}</blockquote>
        )}
        {panel}
      </div>
      {asking && (
        <AskDialog
          snippet={asking.snippet}
          annots={asking.annots}
          target={target}
          onTarget={setTarget}
          onAsked={(a) => patch({ asks: [...snippet.asks, a] })}
          onClose={() => {
            setAsking(null)
            setTab('answer')
            setPanelOpen(true)
          }}
        />
      )}
    </div>
  )
}

function SpaceHint({ sheet, scale, store }: { sheet: SheetInfo; scale: number; store: AnnotStore }) {
  useStoreVersion(store)
  if (!sheet.mr && !sheet.mb) return null
  const inSpace = store.sheet(SNIPPET_SHEET).some((a) => {
    const [x, y, w, h] = annotBounds(a)
    return x + w > sheet.w || y + h > sheet.h
  })
  if (inSpace) return null
  const style = sheet.mb
    ? { left: 0, width: sheetW(sheet) * scale, top: sheet.h * scale, height: sheet.mb * scale }
    : { left: sheet.w * scale, width: sheet.mr * scale, top: 0, height: sheetH(sheet) * scale }
  return (
    <p className="ws-hint" style={style}>
      Write your question here
    </p>
  )
}

export function TagField({ tags, onChange }: { tags: string[]; onChange: (t: string[]) => void }) {
  const [text, setText] = useState('')
  const add = () => {
    const t = text.trim().replace(/,$/, '')
    if (t && !tags.some((x) => x.toLowerCase() === t.toLowerCase())) onChange([...tags, t])
    setText('')
  }
  return (
    <div className="field">
      <label>
        Tags
        <input
          value={text}
          placeholder="Add a tag and press Return"
          onChange={(e) => setText(e.target.value)}
          onBlur={add}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ',') {
              e.preventDefault()
              add()
            }
          }}
        />
      </label>
      {tags.length > 0 && (
        <div className="chips">
          {tags.map((t) => (
            <button
              key={t}
              type="button"
              className="chip chip-on"
              aria-label={`Remove tag ${t}`}
              onClick={() => onChange(tags.filter((x) => x !== t))}
            >
              {t}
              <X />
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/** Refresh the paper title kept with each snippet when a paper is renamed. */
export async function renameInSnippets(docId: Id, docTitle: string): Promise<void> {
  await db.snippets.where('docId').equals(docId).modify({ docTitle })
}
