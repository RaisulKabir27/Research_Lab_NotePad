import { beforeEach, describe, expect, it } from 'vitest'
import { BackupError, createBackup, openBackup, restoreBackup } from '../../src/lib/backup'
import { clearEverything, db, deleteDocForever } from '../../src/lib/db'
import { tombstone } from '../../src/lib/annotStore'
import type { Annot, DocRec, SnippetRec, StrokeAnnot } from '../../src/lib/types'
import { ZipBuilder, ZipReader } from '../../src/lib/zip'
import { sample } from './setup'

const T = 1_700_000_000_000
const paper = (id: string, over: Partial<DocRec> = {}): DocRec => ({
  id,
  title: `Paper ${id}`,
  fileName: `${id}.pdf`,
  size: 1,
  sha256: `hash-${id}`,
  pageCount: 4,
  pageSizes: [[612, 792]],
  addedAt: T,
  openedAt: T,
  updatedAt: T,
  folderId: null,
  tags: ['x'],
  status: 'reading',
  important: false,
  takeaway: '',
  margin: 0,
  position: null,
  trashedAt: null,
  ...over,
})
const mark = (id: string, ownerId: string, updatedAt = T, x = 1): StrokeAnnot => ({
  id,
  ownerId,
  sheetId: 'p0',
  type: 'pen',
  color: '#1f5fd6',
  pts: [x, 1, 0.5, 2, 2, 0.5],
  width: 2,
  opacity: 1,
  createdAt: T,
  updatedAt,
})
const snippet = (id: string, docId: string): SnippetRec => ({
  id,
  docId,
  docTitle: 'Paper',
  sheetId: 'p1',
  page: 2,
  kind: 'image',
  title: '',
  tags: ['eq'],
  rects: [[1, 2, 3, 4]],
  text: 'α + β',
  image: new Uint8Array([137, 80, 78, 71]).buffer,
  w: 640,
  h: 200,
  noteSide: 'below',
  noteSize: 260,
  question: 'Why?',
  presetId: 'simple',
  note: '',
  answer: 'Because $x^2$',
  revisit: true,
  asks: [],
  createdAt: T,
  updatedAt: T,
})
async function seed(id = 'A') {
  const data = sample('sample-paper.pdf')
  await db.docs.put(paper(id))
  await db.files.put({ id, data })
  await db.annots.bulkPut([mark('m1', id), mark('s1', 'S')])
  await db.snippets.put(snippet('S', id))
  await db.sheets.put({
    id: 'N',
    docId: id,
    afterPage: 0,
    order: 0,
    paper: 'grid',
    w: 612,
    h: 792,
    createdAt: T,
    updatedAt: T,
  })
  await db.bookmarks.put({ id: 'B', docId: id, sheetId: 'p2', label: 'Results', updatedAt: T })
  await db.folders.put({ id: 'F', name: 'Caches', updatedAt: T })
}
const live = async () =>
  (await db.annots.toArray())
    .filter((a) => !a.deleted)
    .map((a) => a.id)
    .sort()
const merge = { mode: 'merge', bringBackDeleted: true } as const

beforeEach(clearEverything)

