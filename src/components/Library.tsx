import {
  ArchiveRestore,
  Ellipsis,
  FileDown,
  FilePlus2,
  Folder,
  FolderPlus,
  HardDriveDownload,
  Info,
  LibraryBig,
  MessageCircleQuestionMark,
  Pencil,
  Search,
  Settings as SettingsIcon,
  Star,
  Trash2,
  X,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { db, deleteDocForever, isQuotaError } from '../lib/db'
import { importPdf, patchDoc, searchInsidePapers, type LibraryHit } from '../lib/library'
import { PdfError } from '../lib/pdf'
import { save } from '../lib/saveStatus'
import { noteChange, updateSettings, useSettings } from '../lib/settings'
import { downloadFile, safeFileName } from '../lib/share'
import { foldText } from '../lib/text'
import { uid, type DocRec, type FolderRec, type Id, type ReadingStatus } from '../lib/types'
import { BackupDialog, RestoreDialog } from './BackupDialog'
import { PaperDialog } from './PaperDialog'
import { SaveBadge } from './SaveBadge'
import { SettingsDialog } from './SettingsDialog'
import { Button, confirmAction, Dialog, formatDay, IconButton, MenuItem, Popover, toast, useLive } from './ui'

type Shelf =
  | { kind: 'all' }
  | { kind: 'status'; status: ReadingStatus }
  | { kind: 'important' }
  | { kind: 'folder'; id: Id }
  | { kind: 'tag'; tag: string }
  | { kind: 'trash' }

const STATUS_LABEL: Record<ReadingStatus, string> = {
  'to-read': 'To read',
  reading: 'Reading',
  reviewed: 'Reviewed',
}
const isBackup = (f: File) => /\.zip$/i.test(f.name) || f.type.includes('zip')

const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches ||
  (navigator as { standalone?: boolean }).standalone === true
/** iPadOS presents itself as a Mac; the touch screen tells them apart. */
const isIos = () =>
  /iPad|iPhone/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)

interface Failure {
  name: string
  message: string
}

