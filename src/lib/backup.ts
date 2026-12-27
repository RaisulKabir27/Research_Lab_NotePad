import { db } from './db'
import { looksLikePdf } from './pdf'
import { save } from './saveStatus'
import { settings, updateSettings } from './settings'
import type { Preset } from './prompts'
import type { Annot, BookmarkRec, CoverRec, DocRec, FolderRec, Id, NoteSheetRec, SnippetRec } from './types'
import { ZipBuilder, ZipReader } from './zip'

export const BACKUP_FORMAT = 1

export interface BackupManifest {
  app: 'ResearchLab'
  format: number
  appVersion: string
  createdAt: string
  scope: 'library' | 'paper'
  includesPdfs: boolean
  counts: { papers: number; snippets: number; marks: number }
}

type SnippetMeta = Omit<SnippetRec, 'image'> & { image: string | null }

interface LibraryFile {
  docs: DocRec[]
  folders: FolderRec[]
  sheets: NoteSheetRec[]
  bookmarks: BookmarkRec[]
  snippets: SnippetMeta[]
  covers: CoverRec[]
  presets: Preset[]
  presetsUpdatedAt: number
}

const README = `This is a ResearchLab backup.

To restore it, open ResearchLab, go to Settings, choose "Import a backup" and pick this file.

What is inside:
  pdfs/          your original PDF files, unchanged
  snippets/      pictures of the parts you cropped
  annotations/   your marks, as JSON, in PDF points from the top left of each page
  library.json   titles, folders, tags, note pages, bookmarks, questions and saved answers
  manifest.json  version and date
`

export interface BackupOptions {
  docId?: Id
  includePdfs: boolean
  onProgress?: (done: number, total: number) => void
}

export async function createBackup(opts: BackupOptions): Promise<Blob> {
  const zip = new ZipBuilder()
  const all = await db.docs.toArray()
  const docs = opts.docId ? all.filter((d) => d.id === opts.docId) : all
  const live = docs.filter((d) => !d.deleted)
  const ids = live.map((d) => d.id)
  const [folders, sheets, bookmarks, covers] = await Promise.all([
    db.folders.toArray(),
    db.sheets.where('docId').anyOf(ids).toArray(),
    db.bookmarks.where('docId').anyOf(ids).toArray(),
    db.covers.where('docId').anyOf(ids).toArray(),
  ])
  const snippetIds = await db.snippets.where('docId').anyOf(ids).primaryKeys()
  const snippets: SnippetMeta[] = []
  const total = live.length + snippetIds.length + 1
  let done = 0
  let marks = 0
  const step = async () => {
    opts.onProgress?.(++done, total)
    await new Promise((r) => setTimeout(r, 0))
  }
  const addMarks = async (ownerId: Id) => {
    const annots = await db.annots.where('ownerId').equals(ownerId).toArray()
    if (!annots.length) return
    marks += annots.filter((a) => !a.deleted).length
    zip.add(`annotations/${ownerId}.json`, JSON.stringify(annots))
  }
  for (const id of snippetIds) {
    const s = await db.snippets.get(id)
    if (!s) continue
    const { image, ...rest } = s
    const name = image ? `snippets/${id}.png` : null
    if (image && name) zip.add(name, new Uint8Array(image), false)
    snippets.push({ ...rest, image: name })
    await addMarks(id)
    await step()
  }
  for (const d of live) {
    await addMarks(d.id)
    if (opts.includePdfs) {
      const file = await db.files.get(d.id)
      if (file) zip.add(`pdfs/${d.id}.pdf`, new Uint8Array(file.data), false)
    }
    await step()
  }
  const { presets, presetsUpdatedAt } = settings.get()
  const library: LibraryFile = {
    docs,
    folders,
    sheets,
    bookmarks,
    snippets,
    covers,
    presets,
    presetsUpdatedAt,
  }
  zip.add('library.json', JSON.stringify(library))
  const manifest: BackupManifest = {
    app: 'ResearchLab',
    format: BACKUP_FORMAT,
    appVersion: __APP_VERSION__,
    createdAt: new Date().toISOString(),
    scope: opts.docId ? 'paper' : 'library',
    includesPdfs: opts.includePdfs,
    counts: { papers: live.length, snippets: snippets.filter((s) => !s.deleted).length, marks },
  }
  zip.add('manifest.json', JSON.stringify(manifest, null, 2))
  zip.add('README.txt', README)
  const blob = zip.finish()
  await step()
  return blob
}

