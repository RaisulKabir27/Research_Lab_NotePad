import { db } from './db'
import {
  getPage,
  openPdf,
  pageWords,
  pdfTitle,
  readPageSizes,
  releaseCanvas,
  renderPage,
  type PDFDocumentProxy,
} from './pdf'
import { save } from './saveStatus'
import { noteChange } from './settings'
import { foldText, joinWords } from './text'
import { uid, type DocRec, type Id } from './types'

export async function sha256(data: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

export type ImportResult = { kind: 'added' | 'duplicate' | 'restored'; doc: DocRec }

/** Read a PDF into the library. The original bytes are stored as they are and never changed. */
export async function importPdf(file: File, folderId: Id | null = null): Promise<ImportResult> {
  const data = await file.arrayBuffer()
  const pdf = await openPdf(data)
  let busy = false
  try {
    const hash = await sha256(data)
    const same = (await db.docs.toArray()).find((d) => !d.deleted && d.sha256 === hash)
    if (same) {
      const fileMissing = !(await db.files.get(same.id))
      if (fileMissing) await save(() => db.files.put({ id: same.id, data }))
      if (same.trashedAt || fileMissing) {
        const doc = { ...same, trashedAt: null, updatedAt: Date.now() }
        await save(() => db.docs.put(doc))
        return { kind: 'restored', doc }
      }
      return { kind: 'duplicate', doc: same }
    }
    const now = Date.now()
    const doc: DocRec = {
      id: uid(),
      title: await pdfTitle(pdf, file.name),
      fileName: file.name || 'paper.pdf',
      size: data.byteLength,
      sha256: hash,
      pageCount: pdf.numPages,
      pageSizes: await readPageSizes(pdf),
      addedAt: now,
      openedAt: null,
      updatedAt: now,
      folderId,
      tags: [],
      status: 'to-read',
      important: false,
      takeaway: '',
      margin: 0,
      position: null,
      trashedAt: null,
    }
    await save(() =>
      db.transaction('rw', db.docs, db.files, async () => {
        await db.files.put({ id: doc.id, data })
        await db.docs.put(doc)
      }),
    )
    noteChange()
    // The paper is safe now. Its cover may take longer: browsers do not draw while the app is in the background.
    busy = true
    void addCover(doc.id, pdf).finally(() => void pdf.loadingTask.destroy())
    return { kind: 'added', doc }
  } finally {
    if (!busy) void pdf.loadingTask.destroy()
  }
}

/** Draw and save a paper's cover, unless it has one. */
export async function addCover(docId: Id, pdf: PDFDocumentProxy): Promise<void> {
  try {
    if (await db.covers.get(docId)) return
    const dataUrl = await makeCover(pdf)
    if (dataUrl) await db.covers.put({ docId, dataUrl })
  } catch {
    // The library shows a blank cover, and it is tried again when the paper is opened.
  }
}

export async function makeCover(pdf: PDFDocumentProxy): Promise<string | null> {
  const page = await getPage(pdf, 0)
  const { width } = page.getViewport({ scale: 1 })
  const canvas = await renderPage(pdf, 0, 240 / width).promise
  if (!canvas) return null
  const url = canvas.toDataURL('image/jpeg', 0.8)
  releaseCanvas(canvas)
  return url
}

export async function patchDoc(id: Id, patch: Partial<DocRec>, touch = true): Promise<void> {
  await save(() => db.docs.update(id, touch ? { ...patch, updatedAt: Date.now() } : patch))
  if (touch) noteChange()
}

const indexing = new Set<Id>()

/** Save the paper's words in the background, so that library search can look inside papers. */
export async function indexText(doc: DocRec, pdf: PDFDocumentProxy, stopped: () => boolean): Promise<void> {
  if (indexing.has(doc.id)) return
  indexing.add(doc.id)
  try {
    const done = new Set((await db.pageText.where('docId').equals(doc.id).toArray()).map((r) => r.page))
    for (let i = 0; i < pdf.numPages; i++) {
      if (stopped()) return
      if (done.has(i)) continue
      const text = joinWords(await pageWords(pdf, i))
      if (stopped()) return
      await db.pageText.put({ docId: doc.id, page: i, text })
      await new Promise((r) => setTimeout(r, 15))
    }
  } catch {
    // Search inside this paper stays incomplete; it is retried next time the paper opens.
  } finally {
    indexing.delete(doc.id)
  }
}

export interface LibraryHit {
  docId: Id
  page: number
  context: string
}

/** Papers whose text contains the phrase, with the first place it occurs. */
export async function searchInsidePapers(query: string, limit = 60): Promise<Map<Id, LibraryHit>> {
  const q = foldText(query).replace(/\s+/g, ' ').trim()
  const hits = new Map<Id, LibraryHit>()
  if (q.length < 3) return hits
  await db.pageText
    .toCollection()
    .until(() => hits.size >= limit)
    .each((row) => {
      if (hits.has(row.docId)) return
      const at = foldText(row.text).indexOf(q)
      if (at < 0) return
      const from = Math.max(0, at - 50)
      hits.set(row.docId, {
        docId: row.docId,
        page: row.page,
        context: `${from ? '…' : ''}${row.text.slice(from, at + q.length + 70).trim()}…`,
      })
    })
  return hits
}