export function Library(props: { onOpen: (id: Id, page?: number) => void; onSnippets: () => void }) {
  const { onOpen, onSnippets } = props
  const s = useSettings()
  const docs = useLive(() => db.docs.filter((d) => !d.deleted).toArray(), [])
  const covers = useLive(
    async () => new Map((await db.covers.toArray()).map((c) => [c.docId, c.dataUrl])),
    [],
  )
  const folders = useLive(() => db.folders.filter((f) => !f.deleted).sortBy('name'), []) ?? []
  const [shelf, setShelf] = useState<Shelf>({ kind: 'all' })
  const [query, setQuery] = useState('')
  const [inside, setInside] = useState<Map<Id, LibraryHit>>(new Map())
  const [busy, setBusy] = useState<string | null>(null)
  const [failures, setFailures] = useState<Failure[]>([])
  const [dialog, setDialog] = useState<'settings' | 'backup' | null>(null)
  const [restore, setRestore] = useState<File | null>(null)
  const [editing, setEditing] = useState<DocRec | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const pick = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let gone = false
    const t = setTimeout(() => {
      void searchInsidePapers(query).then((m) => {
        if (!gone) setInside(m)
      })
    }, 250)
    return () => {
      gone = true
      clearTimeout(t)
    }
  }, [query])

  const live = useMemo(() => (docs ?? []).filter((d) => !d.trashedAt), [docs])
  const trashed = useMemo(() => (docs ?? []).filter((d) => d.trashedAt), [docs])
  const tags = useMemo(
    () => [...new Set(live.flatMap((d) => d.tags))].sort((a, b) => a.localeCompare(b)),
    [live],
  )

  const shown = useMemo(() => {
    const q = foldText(query.trim())
    let list = shelf.kind === 'trash' ? trashed : live
    if (shelf.kind === 'status') list = list.filter((d) => d.status === shelf.status)
    if (shelf.kind === 'important') list = list.filter((d) => d.important)
    if (shelf.kind === 'folder') list = list.filter((d) => d.folderId === shelf.id)
    if (shelf.kind === 'tag') list = list.filter((d) => d.tags.includes(shelf.tag))
    if (q)
      list = list.filter(
        (d) =>
          foldText(`${d.title} ${d.fileName} ${d.tags.join(' ')} ${d.takeaway}`).includes(q) ||
          inside.has(d.id),
      )
    return list.slice().sort((a, b) => (b.openedAt ?? b.addedAt) - (a.openedAt ?? a.addedAt))
  }, [live, trashed, shelf, query, inside])

  const take = async (files: File[]) => {
    const backup = files.find(isBackup)
    if (backup) return setRestore(backup)
    const bad: Failure[] = []
    const added: DocRec[] = []
    const folderId = shelf.kind === 'folder' ? shelf.id : null
    for (const [i, f] of files.entries()) {
      setBusy(files.length > 1 ? `Importing ${i + 1} of ${files.length}` : 'Importing')
      try {
        const r = await importPdf(f, folderId)
        if (r.kind === 'added') added.push(r.doc)
        else if (files.length === 1) {
          toast(
            r.kind === 'duplicate'
              ? 'This paper is already in your library.'
              : 'This paper was brought back with its marks.',
          )
          onOpen(r.doc.id)
        }
      } catch (e) {
        bad.push({
          name: f.name,
          message:
            e instanceof PdfError
              ? e.message
              : isQuotaError(e)
                ? 'There is no room left on this device. Back up and delete papers you no longer need.'
                : 'This file could not be read. If it is in iCloud Drive, open it in Files once so that it downloads, then try again.',
        })
      }
    }
    setBusy(null)
    setFailures(bad)
    if (added.length) void navigator.storage?.persist?.().catch(() => false)
    if (added.length === 1 && files.length === 1) onOpen(added[0]!.id)
    else if (added.length) toast(`${added.length} papers added.`)
  }

  const drop = (e: DragEvent) => {
    e.preventDefault()
    setDragOver(false)
    const files = [...e.dataTransfer.files]
    if (files.length) void take(files)
  }

  const reminder =
    s.changesSinceBackup &&
    s.backupReminderDays > 0 &&
    live.length > 0 &&
    Date.now() - (s.lastBackupAt ?? Math.min(...live.map((d) => d.addedAt))) >
      s.backupReminderDays * 86_400_000

  const showInstall = isIos() && !isStandalone() && !s.installHintHidden

  const title =
    shelf.kind === 'status'
      ? STATUS_LABEL[shelf.status]
      : shelf.kind === 'important'
        ? 'Important'
        : shelf.kind === 'folder'
          ? (folders.find((f) => f.id === shelf.id)?.name ?? 'Folder')
          : shelf.kind === 'tag'
            ? shelf.tag
            : shelf.kind === 'trash'
              ? 'Recently deleted'
              : 'All papers'

  return (
    <div
      className="library mat"
      data-drag={dragOver}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          setDragOver(true)
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragOver(false)
      }}
      onDrop={drop}
    >
      <header className="lib-head">
        <h1>
          <Mark /> ResearchLab
        </h1>
        <div className="lib-actions">
          <SaveBadge />
          <IconButton label="Snippets and answers" onClick={onSnippets}>
            <MessageCircleQuestionMark />
          </IconButton>
          <IconButton label="Settings and backup" onClick={() => setDialog('settings')}>
            <SettingsIcon />
          </IconButton>
          <Button
            kind="primary"
            icon={<FilePlus2 />}
            disabled={busy !== null}
            onClick={() => pick.current?.click()}
          >
            {busy ?? 'Import PDF'}
          </Button>
          <input
            ref={pick}
            type="file"
            accept="application/pdf,.pdf,application/zip,.zip"
            multiple
            hidden
            data-testid="import-input"
            onChange={(e) => {
              const files = [...(e.target.files ?? [])]
              e.target.value = ''
              if (files.length) void take(files)
            }}
          />
        </div>
      </header>

      <div className="lib-body">
        <nav className="shelves" aria-label="Shelves">
          <ShelfButton
            on={shelf.kind === 'all'}
            count={live.length}
            icon={<LibraryBig />}
            onClick={() => setShelf({ kind: 'all' })}
          >
            All papers
          </ShelfButton>
          {(Object.keys(STATUS_LABEL) as ReadingStatus[]).map((st) => (
            <ShelfButton
              key={st}
              on={shelf.kind === 'status' && shelf.status === st}
              count={live.filter((d) => d.status === st).length}
              onClick={() => setShelf({ kind: 'status', status: st })}
            >
              {STATUS_LABEL[st]}
            </ShelfButton>
          ))}
          <ShelfButton
            on={shelf.kind === 'important'}
            count={live.filter((d) => d.important).length}
            icon={<Star />}
            onClick={() => setShelf({ kind: 'important' })}
          >
            Important
          </ShelfButton>
          <Folders folders={folders} live={live} shelf={shelf} setShelf={setShelf} />
          {tags.length > 0 && (
            <>
              <h2>Tags</h2>
              {tags.map((t) => (
                <ShelfButton
                  key={t}
                  on={shelf.kind === 'tag' && shelf.tag === t}
                  count={live.filter((d) => d.tags.includes(t)).length}
                  onClick={() => setShelf({ kind: 'tag', tag: t })}
                >
                  {t}
                </ShelfButton>
              ))}
            </>
          )}
          {trashed.length > 0 && (
            <ShelfButton
              on={shelf.kind === 'trash'}
              count={trashed.length}
              icon={<Trash2 />}
              onClick={() => setShelf({ kind: 'trash' })}
            >
              Recently deleted
            </ShelfButton>
          )}
        </nav>

        <main className="papers">
          {showInstall && (
            <div className="notice">
              <div>
                <b>Add ResearchLab to your Home Screen before you import papers.</b>
                <p>
                  In Safari, tap Share, View More, Add to Home Screen, then Add. Then open ResearchLab from
                  its icon. Papers imported here do not move to the Home Screen app, and Safari may erase them
                  if you do not visit for a week.
                </p>
              </div>
              <IconButton
                label="Hide this message"
                onClick={() => updateSettings({ installHintHidden: true })}
              >
                <X />
              </IconButton>
            </div>
          )}
          {reminder && (
            <div className="notice">
              <div>
                <b>
                  {s.lastBackupAt
                    ? `Your last backup was ${formatDay(s.lastBackupAt)}.`
                    : 'You have not made a backup yet.'}
                </b>
                <p>Your papers and marks are only on this device.</p>
              </div>
              <Button kind="primary" onClick={() => setDialog('backup')}>
                Back up now
              </Button>
            </div>
          )}
          {live.length + trashed.length > 0 && (
            <div className="papers-head">
              <h2>{title}</h2>
              <label className="search">
                <Search />
                <input
                  type="search"
                  aria-label="Search papers"
                  placeholder="Search titles and inside papers"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </label>
            </div>
          )}
          {shelf.kind === 'trash' && trashed.length > 0 && (
            <p className="muted">Papers stay here until you delete them for good.</p>
          )}
          {docs && live.length + trashed.length === 0 && (
            <div className="empty">
              <h2>Bring in your first paper</h2>
              <p>Choose a PDF from Files, iCloud Drive or Downloads. It stays on this device.</p>
              <Button
                kind="primary"
                icon={<FilePlus2 />}
                disabled={busy !== null}
                onClick={() => pick.current?.click()}
              >
                {busy ?? 'Import PDF'}
              </Button>
              <p className="muted">
                Moving from another device? Import its backup file with the same button.
              </p>
            </div>
          )}
          {docs && live.length + trashed.length > 0 && shown.length === 0 && (
            <p className="muted">{query ? 'No paper matches your search.' : 'Nothing here yet.'}</p>
          )}
          <ul className="paper-list">
            {shown.map((d) => (
              <PaperRow
                key={d.id}
                doc={d}
                cover={covers?.get(d.id)}
                hit={query.trim() ? inside.get(d.id) : undefined}
                onOpen={(page) => onOpen(d.id, page)}
                onEdit={() => setEditing(d)}
              />
            ))}
          </ul>
        </main>
      </div>

      {dragOver && <div className="drop-hint">Drop PDFs to import them</div>}
      {dialog === 'settings' && (
        <SettingsDialog
          onClose={() => setDialog(null)}
          onBackup={() => setDialog('backup')}
          onRestore={(f) => {
            setDialog(null)
            setRestore(f)
          }}
        />
      )}
      {dialog === 'backup' && <BackupDialog onClose={() => setDialog(null)} />}
      {restore && <RestoreDialog file={restore} onClose={() => setRestore(null)} />}
      {editing && <PaperDialog doc={editing} onClose={() => setEditing(null)} />}
      {failures.length > 0 && (
        <Dialog
          title={
            failures.length === 1
              ? 'This file was not imported'
              : `${failures.length} files were not imported`
          }
          size="small"
          onClose={() => setFailures([])}
        >
          {failures.map((f) => (
            <p key={f.name}>
              <b>{f.name}</b>
              <br />
              {f.message}
            </p>
          ))}
        </Dialog>
      )}
    </div>
  )
}

