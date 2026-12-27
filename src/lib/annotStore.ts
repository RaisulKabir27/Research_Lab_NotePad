import { db } from './db'
import { save } from './saveStatus'
import type { Annot, Id, SheetId } from './types'

export interface Change {
  before: Annot | null
  after: Annot | null
}
export type SheetEvent = { kind: 'add'; annot: Annot } | { kind: 'redraw' }

const HISTORY_LIMIT = 500

/**
 * All marks on one paper (or one snippet). It holds them in memory for drawing, writes each
 * change to the database straight away, and keeps the undo history.
 */
export class AnnotStore {
  private byId = new Map<Id, Annot>()
  private bySheet = new Map<SheetId, Annot[]>()
  private undoStack: Change[][] = []
  private redoStack: Change[][] = []
  private sheetListeners = new Map<SheetId, Set<(e: SheetEvent) => void>>()
  private listeners = new Set<() => void>()
  private hidden = new Set<Id>()
  private gesture: Map<Id, Change> | null = null
  private dirty = new Map<Id, Annot>()
  private writing: Promise<void> | null = null
  /** Changes on every edit, so React can tell that something moved. */
  version = 0

  constructor(
    readonly ownerId: Id,
    annots: Annot[] = [],
  ) {
    for (const a of annots) if (!a.deleted) this.insert(a)
    for (const list of this.bySheet.values()) list.sort((a, b) => a.createdAt - b.createdAt)
  }

  static async load(ownerId: Id): Promise<AnnotStore> {
    return new AnnotStore(ownerId, await db.annots.where('ownerId').equals(ownerId).toArray())
  }

  private insert(a: Annot) {
    this.byId.set(a.id, a)
    const list = this.bySheet.get(a.sheetId)
    if (list) list.push(a)
    else this.bySheet.set(a.sheetId, [a])
  }

  get(id: Id) {
    return this.byId.get(id)
  }
  sheet(sheetId: SheetId): Annot[] {
    return this.bySheet.get(sheetId) ?? []
  }
  visible(sheetId: SheetId): Annot[] {
    const list = this.sheet(sheetId)
    return this.hidden.size ? list.filter((a) => !this.hidden.has(a.id)) : list
  }
  all(): Annot[] {
    return [...this.byId.values()]
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }
  subscribeSheet(sheetId: SheetId, fn: (e: SheetEvent) => void) {
    let set = this.sheetListeners.get(sheetId)
    if (!set) this.sheetListeners.set(sheetId, (set = new Set()))
    set.add(fn)
    return () => {
      set.delete(fn)
    }
  }
  private emitSheet(sheetId: SheetId, e: SheetEvent) {
    for (const fn of this.sheetListeners.get(sheetId) ?? []) fn(e)
  }

  /** Leave some marks out of the drawing while they are being dragged. */
  hide(ids: Id[]) {
    const sheets = new Set<SheetId>()
    for (const id of [...ids, ...this.hidden]) {
      const a = this.byId.get(id)
      if (a) sheets.add(a.sheetId)
    }
    this.hidden = new Set(ids)
    for (const s of sheets) this.emitSheet(s, { kind: 'redraw' })
  }

  private put(change: Change, now: number): Change {
    const { before, after } = change
    const touched = new Set<SheetId>()
    if (before) {
      const list = this.bySheet.get(before.sheetId)
      const i = list ? list.findIndex((a) => a.id === before.id) : -1
      touched.add(before.sheetId)
      if (list && i >= 0) {
        if (after && after.sheetId === before.sheetId) {
          const next = { ...after, updatedAt: now }
          list[i] = next
          this.byId.set(next.id, next)
          this.dirty.set(next.id, next)
          this.emitSheet(before.sheetId, { kind: 'redraw' })
          return { before, after: next }
        }
        list.splice(i, 1)
      }
      this.byId.delete(before.id)
      if (!after) this.dirty.set(before.id, tombstone(before, now))
    }
    let stored: Annot | null = null
    if (after) {
      stored = { ...after, updatedAt: now }
      this.insert(stored)
      const list = this.bySheet.get(stored.sheetId)!
      const last = list[list.length - 2]
      const inOrder = !last || last.createdAt <= stored.createdAt
      if (!inOrder) list.sort((a, b) => a.createdAt - b.createdAt)
      this.dirty.set(stored.id, stored)
      if (!before && inOrder) this.emitSheet(stored.sheetId, { kind: 'add', annot: stored })
      else touched.add(stored.sheetId)
    }
    for (const s of touched) this.emitSheet(s, { kind: 'redraw' })
    return { before, after: stored }
  }