export class BackupError extends Error {}

export interface BackupPaper {
  id: Id
  localId: Id | null
  title: string
  state: 'new' | 'merge' | 'deleted-here'
  hasPdf: boolean
}
export interface OpenedBackup {
  manifest: BackupManifest
  library: LibraryFile
  papers: BackupPaper[]
  zip: ZipReader
}

export async function openBackup(blob: Blob): Promise<OpenedBackup> {
  let zip: ZipReader
  let manifest: BackupManifest
  let library: LibraryFile
  try {
    zip = await ZipReader.open(blob)
    manifest = await zip.json<BackupManifest>('manifest.json')
  } catch {
    throw new BackupError('This file is not a ResearchLab backup, or it is incomplete.')
  }
  if (manifest.app !== 'ResearchLab') throw new BackupError('This file is not a ResearchLab backup.')
  if (manifest.format > BACKUP_FORMAT)
    throw new BackupError(
      'This backup was made by a newer version of ResearchLab. Update the app, then try again.',
    )
  try {
    library = await zip.json<LibraryFile>('library.json')
  } catch {
    throw new BackupError('This backup is damaged, so nothing was changed.')
  }
  const local = await db.docs.toArray()
  const papers = library.docs
    .filter((d) => !d.deleted)
    .map((d): BackupPaper => {
      const mine = local.find((l) => l.id === d.id) ?? local.find((l) => !l.deleted && l.sha256 === d.sha256)
      return {
        id: d.id,
        localId: mine?.id ?? null,
        title: d.title,
        state: !mine ? 'new' : mine.deleted || (mine.trashedAt && !d.trashedAt) ? 'deleted-here' : 'merge',
        hasPdf: zip.has(`pdfs/${d.id}.pdf`),
      }
    })
  return { manifest, library, papers, zip }
}

export interface RestoreOptions {
  /** merge: keep the newest version of each mark. replace: make these papers exactly as they were in the backup. */
  mode: 'merge' | 'replace'
  bringBackDeleted: boolean
  onProgress?: (done: number, total: number) => void
}
export interface RestoreReport {
  added: number
  merged: number
  skipped: number
  movedToTrash: number
  missingPdfs: number
}

interface Stamped {
  id: Id
  updatedAt: number
}
const newer = <T extends Stamped>(incoming: T, mine: T | undefined) =>
  !mine || incoming.updatedAt > mine.updatedAt

