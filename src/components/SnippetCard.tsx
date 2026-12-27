import { memo, useEffect, useState } from 'react'
import { canvasBlob, composeSnippet } from '../lib/crop'
import { db } from '../lib/db'
import type { SnippetRec } from '../lib/types'

export const SnippetCard = memo(function SnippetCard(p: {
  snippet: SnippetRec
  showPaper?: boolean
  onOpen: () => void
}) {
  const { snippet: s } = p
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (s.kind !== 'image') return
    let gone = false
    let made = ''
    void (async () => {
      const annots = (await db.annots.where('ownerId').equals(s.id).toArray())
        .filter((a) => !a.deleted)
        .sort((a, b) => a.createdAt - b.createdAt)
      const c = await composeSnippet(s, annots, { question: '', showSource: false, maxEdge: 560 })
      const blob = await canvasBlob(c)
      c.width = c.height = 0
      if (gone) return
      made = URL.createObjectURL(blob)
      setUrl(made)
    })().catch(() => undefined)
    return () => {
      gone = true
      if (made) URL.revokeObjectURL(made)
    }
  }, [s])
  return (
    <button type="button" className="snip-card" onClick={p.onOpen}>
      {s.kind === 'image' ? (
        <span className="snip-pic">{url && <img src={url} alt="" loading="lazy" draggable={false} />}</span>
      ) : (
        <q className="snip-text">{s.text}</q>
      )}
      <span className="snip-info">
        <b>{s.title || s.question || (s.page === null ? 'From my notes' : `Page ${s.page}`)}</b>
        <small>
          {p.showPaper && `${s.docTitle}, `}
          {s.page === null ? 'notes' : `page ${s.page}`}
        </small>
        {(s.revisit || s.answer || s.tags.length > 0) && (
          <span className="snip-tags">
            {s.revisit && <em className="tag-revisit">Revisit</em>}
            {s.answer && <em className="tag-answer">Answered</em>}
            {s.tags.map((t) => (
              <em key={t}>{t}</em>
            ))}
          </span>
        )}
      </span>
    </button>
  )
})