/** Two crop corners around a line of ink. */
function Mark() {
  return (
    <svg className="mark" viewBox="0 0 32 32" aria-hidden>
      <path d="M4 12V4h8M28 20v8h-8" fill="none" stroke="currentColor" strokeWidth="3.4" />
      <path
        d="M9 21c3-9 6-10 6.5-5s2.5 4 7.5-5"
        fill="none"
        stroke="var(--marker)"
        strokeWidth="3.4"
        strokeLinecap="round"
      />
    </svg>
  )
}

function ShelfButton(p: {
  on: boolean
  count: number
  icon?: React.ReactNode
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button type="button" className="shelf" aria-current={p.on} onClick={p.onClick}>
      {p.icon}
      <span>{p.children}</span>
      <small>{p.count}</small>
    </button>
  )
}

function Folders(p: { folders: FolderRec[]; live: DocRec[]; shelf: Shelf; setShelf: (s: Shelf) => void }) {
  const { folders, live, shelf, setShelf } = p
  const [naming, setNaming] = useState<{ id: Id | null; name: string } | null>(null)
  const saveName = async () => {
    const name = naming?.name.trim()
    if (!naming || !name) return setNaming(null)
    const id = naming.id ?? uid()
    await save(() => db.folders.put({ id, name, updatedAt: Date.now() })).catch(() => undefined)
    noteChange()
    setNaming(null)
    setShelf({ kind: 'folder', id })
  }
  const remove = async (f: FolderRec) => {
    const inside = live.filter((d) => d.folderId === f.id)
    const ok = await confirmAction({
      title: `Delete the folder "${f.name}"?`,
      body: inside.length ? 'The papers in it are kept and stay under All papers.' : 'The folder is empty.',
      action: 'Delete folder',
      danger: true,
    })
    if (!ok) return
    const now = Date.now()
    await save(() =>
      db.transaction('rw', db.folders, db.docs, async () => {
        await db.folders.put({ ...f, deleted: 1, updatedAt: now })
        await db.docs.where('folderId').equals(f.id).modify({ folderId: null, updatedAt: now })
      }),
    ).catch(() => undefined)
    setShelf({ kind: 'all' })
  }
  const current = shelf.kind === 'folder' ? folders.find((f) => f.id === shelf.id) : undefined
  return (
    <>
      <h2>
        Folders
        <IconButton label="New folder" onClick={() => setNaming({ id: null, name: '' })}>
          <FolderPlus />
        </IconButton>
      </h2>
      {folders.map((f) => (
        <div className="shelf-row" key={f.id}>
          <ShelfButton
            on={current?.id === f.id}
            count={live.filter((d) => d.folderId === f.id).length}
            icon={<Folder />}
            onClick={() => setShelf({ kind: 'folder', id: f.id })}
          >
            {f.name}
          </ShelfButton>
          {current?.id === f.id && (
            <Popover
              label={`Folder ${f.name}`}
              align="end"
              button={({ toggle }) => (
                <IconButton label={`Change folder ${f.name}`} onClick={toggle}>
                  <Ellipsis />
                </IconButton>
              )}
            >
              {(close) => (
                <div className="menu">
                  <MenuItem
                    icon={<Pencil />}
                    onClick={() => {
                      close()
                      setNaming({ id: f.id, name: f.name })
                    }}
                  >
                    Rename
                  </MenuItem>
                  <MenuItem
                    icon={<Trash2 />}
                    onClick={() => {
                      close()
                      void remove(f)
                    }}
                  >
                    Delete folder
                  </MenuItem>
                </div>
              )}
            </Popover>
          )}
        </div>
      ))}
      {naming && (
        <Dialog
          title={naming.id ? 'Rename folder' : 'New folder'}
          size="small"
          onClose={() => setNaming(null)}
          footer={
            <Button kind="primary" onClick={() => void saveName()}>
              {naming.id ? 'Rename' : 'Create folder'}
            </Button>
          }
        >
          <label className="field">
            Name
            <input
              autoFocus
              value={naming.name}
              onChange={(e) => setNaming({ ...naming, name: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void saveName()
              }}
            />
          </label>
        </Dialog>
      )}
    </>
  )
}

function PaperRow(p: {
  doc: DocRec
  cover?: string
  hit?: LibraryHit
  onOpen: (page?: number) => void
  onEdit: () => void
}) {
  const { doc, cover, hit, onOpen, onEdit } = p
  const [sending, setSending] = useState(false)
  const m = /^p(\d+)$/.exec(doc.position?.sheetId ?? '')
  const page = m ? Number(m[1]) + 1 : null
  const progress = page && doc.openedAt ? page / doc.pageCount : 0

  const trash = async () => {
    await patchDoc(doc.id, { trashedAt: Date.now() }).catch(() => undefined)
    toast('Moved to Recently deleted.', {
      label: 'Undo',
      run: () => void patchDoc(doc.id, { trashedAt: null }),
    })
  }
  const confirmTrash = async () => {
    if (
      await confirmAction({
        title: 'Delete this paper?',
        body: `"${doc.title}" and its marks move to Recently deleted. You can bring them back from there.`,
        action: 'Delete',
        danger: true,
      })
    )
      await trash()
  }
  const removeForever = async () => {
    if (
      await confirmAction({
        title: 'Delete for good?',
        body: `"${doc.title}", its marks, snippets and saved answers will be removed from this device. This cannot be undone.`,
        action: 'Delete for good',
        danger: true,
      })
    )
      await save(() => deleteDocForever(doc.id)).catch(() => undefined)
  }
  const saveOriginal = async () => {
    const f = await db.files.get(doc.id)
    if (f)
      downloadFile(
        new Blob([f.data], { type: 'application/pdf' }),
        safeFileName(doc.fileName.replace(/\.pdf$/i, ''), 'pdf'),
      )
    else toast('The PDF is not on this device.')
  }

  return (
    <li className="paper">
      <button type="button" className="paper-open" disabled={!!doc.trashedAt} onClick={() => onOpen()}>
        <span className="cover">
          {cover && <img src={cover} alt="" draggable={false} />}
          {progress > 0 && <i style={{ width: `${Math.round(progress * 100)}%` }} />}
        </span>
        <span className="paper-text">
          <b>{doc.title}</b>
          <span className="muted">
            {doc.pageCount} {doc.pageCount === 1 ? 'page' : 'pages'}
            {doc.openedAt ? `, opened ${formatDay(doc.openedAt)}` : ', not opened yet'}
            {page && doc.openedAt ? `, at page ${page}` : ''}
          </span>
          {(doc.important || doc.status || doc.tags.length > 0) && (
            <span className="snip-tags">
              {doc.important && <em className="tag-revisit">Important</em>}
              {doc.status && <em>{STATUS_LABEL[doc.status]}</em>}
              {doc.tags.map((t) => (
                <em key={t}>{t}</em>
              ))}
            </span>
          )}
        </span>
      </button>
      {doc.trashedAt ? (
        <div className="row">
          <Button icon={<ArchiveRestore />} onClick={() => void patchDoc(doc.id, { trashedAt: null })}>
            Bring back
          </Button>
          <Button kind="danger" onClick={() => void removeForever()}>
            Delete for good
          </Button>
        </div>
      ) : (
        <Popover
          label={`Actions for ${doc.title}`}
          align="end"
          button={({ toggle }) => (
            <IconButton label={`Actions for ${doc.title}`} onClick={toggle}>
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
                <MenuItem icon={<Info />} onClick={go(onEdit)}>
                  Rename, folder and tags
                </MenuItem>
                <MenuItem
                  icon={<Star />}
                  onClick={go(() => void patchDoc(doc.id, { important: !doc.important }))}
                >
                  {doc.important ? 'Not important' : 'Mark as important'}
                </MenuItem>
                <MenuItem icon={<FileDown />} onClick={go(() => void saveOriginal())}>
                  Download original PDF
                </MenuItem>
                <MenuItem icon={<HardDriveDownload />} onClick={go(() => setSending(true))}>
                  Send to another device
                </MenuItem>
                <hr />
                <MenuItem icon={<Trash2 />} onClick={go(() => void confirmTrash())}>
                  Delete
                </MenuItem>
              </div>
            )
          }}
        </Popover>
      )}
      {hit && (
        <button type="button" className="inside-hit" onClick={() => onOpen(hit.page)}>
          <b>Page {hit.page + 1}</b> {hit.context}
        </button>
      )}
      {sending && <BackupDialog doc={doc} onClose={() => setSending(false)} />}
    </li>
  )
}
