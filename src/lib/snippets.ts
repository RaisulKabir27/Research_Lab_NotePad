import { useCallback, useEffect, useRef, useState } from 'react'
import { db } from './db'
import { save } from './saveStatus'
import { noteChange } from './settings'
import type { Annot, Id, SnippetRec } from './types'

export async function putSnippet(s: SnippetRec, annots: Annot[] = []): Promise<void> {
  await save(() =>
    db.transaction('rw', db.snippets, db.annots, async () => {
      await db.snippets.put(s)
      if (annots.length) await db.annots.bulkPut(annots)
    }),
  )
  noteChange()
}

export async function deleteSnippet(id: Id): Promise<void> {
  const now = Date.now()
  await save(() =>
    db.transaction('rw', db.snippets, db.annots, async () => {
      const s = await db.snippets.get(id)
      if (!s) return
      // The record stays, emptied, so that a backup from another device does not bring it back.
      await db.snippets.put({
        ...s,
        deleted: 1,
        image: null,
        text: '',
        answer: '',
        note: '',
        question: '',
        updatedAt: now,
      })
      await db.annots.where('ownerId').equals(id).delete()
    }),
  )
  noteChange()
}

/** Edit one snippet. Typing is saved shortly after each change, and at once when the view closes. */
export function useSnippet(id: Id): {
  snippet: SnippetRec | null | undefined
  patch: (p: Partial<SnippetRec>) => void
  flush: () => Promise<void>
} {
  const [snippet, setSnippet] = useState<SnippetRec | null>()
  const cur = useRef<SnippetRec | null>(null)
  const pending = useRef<Partial<SnippetRec> | null>(null)
  const timer = useRef(0)

  const flush = useCallback(async () => {
    clearTimeout(timer.current)
    const changes = pending.current
    pending.current = null
    if (!changes) return
    await save(() => db.snippets.update(id, { ...changes, updatedAt: Date.now() })).catch(() => {
      pending.current = { ...changes, ...pending.current }
    })
    noteChange()
  }, [id])

  const patch = useCallback(
    (p: Partial<SnippetRec>) => {
      if (!cur.current) return
      cur.current = { ...cur.current, ...p }
      setSnippet(cur.current)
      pending.current = { ...pending.current, ...p }
      clearTimeout(timer.current)
      timer.current = window.setTimeout(() => void flush(), 350)
    },
    [flush],
  )

  useEffect(() => {
    let gone = false
    void db.snippets.get(id).then((s) => {
      if (gone) return
      cur.current = s && !s.deleted ? s : null
      setSnippet(cur.current)
    })
    const onHide = () => void flush()
    window.addEventListener('pagehide', onHide)
    document.addEventListener('visibilitychange', onHide)
    return () => {
      gone = true
      window.removeEventListener('pagehide', onHide)
      document.removeEventListener('visibilitychange', onHide)
      void flush()
    }
  }, [id, flush])

  return { snippet, patch, flush }
}
