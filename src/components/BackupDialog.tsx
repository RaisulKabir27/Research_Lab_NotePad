import { useEffect, useState } from 'react'
import {
  BackupError,
  createBackup,
  openBackup,
  restoreBackup,
  type OpenedBackup,
  type RestoreReport,
} from '../lib/backup'
import { whenSaved } from '../lib/saveStatus'
import { updateSettings } from '../lib/settings'
import { safeFileName } from '../lib/share'
import type { DocRec } from '../lib/types'
import { FileReady } from './ExportDialog'
import { Button, Dialog, Segmented, Switch } from './ui'

/** Make a backup of one paper or of the whole library. */
export function BackupDialog({ doc, onClose }: { doc?: DocRec; onClose: () => void }) {
  const [includePdfs, setIncludePdfs] = useState(true)
  const [progress, setProgress] = useState<number | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [error, setError] = useState('')
  const make = async () => {
    setError('')
    setProgress(0)
    try {
      await whenSaved()
      const blob = await createBackup({
        docId: doc?.id,
        includePdfs,
        onProgress: (d, t) => setProgress(d / Math.max(1, t)),
      })
      const now = new Date()
      const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
      setFile(
        new File(
          [blob],
          safeFileName(`${doc ? doc.title.slice(0, 50) : 'ResearchLab library'} ${day}`, 'zip'),
          {
            type: 'application/zip',
          },
        ),
      )
    } catch {
      setError(
        'The backup did not finish. Nothing was changed. If your library is very large, back up papers one at a time.',
      )
    } finally {
      setProgress(null)
    }
  }
  return (
    <Dialog title={doc ? 'Send this paper to another device' : 'Back up the library'} onClose={onClose}>
      <p>
        {doc
          ? 'Makes one file with this PDF, your marks, note pages, snippets and answers. Open ResearchLab on the other device and choose Import a backup.'
          : 'Makes one file with every paper, mark, note page, snippet and answer. Keep it in Files, iCloud Drive or on your PC. The same file moves your work to another device.'}
      </p>
      <Switch
        label="Include the PDF files"
        hint="Turn this off for a small file when the other device already has the papers"
        checked={includePdfs}
        onChange={(v) => {
          setIncludePdfs(v)
          setFile(null)
        }}
      />
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {file ? (
        <FileReady
          file={file}
          onSaved={() => {
            if (!doc && includePdfs) updateSettings({ lastBackupAt: Date.now(), changesSinceBackup: false })
          }}
        />
      ) : (
        <Button kind="primary" disabled={progress !== null} onClick={() => void make()}>
          {progress === null ? 'Create backup file' : `Creating, ${Math.round(progress * 100)}%`}
        </Button>
      )}
    </Dialog>
  )
}

const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`

export function RestoreDialog({ file, onClose }: { file: File; onClose: () => void }) {
  const [backup, setBackup] = useState<OpenedBackup | null>(null)
  const [mode, setMode] = useState<'merge' | 'replace'>('merge')
  const [bringBack, setBringBack] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<number | null>(null)
  const [report, setReport] = useState<RestoreReport | null>(null)
  useEffect(() => {
    let gone = false
    openBackup(file)
      .then((b) => {
        if (!gone) setBackup(b)
      })
      .catch((e: unknown) => {
        if (!gone) setError(e instanceof BackupError ? e.message : 'This file could not be read.')
      })
    return () => {
      gone = true
    }
  }, [file])
  const count = (s: string) => backup?.papers.filter((p) => p.state === s).length ?? 0
  const here = count('merge')
  const deleted = count('deleted-here')

  const run = async () => {
    if (!backup) return
    setBusy(0)
    setError('')
    try {
      setReport(
        await restoreBackup(backup, {
          mode,
          bringBackDeleted: bringBack,
          onProgress: (d, t) => setBusy(d / Math.max(1, t)),
        }),
      )
    } catch (e) {
      setError(
        e instanceof BackupError
          ? e.message
          : 'The import stopped before it finished. There may not be enough space on this device.',
      )
    } finally {
      setBusy(null)
    }
  }
  return (
    <Dialog title="Import a backup" onClose={onClose}>
      {!backup && !error && <p>Reading the file</p>}
      {report ? (
        <>
          <p role="status">
            {[
              report.added && `${plural(report.added, 'paper')} added`,
              report.merged &&
                `${plural(report.merged, 'paper')} ${mode === 'merge' ? 'brought up to date' : 'replaced'}`,
              report.skipped && `${plural(report.skipped, 'deleted paper')} left out`,
              report.movedToTrash && `${plural(report.movedToTrash, 'paper')} moved to Recently deleted`,
            ]
              .filter(Boolean)
              .join(', ') || 'Everything here was already up to date'}
            .
          </p>
          {report.missingPdfs > 0 && (
            <p>
              {plural(report.missingPdfs, 'paper')} came without {report.missingPdfs === 1 ? 'its' : 'their'}{' '}
              PDF. Open the paper to choose the file.
            </p>
          )}
          <Button kind="primary" onClick={onClose}>
            Done
          </Button>
        </>
      ) : (
        backup && (
          <>
            <p>
              Made{' '}
              {new Date(backup.manifest.createdAt).toLocaleString(undefined, {
                dateStyle: 'long',
                timeStyle: 'short',
              })}
              . It has {plural(backup.papers.length, 'paper')}, {plural(backup.manifest.counts.marks, 'mark')}{' '}
              and {plural(backup.manifest.counts.snippets, 'snippet')}.
              {here > 0 && ` ${here === 1 ? 'One paper is' : `${here} papers are`} already here.`}
            </p>
            {here > 0 && (
              <>
                <Segmented
                  label="Papers that are already here"
                  value={mode}
                  options={[
                    { value: 'merge', label: 'Combine both' },
                    { value: 'replace', label: 'Go back to the backup' },
                  ]}
                  onChange={setMode}
                />
                <p className="muted">
                  {mode === 'merge'
                    ? 'Keeps your marks from both devices. If the same mark was changed on both, the newer one wins.'
                    : 'Replaces the marks, notes and snippets of these papers with the ones in the backup. Later work on them is lost.'}
                </p>
              </>
            )}
            {deleted > 0 && (
              <Switch
                label={`Bring back ${plural(deleted, 'paper')} you deleted here`}
                checked={bringBack}
                onChange={setBringBack}
              />
            )}
            <Button
              kind={mode === 'replace' ? 'danger' : 'primary'}
              disabled={busy !== null}
              onClick={() => void run()}
            >
              {busy === null ? 'Import' : `Importing, ${Math.round(busy * 100)}%`}
            </Button>
          </>
        )
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </Dialog>
  )
}
