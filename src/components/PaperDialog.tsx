import { useState } from 'react'
import { db } from '../lib/db'
import { patchDoc } from '../lib/library'
import type { DocRec, ReadingStatus } from '../lib/types'
import { renameInSnippets, TagField } from './SnippetWorkspace'
import { Button, Dialog, formatDay, formatSize, Segmented, Switch, useLive } from './ui'

export function PaperDialog({ doc, onClose }: { doc: DocRec; onClose: () => void }) {
  const [title, setTitle] = useState(doc.title)
  const [takeaway, setTakeaway] = useState(doc.takeaway)
  const [tags, setTags] = useState(doc.tags)
  const [status, setStatus] = useState<ReadingStatus | 'none'>(doc.status ?? 'none')
  const [important, setImportant] = useState(doc.important)
  const [folderId, setFolderId] = useState(doc.folderId ?? '')
  const folders = useLive(() => db.folders.filter((f) => !f.deleted).sortBy('name'), []) ?? []

  const done = async () => {
    const name = title.trim() || doc.title
    await patchDoc(doc.id, {
      title: name,
      takeaway,
      tags,
      status: status === 'none' ? null : status,
      important,
      folderId: folderId || null,
    }).catch(() => undefined)
    if (name !== doc.title) await renameInSnippets(doc.id, name)
    onClose()
  }
  return (
    <Dialog
      title="Paper details"
      onClose={() => void done()}
      footer={
        <Button kind="primary" onClick={() => void done()}>
          Done
        </Button>
      }
    >
      <label className="field">
        Title
        <textarea rows={2} value={title} onChange={(e) => setTitle(e.target.value.replace(/\n/g, ' '))} />
      </label>
      <Segmented
        label="Reading status"
        value={status}
        options={[
          { value: 'none', label: 'None' },
          { value: 'to-read', label: 'To read' },
          { value: 'reading', label: 'Reading' },
          { value: 'reviewed', label: 'Reviewed' },
        ]}
        onChange={setStatus}
      />
      <Switch label="Important" checked={important} onChange={setImportant} />
      <label className="field">
        Folder
        <select value={folderId} onChange={(e) => setFolderId(e.target.value)}>
          <option value="">No folder</option>
          {folders.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </select>
      </label>
      <TagField tags={tags} onChange={setTags} />
      <label className="field">
        Takeaway
        <textarea
          rows={5}
          value={takeaway}
          placeholder="What is this paper about, and what do you want to remember?"
          onChange={(e) => setTakeaway(e.target.value)}
        />
      </label>
      <p className="muted small">
        {doc.pageCount} {doc.pageCount === 1 ? 'page' : 'pages'}, {formatSize(doc.size)}, added{' '}
        {formatDay(doc.addedAt)}. File: {doc.fileName}
      </p>
    </Dialog>
  )
}