export async function restoreBackup(b: OpenedBackup, opts: RestoreOptions): Promise<RestoreReport> {
  const { library, zip, papers } = b
  const report: RestoreReport = { added: 0, merged: 0, skipped: 0, movedToTrash: 0, missingPdfs: 0 }
  const docById = new Map(library.docs.map((d) => [d.id, d]))

  await save(() =>
    db.transaction('rw', db.folders, async () => {
      for (const f of library.folders) if (newer(f, await db.folders.get(f.id))) await db.folders.put(f)
    }),
  )

  for (const [i, paper] of papers.entries()) {
    opts.onProgress?.(i, papers.length)
    if (paper.state === 'deleted-here' && !opts.bringBackDeleted) {
      report.skipped++
      continue
    }
    // Read everything from the file first, so that a damaged file cannot leave a paper half restored.
    const incoming = docById.get(paper.id)!
    const id = paper.localId ?? incoming.id
    let pdf: ArrayBuffer | null = null
    const marks: Annot[] = []
    const snippets: SnippetRec[] = []
    try {
      if (paper.hasPdf) {
        pdf = await zip.bytes(`pdfs/${paper.id}.pdf`)
        if (!looksLikePdf(pdf)) throw new Error('bad pdf')
      }
      const readMarks = async (owner: Id, mapped: Id) => {
        if (!zip.has(`annotations/${owner}.json`)) return
        for (const a of await zip.json<Annot[]>(`annotations/${owner}.json`))
          marks.push({ ...a, ownerId: mapped })
      }
      await readMarks(paper.id, id)
      for (const s of library.snippets.filter((x) => x.docId === paper.id)) {
        snippets.push({ ...s, docId: id, image: s.image ? await zip.bytes(s.image) : null })
        await readMarks(s.id, s.id)
      }
    } catch {
      throw new BackupError(
        `The backup is damaged at "${paper.title}". ${i ? `The ${i} papers before it were restored.` : 'Nothing was changed.'}`,
      )
    }

    const mineBefore = await db.docs.get(id)
    await save(() =>
      db.transaction(
        'rw',
        [db.docs, db.files, db.annots, db.sheets, db.bookmarks, db.snippets, db.covers, db.pageText],
        async () => {
          if (opts.mode === 'replace') {
            const old = await db.snippets.where('docId').equals(id).primaryKeys()
            await db.annots
              .where('ownerId')
              .anyOf([id, ...old])
              .delete()
            await db.snippets.where('docId').equals(id).delete()
            await db.sheets.where('docId').equals(id).delete()
            await db.bookmarks.where('docId').equals(id).delete()
          }
          const mine = await db.docs.get(id)
          let doc: DocRec = { ...incoming, id }
          if (mine && !mine.deleted && opts.mode === 'merge') {
            const base = incoming.updatedAt > mine.updatedAt ? doc : mine
            const position =
              (incoming.position?.at ?? 0) > (mine.position?.at ?? 0) ? incoming.position : mine.position
            doc = {
              ...base,
              id,
              position,
              openedAt: Math.max(mine.openedAt ?? 0, incoming.openedAt ?? 0) || null,
            }
          }
          if (paper.state === 'deleted-here') doc = { ...doc, trashedAt: null, updatedAt: Date.now() }
          delete doc.deleted
          await db.docs.put(doc)
          if (pdf && !(await db.files.get(id))) await db.files.put({ id, data: pdf })
          for (const s of snippets) if (newer(s, await db.snippets.get(s.id))) await db.snippets.put(s)
          // A snippet that was deleted later than the backup stays deleted, and so do its marks.
          const gone = new Set(
            (await db.snippets.where('docId').equals(id).toArray()).filter((s) => s.deleted).map((s) => s.id),
          )
          for (const a of marks)
            if (!gone.has(a.ownerId) && newer(a, await db.annots.get(a.id))) await db.annots.put(a)
          for (const n of library.sheets.filter((x) => x.docId === paper.id))
            if (newer(n, await db.sheets.get(n.id))) await db.sheets.put({ ...n, docId: id })
          for (const k of library.bookmarks.filter((x) => x.docId === paper.id))
            if (newer(k, await db.bookmarks.get(k.id))) await db.bookmarks.put({ ...k, docId: id })
          const cover = library.covers.find((c) => c.docId === paper.id)
          if (cover) await db.covers.put({ ...cover, docId: id })
        },
      ),
    )
    if (!mineBefore || mineBefore.deleted) report.added++
    else report.merged++
    if (!(await db.files.get(id))) report.missingPdfs++
  }

  // A paper deleted on the other device goes to "Recently deleted" here, never straight out of the library.
  for (const d of library.docs.filter((x) => x.deleted)) {
    const mine = await db.docs.get(d.id)
    if (mine && !mine.deleted && !mine.trashedAt && d.updatedAt > mine.updatedAt) {
      await save(() => db.docs.update(d.id, { trashedAt: d.updatedAt, updatedAt: d.updatedAt }))
      report.movedToTrash++
    }
  }
  if (library.presetsUpdatedAt > settings.get().presetsUpdatedAt)
    updateSettings({ presets: library.presets, presetsUpdatedAt: library.presetsUpdatedAt })
  opts.onProgress?.(papers.length, papers.length)
  return report
}
