import { ClipboardPaste, PenLine } from 'lucide-react'
import { useEffect, useState } from 'react'
import { renderMarkdown } from '../lib/markdown'
import { Button, toast } from './ui'

export function Markdown({ source }: { source: string }) {
  const [html, setHtml] = useState('')
  useEffect(() => {
    let gone = false
    void renderMarkdown(source).then((h) => {
      if (!gone) setHtml(h)
    })
    return () => {
      gone = true
    }
  }, [source])
  // renderMarkdown cleans the HTML.
  return <div className="markdown" dangerouslySetInnerHTML={{ __html: html }} />
}

/** The reply from the AI app, pasted or dragged back so that it stays with the snippet. */
export function AnswerBox({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [editing, setEditing] = useState(false)
  const show = value.trim() !== '' && !editing
  const paste = async () => {
    try {
      const text = (await navigator.clipboard.readText()).trim()
      if (!text) toast('Nothing to paste. Copy the answer in Claude or ChatGPT first.')
      else {
        onChange(value.trim() ? `${value.trim()}\n\n---\n\n${text}` : text)
        setEditing(false)
      }
    } catch {
      setEditing(true)
      toast('Press and hold in the box, then tap Paste.')
    }
  }
  return (
    <div className="answer">
      <div className="answer-actions">
        <Button icon={<ClipboardPaste />} onClick={() => void paste()}>
          {value.trim() ? 'Paste another answer' : 'Paste answer'}
        </Button>
        {value.trim() && (
          <Button kind="quiet" icon={editing ? undefined : <PenLine />} onClick={() => setEditing((e) => !e)}>
            {editing ? 'Done editing' : 'Edit'}
          </Button>
        )}
      </div>
      {show ? (
        <Markdown source={value} />
      ) : (
        <textarea
          aria-label="Answer"
          rows={8}
          value={value}
          placeholder="Copy the answer in Claude or ChatGPT and paste it here, or drag it across."
          onChange={(e) => onChange(e.target.value)}
          onFocus={() => setEditing(true)}
          onBlur={() => setEditing(false)}
        />
      )}
    </div>
  )
}
