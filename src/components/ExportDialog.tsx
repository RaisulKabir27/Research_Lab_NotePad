import { FileDown, Share } from 'lucide-react'
import { useState } from 'react'
import type { AnnotStore } from '../lib/annotStore'
import { canvasBlob, renderRegion } from '../lib/crop'
import { db } from '../lib/db'
import type { PageChoice } from '../lib/exportPdf'
import { annotBounds, drawAnnots } from '../lib/ink'
import type { PDFDocumentProxy } from '../lib/pdf'
import { whenSaved } from '../lib/saveStatus'
import { canShareFile, downloadFile, safeFileName, shareFile } from '../lib/share'
import type { SheetInfo } from '../lib/sheets'
import type { DocRec } from '../lib/types'
import { Button, Dialog, formatSize, Segmented, toast } from './ui'

type What = 'marked' | 'original' | 'notes'

export function ExportDialog(p: {
  doc: DocRec
  sheets: SheetInfo[]
  store: AnnotStore
  pdf: PDFDocumentProxy
  onClose: () => void
}) {
  const { doc, sheets, store, pdf } = p
  const [what, setWhat] = useState<What>('marked')
  const [pages, setPages] = useState<'all' | 'marked' | 'range'>('all')
  const [range, setRange] = useState('')
  const [progress, setProgress] = useState<number | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [error, setError] = useState('')
  const [offerPictures, setOfferPictures] = useState(false)
  const marks = (id: string) => store.sheet(id)
  const markCount = store.all().length

  const reset = () => {
    setFile(null)
    setError('')
    setOfferPictures(false)
  }

  const make = async (asPictures = false) => {
    reset()
    setProgress(0)
    try {
      // Anything still being written is written first.
      await store.flush()
      await whenSaved()
      if (what === 'notes') {
        const { exportNotes } = await import('../lib/notesExport')
        const blob = await exportNotes(doc)
        setFile(new File([blob], safeFileName(`${doc.title} notes`, 'html'), { type: 'text/html' }))
        return
      }
      const rec = await db.files.get(doc.id)
      if (!rec) throw new Error('The PDF is not on this device.')
      if (what === 'original') {
        setFile(
          new File([rec.data], safeFileName(doc.fileName.replace(/\.pdf$/i, ''), 'pdf'), {
            type: 'application/pdf',
          }),
        )
        return
      }
      const lib = await import('../lib/exportPdf')
      let choice: PageChoice = { kind: 'all' }
      if (pages === 'marked') choice = { kind: 'marked' }
      if (pages === 'range') {
        const list = lib.parsePageRange(range, doc.pageCount)
        if (!list) return setError(`Enter pages like 1-3, 8. This paper has ${doc.pageCount} pages.`)
        choice = { kind: 'range', pages: list }
      }
      const chosen = lib.chosenSheets({ sheets, marks, pages: choice })
      if (!chosen.length) return setError('No page has marks yet. Choose all pages instead.')
      const onProgress = (d: number, t: number) => setProgress(d / Math.max(1, t))
      let bytes: Uint8Array
      try {
        bytes = asPictures
          ? await lib.exportAsPictures(
              chosen,
              async (sheet) => {
                const margin = lib.usedMargin(sheet, marks(sheet.id))
                const w = sheet.w + margin
                const res = Math.min(2.4, 3000 / Math.max(w, sheet.h))
                const canvas = await renderRegion(pdf, sheet, [0, 0, w, sheet.h], res)
                const ctx = canvas.getContext('2d')!
                ctx.setTransform(res, 0, 0, res, 0, 0)
                drawAnnots(ctx, marks(sheet.id))
                const jpeg = await (await canvasBlob(canvas, 'image/jpeg', 0.88)).arrayBuffer()
                canvas.width = canvas.height = 0
                return { jpeg, w, h: sheet.h }
              },
              onProgress,
            )
          : await lib.exportAnnotatedPdf({ original: rec.data, sheets, marks, pages: choice, onProgress })
      } catch (e) {
        if (e instanceof lib.ExportStructureError) {
          setOfferPictures(true)
          return
        }
        throw e
      }
      setFile(
        new File([bytes as Uint8Array<ArrayBuffer>], safeFileName(`${doc.title} marked`, 'pdf'), {
          type: 'application/pdf',
        }),
      )
    } catch (e) {
      if (import.meta.env.DEV) console.error(e)
      setError(
        'The export did not finish. Your paper and marks are unchanged. Try again, or export fewer pages.',
      )
    } finally {
      setProgress(null)
    }
  }

  const outside = sheets.some(
    (s) => s.kind === 'pdf' && s.mr === 0 && marks(s.id).some((a) => annotBounds(a)[0] > s.w),
  )

  return (
    <Dialog title="Export" onClose={p.onClose}>
      <Segmented<What>
        label="What to export"
        value={what}
        options={[
          { value: 'marked', label: 'PDF with my marks' },
          { value: 'original', label: 'Original PDF' },
          { value: 'notes', label: 'Snippets and answers' },
        ]}
        onChange={(v) => {
          setWhat(v)
          reset()
        }}
      />
      {what === 'marked' && (
        <>
          <p>
            {markCount
              ? 'Makes a new PDF with your marks, margin notes and note pages drawn on it. The text of the paper can still be searched and copied.'
              : 'You have not marked this paper yet, so the new PDF will look like the original.'}{' '}
            Marks in the exported file are fixed in place. You can keep editing them here.
            {outside && ' Notes in the hidden margin are included.'}
          </p>
          <Segmented
            label="Pages"
            value={pages}
            options={[
              { value: 'all', label: 'All pages' },
              { value: 'marked', label: 'Only pages with marks' },
              { value: 'range', label: 'Choose pages' },
            ]}
            onChange={(v) => {
              setPages(v)
              reset()
            }}
          />
          {pages === 'range' && (
            <label className="field">
              Pages
              <input
                value={range}
                placeholder="1-3, 8"
                onChange={(e) => {
                  setRange(e.target.value)
                  reset()
                }}
              />
            </label>
          )}
        </>
      )}
      {what === 'original' && <p>The PDF exactly as you imported it, without your marks.</p>}
      {what === 'notes' && (
        <p>
          One page with your takeaway and every crop, question and saved answer. It opens in Safari or any
          browser, and can be printed.
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {offerPictures && (
        <div className="notice" role="alert">
          <p>
            This PDF is built in a way that cannot be written on directly. ResearchLab can export each page as
            a picture instead. It will look the same, but its text cannot be selected.
          </p>
          <Button kind="primary" onClick={() => void make(true)}>
            Export as pictures
          </Button>
        </div>
      )}
      {file ? (
        <FileReady file={file} />
      ) : (
        !offerPictures && (
          <Button kind="primary" icon={<FileDown />} disabled={progress !== null} onClick={() => void make()}>
            {progress === null
              ? 'Create file'
              : progress
                ? `Creating, ${Math.round(progress * 100)}%`
                : 'Creating'}
          </Button>
        )
      )}
    </Dialog>
  )
}

/** The finished file, with the ways this device can save it. */
export function FileReady({ file, onSaved }: { file: File; onSaved?: () => void }) {
  const sharable = canShareFile(file)
  return (
    <div className="file-ready">
      <p>
        <b>{file.name}</b> <span className="muted">{formatSize(file.size)}</span>
      </p>
      <div className="row">
        {sharable && (
          <Button
            kind="primary"
            icon={<Share />}
            onClick={() =>
              void shareFile(file).then((r) => {
                if (r === 'shared') onSaved?.()
                if (r === 'failed') toast('The share sheet did not open. Use Download instead.')
              })
            }
          >
            Save or share
          </Button>
        )}
        <Button
          kind={sharable ? 'plain' : 'primary'}
          icon={<FileDown />}
          onClick={() => {
            downloadFile(file, file.name)
            onSaved?.()
          }}
        >
          Download
        </Button>
      </div>
      {sharable && <p className="muted small">On an iPad, tap Save or share, then Save to Files.</p>}
    </div>
  )
}