describe('backup and restore', () => {
  it('brings everything back on an empty device, byte for byte', async () => {
    await seed()
    const blob = await createBackup({ includePdfs: true })
    await clearEverything()
    const b = await openBackup(blob)
    expect(b.manifest.counts).toEqual({ papers: 1, snippets: 1, marks: 2 })
    expect(b.papers[0]).toMatchObject({ state: 'new', hasPdf: true })
    expect(await restoreBackup(b, merge)).toMatchObject({ added: 1, merged: 0, missingPdfs: 0 })
    expect(new Uint8Array((await db.files.get('A'))!.data)).toEqual(
      new Uint8Array(sample('sample-paper.pdf')),
    )
    expect(await live()).toEqual(['m1', 's1'])
    const s = (await db.snippets.get('S'))!
    expect(s).toMatchObject({ question: 'Why?', answer: 'Because $x^2$', revisit: true })
    expect(new Uint8Array(s.image!)).toEqual(new Uint8Array([137, 80, 78, 71]))
    expect(await db.sheets.get('N')).toMatchObject({ paper: 'grid' })
    expect(await db.bookmarks.get('B')).toMatchObject({ label: 'Results' })
    expect(await db.folders.get('F')).toMatchObject({ name: 'Caches' })
  })

  it('combines work from two devices without losing or repeating anything', async () => {
    await seed()
    const fromPad = await createBackup({ includePdfs: true })
    // Meanwhile, on the PC: one new mark, one changed mark.
    await db.annots.bulkPut([mark('pc', 'A', T + 5), mark('m1', 'A', T + 9, 77)])
    await restoreBackup(await openBackup(fromPad), merge)
    await restoreBackup(await openBackup(fromPad), merge)
    expect(await live()).toEqual(['m1', 'pc', 's1'])
    expect(((await db.annots.get('m1')) as StrokeAnnot).pts[0]).toBe(77)
  })

  it('carries an erased mark to the other device', async () => {
    await seed()
    await db.annots.put(tombstone(mark('m1', 'A'), T + 10))
    const blob = await createBackup({ includePdfs: false })
    await clearEverything()
    await seed()
    await restoreBackup(await openBackup(blob), merge)
    expect(await live()).toEqual(['s1'])
  })

  it('recognises the same PDF imported separately on each device', async () => {
    await seed('A')
    const blob = await createBackup({ includePdfs: true })
    await clearEverything()
    await db.docs.put(paper('OTHER', { sha256: 'hash-A' }))
    await db.files.put({ id: 'OTHER', data: sample('sample-paper.pdf') })
    await db.annots.put(mark('mine', 'OTHER'))
    const b = await openBackup(blob)
    expect(b.papers[0]!.state).toBe('merge')
    await restoreBackup(b, merge)
    expect((await db.docs.toArray()).map((d) => d.id)).toEqual(['OTHER'])
    expect(
      (await db.annots.where('ownerId').equals('OTHER').toArray()).map((a: Annot) => a.id).sort(),
    ).toEqual(['m1', 'mine'])
    expect((await db.snippets.get('S'))!.docId).toBe('OTHER')
  })

  it('can go back to the backup', async () => {
    await seed()
    const blob = await createBackup({ includePdfs: true })
    await db.annots.bulkPut([mark('later', 'A', T + 5), mark('m1', 'A', T + 9, 77)])
    await restoreBackup(await openBackup(blob), { mode: 'replace', bringBackDeleted: true })
    expect(await live()).toEqual(['m1', 's1'])
    expect(((await db.annots.get('m1')) as StrokeAnnot).pts[0]).toBe(1)
  })

  it('asks about papers deleted here, and respects the choice', async () => {
    await seed()
    const blob = await createBackup({ includePdfs: true })
    await deleteDocForever('A')
    expect(await db.annots.count()).toBe(0)
    const b = await openBackup(blob)
    expect(b.papers[0]!.state).toBe('deleted-here')
    expect(await restoreBackup(b, { mode: 'merge', bringBackDeleted: false })).toMatchObject({ skipped: 1 })
    expect((await db.docs.get('A'))!.deleted).toBe(1)
    await restoreBackup(await openBackup(blob), merge)
    expect((await db.docs.get('A'))!.deleted).toBeUndefined()
    expect(await live()).toEqual(['m1', 's1'])
  })

  it('never deletes a paper because another device did: it goes to Recently deleted', async () => {
    await seed()
    await deleteDocForever('A')
    const blob = await createBackup({ includePdfs: true })
    await clearEverything()
    await seed()
    expect(await restoreBackup(await openBackup(blob), merge)).toMatchObject({ movedToTrash: 1 })
    expect((await db.docs.get('A'))!.trashedAt).toBeTruthy()
    expect(await db.files.get('A')).toBeTruthy()
  })

  it('does not leave marks behind for a snippet that was deleted here', async () => {
    await seed()
    const blob = await createBackup({ includePdfs: true })
    await db.snippets.update('S', { deleted: 1, updatedAt: T + 50 })
    await db.annots.where('ownerId').equals('S').delete()
    await restoreBackup(await openBackup(blob), merge)
    expect(await live()).toEqual(['m1'])
  })

  it('refuses files that are not backups, and changes nothing', async () => {
    await seed()
    await expect(openBackup(new Blob(['hello']))).rejects.toThrow(BackupError)
    const other = new ZipBuilder()
    other.add('a.txt', 'x')
    await expect(openBackup(other.finish())).rejects.toThrow(/not a ResearchLab backup/)
    const cut = (await createBackup({ includePdfs: true })).slice(0, 5000)
    await expect(openBackup(cut)).rejects.toThrow(BackupError)
    expect(await live()).toEqual(['m1', 's1'])
  })
})

it('writes ZIP files that it can read back, large and small', async () => {
  const z = new ZipBuilder()
  const big = new Uint8Array(10 * 1024 * 1024).map((_, i) => i * 31)
  z.add('big.bin', big, false)
  z.add('বাংলা.txt', 'নোট')
  const r = await ZipReader.open(z.finish())
  expect(new Uint8Array(await r.bytes('big.bin'))).toEqual(big)
  expect(new TextDecoder().decode(await r.bytes('বাংলা.txt'))).toBe('নোট')
})
