import Dexie, { type Table } from 'dexie'
import type {
  Annot,
  BookmarkRec,
  CoverRec,
  DocRec,
  FileRec,
  FolderRec,
  Id,
  NoteSheetRec,
  PageTextRec,
  SnippetRec,
} from './types'

export class ResearchLabDb extends Dexie {
  docs!: Table<DocRec, Id>
  files!: Table<FileRec, Id>
  annots!: Table<Annot, Id>
  sheets!: Table<NoteSheetRec, Id>
  bookmarks!: Table<BookmarkRec, Id>
  snippets!: Table<SnippetRec, Id>
  folders!: Table<FolderRec, Id>
  pageText!: Table<PageTextRec, [Id, number]>
  covers!: Table<CoverRec, Id>
  settings!: Table<{ key: string; value: unknown }, string>

  constructor(name = 'researchlab') {
    super(name)
    // Never edit a published version block. Add `this.version(2).stores(...).upgrade(...)`
    // below it, so that people who update the app keep their work.
    this.version(1).stores({
      docs: 'id, openedAt, folderId',
      files: 'id',
      annots: 'id, ownerId, [ownerId+sheetId]',
      sheets: 'id, docId',
      bookmarks: 'id, docId',
      snippets: 'id, docId, updatedAt',
      folders: 'id',
      pageText: '[docId+page], docId',
      covers: 'docId',
      settings: 'key',
    })
  }
}

export const db = new ResearchLabDb()

/** Browser errors do not all inherit from Error, so look at the name only. */
export const errorName = (e: unknown): string =>
  typeof e === 'object' && e !== null && 'name' in e ? String((e as { name: unknown }).name) : ''

export function isQuotaError(e: unknown): boolean {
  if (typeof e !== 'object' || e === null) return false
  const { message, inner } = e as { message?: unknown; inner?: unknown }
  return (
    errorName(e) === 'QuotaExceededError' ||
    /quota/i.test(String(message ?? '')) ||
    (inner !== e && isQuotaError(inner))
  )
}

/** Remove a paper and everything that belongs to it, leaving only a marker that it was deleted. */
export async function deleteDocForever(id: Id): Promise<void> {
  await db.transaction(
    'rw',
    [db.docs, db.files, db.annots, db.sheets, db.bookmarks, db.snippets, db.pageText, db.covers],
    async () => {
      const snippetIds = await db.snippets.where('docId').equals(id).primaryKeys()
      await db.annots
        .where('ownerId')
        .anyOf([id, ...snippetIds])
        .delete()
      await db.snippets.where('docId').equals(id).delete()
      await db.sheets.where('docId').equals(id).delete()
      await db.bookmarks.where('docId').equals(id).delete()
      await db.pageText.where('docId').equals(id).delete()
      await db.covers.delete(id)
      await db.files.delete(id)
      const doc = await db.docs.get(id)
      if (doc)
        await db.docs.put({
          ...doc,
          deleted: 1,
          takeaway: '',
          tags: [],
          position: null,
          updatedAt: Date.now(),
        })
    },
  )
}

export async function clearEverything(): Promise<void> {
  await db.transaction('rw', db.tables, async () => {
    for (const t of db.tables) await t.clear()
  })
}
