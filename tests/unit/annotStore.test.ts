import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AnnotStore } from '../../src/lib/annotStore'
import { db } from '../../src/lib/db'
import { saveState } from '../../src/lib/saveStatus'
import type { StrokeAnnot } from '../../src/lib/types'

const mark = (id: string, sheetId = 'p0', createdAt = Date.now()): StrokeAnnot => ({
  id,
  ownerId: 'doc',
  sheetId,
  type: 'pen',
  color: '#d92d2d',
  pts: [1, 1, 0.5, 2, 2, 0.5],
  width: 2,
  opacity: 1,
  createdAt,
  updatedAt: createdAt,
})
const add = (s: AnnotStore, id: string, sheet?: string) => s.apply([{ before: null, after: mark(id, sheet) }])
const ids = (s: AnnotStore) =>
  s
    .all()
    .map((a) => a.id)
    .sort()

beforeEach(async () => {
  await db.annots.clear()
})

describe('AnnotStore', () => {
  it('undoes and redoes one stroke at a time', () => {
    const s = new AnnotStore('doc')
    add(s, 'a')
    add(s, 'b')
    s.undo()
    expect(ids(s)).toEqual(['a'])
    s.redo()
    expect(ids(s)).toEqual(['a', 'b'])
    s.undo()
    s.undo()
    expect(ids(s)).toEqual([])
    expect(s.canUndo).toBe(false)
    expect(s.undo()).toBeNull()
  })

  it('forgets undone steps after a new mark', () => {
    const s = new AnnotStore('doc')
    add(s, 'a')
    s.undo()
    add(s, 'b')
    expect(s.canRedo).toBe(false)
  })

  it('brings back everything one eraser pass removed, in a single undo', () => {
    const s = new AnnotStore('doc')
    add(s, 'a')
    add(s, 'b')
    s.beginGesture()
    s.apply([{ before: s.get('a')!, after: null }])
    s.apply([{ before: s.get('b')!, after: null }])
    s.endGesture()
    expect(ids(s)).toEqual([])
    s.undo()
    expect(ids(s)).toEqual(['a', 'b'])
  })

  it('treats pieces cut and then erased in the same pass as never having existed', () => {
    const s = new AnnotStore('doc')
    add(s, 'a')
    s.beginGesture()
    s.apply([
      { before: s.get('a')!, after: null },
      { before: null, after: mark('piece') },
    ])
    s.apply([{ before: s.get('piece')!, after: null }])
    s.endGesture()
    s.undo()
    expect(ids(s)).toEqual(['a'])
    s.redo()
    expect(ids(s)).toEqual([])
  })

  it('reports the page that an undo changed', () => {
    const s = new AnnotStore('doc')
    add(s, 'a', 'p7')
    expect(s.undo()).toBe('p7')
  })

  it('saves each change and loads it again', async () => {
    const s = new AnnotStore('doc')
    add(s, 'a')
    add(s, 'b')
    s.apply([{ before: s.get('a')!, after: null }])
    await s.flush()
    expect(ids(await AnnotStore.load('doc'))).toEqual(['b'])
    // The erased mark leaves an empty record for merging backups.
    expect(await db.annots.get('a')).toMatchObject({ deleted: 1, pts: [] })
  })

  it('keeps marks that could not be saved and writes them on the next try', async () => {
    const s = new AnnotStore('doc')
    const put = vi
      .spyOn(db.annots, 'bulkPut')
      .mockRejectedValueOnce(new DOMException('full', 'QuotaExceededError'))
    add(s, 'a')
    await expect(s.flush()).rejects.toThrow()
    expect(saveState.get()).toMatchObject({ status: 'problem' })
    expect(saveState.get().message).toMatch(/no room/)
    put.mockRestore()
    await s.flush()
    expect(await db.annots.count()).toBe(1)
    expect(saveState.get().status).toBe('saved')
  })

  it('draws a new mark on its own, without redrawing the page', () => {
    const s = new AnnotStore('doc')
    const seen: string[] = []
    s.subscribeSheet('p0', (e) => seen.push(e.kind))
    add(s, 'a')
    s.undo()
    expect(seen).toEqual(['add', 'redraw'])
  })
})
