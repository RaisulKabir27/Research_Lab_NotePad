import { ChevronLeft, Search } from 'lucide-react'
import { useMemo, useState } from 'react'
import { db } from '../lib/db'
import { foldText } from '../lib/text'
import type { Id, SnippetRec } from '../lib/types'
import { SnippetCard } from './SnippetCard'
import { SnippetWorkspace } from './SnippetWorkspace'
import { IconButton, Segmented, useLive } from './ui'

type Filter = 'all' | 'revisit' | 'open' | 'answered'

export function SnippetsView(p: { onExit: () => void; onOpenPaper: (id: Id, page?: number) => void }) {
  const snippets = useLive(async () => {
    const gone = new Set((await db.docs.toArray()).filter((d) => d.deleted || d.trashedAt).map((d) => d.id))
    return (await db.snippets.orderBy('updatedAt').reverse().toArray()).filter(
      (s) => !s.deleted && !gone.has(s.docId),
    )
  }, [])
  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState<Id | null>(null)
  const shown = useMemo(() => {
    const q = foldText(query.trim())
    return (snippets ?? []).filter(
      (s) =>
        (filter === 'all' ||
          (filter === 'revisit' && s.revisit) ||
          (filter === 'open' && !s.answer) ||
          (filter === 'answered' && s.answer)) &&
        (!q ||
          foldText([s.title, s.question, s.text, s.answer, s.note, s.docTitle, ...s.tags].join(' ')).includes(
            q,
          )),
    )
  }, [snippets, filter, query])
  const openPaper = (s: SnippetRec) => p.onOpenPaper(s.docId, s.page === null ? undefined : s.page - 1)
  return (
    <div className="snippets-view mat">
      <header className="lib-head">
        <IconButton label="Library" onClick={p.onExit}>
          <ChevronLeft />
        </IconButton>
        <h1>Snippets</h1>
      </header>
      <div className="snip-filters">
        <Segmented<Filter>
          label="Show"
          value={filter}
          options={[
            { value: 'all', label: 'All' },
            { value: 'revisit', label: 'To revisit' },
            { value: 'open', label: 'No answer yet' },
            { value: 'answered', label: 'Answered' },
          ]}
          onChange={setFilter}
        />
        <label className="search">
          <Search />
          <input
            type="search"
            aria-label="Search snippets"
            placeholder="Search questions and answers"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
      </div>
      {snippets && shown.length === 0 && (
        <p className="muted pad">
          {snippets.length
            ? 'No snippet matches.'
            : 'Crop a figure or select a passage in a paper, and it is kept here with its question and answer.'}
        </p>
      )}
      <div className="snip-grid">
        {shown.map((s) => (
          <SnippetCard key={s.id} snippet={s} showPaper onOpen={() => setOpen(s.id)} />
        ))}
      </div>
      {open && <SnippetWorkspace key={open} id={open} onClose={() => setOpen(null)} onSource={openPaper} />}
    </div>
  )
}