  /** Apply a change as one undo step. Inside a gesture, the whole gesture is one step. */
  apply(changes: Change[]) {
    if (!changes.length) return
    const now = Date.now()
    const done = changes.map((c) => this.put(c, now))
    if (this.gesture) {
      for (const c of done) {
        const id = (c.before ?? c.after)!.id
        const seen = this.gesture.get(id)
        if (seen) this.gesture.set(id, { before: seen.before, after: c.after })
        else this.gesture.set(id, c)
      }
    } else this.record(done)
    this.changed()
  }

  beginGesture() {
    this.gesture ??= new Map()
  }
  endGesture() {
    const g = this.gesture
    this.gesture = null
    if (!g) return
    const step = [...g.values()].filter((c) => c.before || c.after)
    if (step.length) this.record(step)
    this.changed()
  }

  private record(step: Change[]) {
    this.undoStack.push(step)
    if (this.undoStack.length > HISTORY_LIMIT) this.undoStack.shift()
    this.redoStack = []
  }

  get canUndo() {
    return this.undoStack.length > 0
  }
  get canRedo() {
    return this.redoStack.length > 0
  }

  /** Returns the sheet that changed, so the reader can bring it into view. */
  undo(): SheetId | null {
    const step = this.undoStack.pop()
    if (!step) return null
    const now = Date.now()
    for (const c of [...step].reverse()) this.put({ before: this.current(c.after), after: c.before }, now)
    this.redoStack.push(step)
    this.changed()
    return (step[0]!.before ?? step[0]!.after)!.sheetId
  }
  redo(): SheetId | null {
    const step = this.redoStack.pop()
    if (!step) return null
    const now = Date.now()
    for (const c of step) this.put({ before: this.current(c.before), after: c.after }, now)
    this.undoStack.push(step)
    this.changed()
    return (step[0]!.before ?? step[0]!.after)!.sheetId
  }
  private current(a: Annot | null): Annot | null {
    return a ? (this.byId.get(a.id) ?? null) : null
  }

  private changed() {
    this.version++
    for (const fn of [...this.listeners]) fn()
    void this.flush().catch(() => undefined)
  }

  /** Write everything that is not on disk yet. Rejects if the browser refuses. */
  flush(): Promise<void> {
    if (this.writing) return this.writing.then(() => (this.dirty.size ? this.flush() : undefined))
    if (!this.dirty.size) return Promise.resolve()
    const batch = this.dirty
    this.dirty = new Map()
    this.writing = save(async () => {
      await db.annots.bulkPut([...batch.values()])
    })
      .catch((e: unknown) => {
        // Keep the unsaved marks so that the next change, or a backup, includes them.
        for (const [id, a] of batch) if (!this.dirty.has(id)) this.dirty.set(id, a)
        throw e
      })
      .finally(() => {
        this.writing = null
      })
    const run = this.writing
    return run.then(() => (this.dirty.size ? this.flush() : undefined))
  }
}

/** Deleted marks leave a small record, so that merging a backup from another device does not bring them back. */
export function tombstone(a: Annot, now: number): Annot {
  const base = {
    id: a.id,
    ownerId: a.ownerId,
    sheetId: a.sheetId,
    color: a.color,
    createdAt: a.createdAt,
    updatedAt: now,
    deleted: 1 as const,
  }
  return { ...base, type: 'pen', pts: [], width: 0, opacity: 0 }
}
