import { HardDriveDownload, HardDriveUpload, Plus, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { clearEverything } from '../lib/db'
import { DEFAULT_PRESETS } from '../lib/prompts'
import { save } from '../lib/saveStatus'
import { DEFAULT_SETTINGS, settings, updateSettings, useSettings } from '../lib/settings'
import { uid } from '../lib/types'
import {
  Button,
  confirmAction,
  Dialog,
  formatDay,
  formatSize,
  IconButton,
  Segmented,
  Switch,
  toast,
} from './ui'

type Tab = 'writing' | 'questions' | 'storage' | 'help'

export function SettingsDialog(p: {
  onClose: () => void
  onBackup: () => void
  onRestore: (f: File) => void
}) {
  const [tab, setTab] = useState<Tab>('writing')
  return (
    <Dialog title="Settings" onClose={p.onClose}>
      <Segmented<Tab>
        label="Section"
        value={tab}
        options={[
          { value: 'writing', label: 'Reading' },
          { value: 'questions', label: 'Questions' },
          { value: 'storage', label: 'Backup' },
          { value: 'help', label: 'Help' },
        ]}
        onChange={setTab}
      />
      {tab === 'writing' && <Writing />}
      {tab === 'questions' && <Questions />}
      {tab === 'storage' && <Storage {...p} />}
      {tab === 'help' && <Help />}
    </Dialog>
  )
}

function Writing() {
  const s = useSettings()
  return (
    <>
      <h3>Appearance</h3>
      <Segmented
        label="Appearance"
        value={s.theme}
        options={[
          { value: 'system', label: 'Same as device' },
          { value: 'light', label: 'Light' },
          { value: 'dark', label: 'Dark' },
        ]}
        onChange={(theme) => updateSettings({ theme })}
      />
      <h3>Pencil and fingers</h3>
      <Switch
        label="Draw with a finger"
        hint="Off: the pencil writes and a finger scrolls. On: one finger writes and two fingers scroll. Turn it on if your stylus acts like a finger."
        checked={s.fingerDraws}
        onChange={(fingerDraws) => updateSettings({ fingerDraws })}
      />
      <h3>Tools on a wide screen</h3>
      <Segmented
        label="Tools on a wide screen"
        value={s.railSide}
        options={[
          { value: 'left', label: 'On the left' },
          { value: 'right', label: 'On the right' },
        ]}
        onChange={(railSide) => updateSettings({ railSide })}
      />
      <h3>Writing space beside the pages</h3>
      <Segmented
        label="Writing space for new papers"
        value={s.defaultSpace}
        options={[
          { value: 'left', label: 'Left' },
          { value: 'both', label: 'Both sides' },
          { value: 'right', label: 'Right' },
          { value: 'none', label: 'Off' },
        ]}
        onChange={(defaultSpace) => updateSettings({ defaultSpace })}
      />
      <Segmented
        label="Width of the writing space"
        value={String(s.marginWidth)}
        options={[
          { value: '0.35', label: 'Narrow' },
          { value: '0.5', label: 'Medium' },
          { value: '0.8', label: 'Wide' },
          { value: '1.2', label: 'Extra wide' },
        ]}
        onChange={(v) => updateSettings({ marginWidth: Number(v) })}
      />
      <p className="muted small">
        The side applies to papers you open for the first time. To change it for one paper, use the menu in
        that paper. The width applies to every paper.
      </p>
    </>
  )
}

function Questions() {
  const s = useSettings()
  const setPresets = (presets: typeof s.presets) => updateSettings({ presets, presetsUpdatedAt: Date.now() })
  return (
    <>
      <p>
        These are the ready-made requests you can pick when you ask about a crop or passage. Change them to
        suit you.
      </p>
      <label className="field">
        Picked for you on a new crop
        <select value={s.defaultPreset} onChange={(e) => updateSettings({ defaultPreset: e.target.value })}>
          {s.presets.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
      </label>
      {s.presets.map((x, i) => (
        <div className="preset" key={x.id}>
          <div className="row">
            <input
              aria-label="Name"
              value={x.name}
              onChange={(e) =>
                setPresets(s.presets.map((q, k) => (k === i ? { ...q, name: e.target.value } : q)))
              }
            />
            <IconButton
              label={`Delete ${x.name}`}
              disabled={s.presets.length === 1}
              onClick={() => setPresets(s.presets.filter((_, k) => k !== i))}
            >
              <Trash2 />
            </IconButton>
          </div>
          <textarea
            aria-label={`Text of ${x.name}`}
            rows={3}
            value={x.text}
            onChange={(e) =>
              setPresets(s.presets.map((q, k) => (k === i ? { ...q, text: e.target.value } : q)))
            }
          />
        </div>
      ))}
      <div className="row">
        <Button
          icon={<Plus />}
          onClick={() => setPresets([...s.presets, { id: uid(), name: 'New request', text: '' }])}
        >
          Add a request
        </Button>
        <Button
          kind="quiet"
          onClick={() =>
            void confirmAction({
              title: 'Go back to the original requests?',
              body: 'Your own requests and changes will be removed.',
              action: 'Go back',
              danger: true,
            }).then((ok) => ok && setPresets(DEFAULT_PRESETS))
          }
        >
          Use the originals
        </Button>
      </div>
    </>
  )
}

function Storage({
  onBackup,
  onRestore,
  onClose,
}: {
  onBackup: () => void
  onRestore: (f: File) => void
  onClose: () => void
}) {
  const s = useSettings()
  const [usage, setUsage] = useState<{ used: number; quota: number; kept: boolean } | null>(null)
  const pick = useRef<HTMLInputElement>(null)
  useEffect(() => {
    void (async () => {
      try {
        const e = await navigator.storage.estimate()
        setUsage({ used: e.usage ?? 0, quota: e.quota ?? 0, kept: await navigator.storage.persisted() })
      } catch {
        setUsage(null)
      }
    })()
  }, [])
  const clear = async () => {
    const ok = await confirmAction({
      title: 'Delete everything on this device?',
      body: 'Every paper, mark, note, snippet and answer in ResearchLab will be removed. Only a backup file can bring them back.',
      action: 'Delete everything',
      danger: true,
    })
    if (!ok) return
    const sure = await confirmAction({
      title: 'Are you sure?',
      body: s.lastBackupAt
        ? `Your last backup was ${formatDay(s.lastBackupAt)}.`
        : 'You have never made a backup.',
      action: 'Yes, delete everything',
      danger: true,
    })
    if (!sure) return
    await save(clearEverything).catch(() => undefined)
    settings.set(DEFAULT_SETTINGS)
    onClose()
    toast('Everything was deleted.')
  }
  return (
    <>
      <p>
        Your papers and notes are only on this device, in the browser's storage. Clearing Safari's website
        data, or deleting the Home Screen app, removes them. A backup file is your safety copy.
      </p>
      <p>{s.lastBackupAt ? `Last backup: ${formatDay(s.lastBackupAt)}.` : 'No backup yet.'}</p>
      <div className="row">
        <Button kind="primary" icon={<HardDriveDownload />} onClick={onBackup}>
          Back up the library
        </Button>
        <Button icon={<HardDriveUpload />} onClick={() => pick.current?.click()}>
          Import a backup
        </Button>
        <input
          ref={pick}
          type="file"
          accept="application/zip,.zip"
          hidden
          data-testid="restore-input"
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) onRestore(f)
          }}
        />
      </div>
      <h3>Remind me to back up</h3>
      <Segmented
        label="Remind me to back up"
        value={String(s.backupReminderDays)}
        options={[
          { value: '7', label: 'Weekly' },
          { value: '14', label: 'Every 2 weeks' },
          { value: '30', label: 'Monthly' },
          { value: '0', label: 'Never' },
        ]}
        onChange={(v) => updateSettings({ backupReminderDays: Number(v) })}
      />
      <h3>Space</h3>
      {usage ? (
        <p>
          ResearchLab uses about {formatSize(usage.used)}
          {usage.quota > 0 && ` of ${formatSize(usage.quota)} available to it`}.{' '}
          {usage.kept
            ? 'The browser has agreed not to clear it when space runs low.'
            : 'The browser may clear it if the device runs very low on space.'}
        </p>
      ) : (
        <p className="muted">This browser does not report how much space is used.</p>
      )}
      <Button kind="danger" icon={<Trash2 />} onClick={() => void clear()}>
        Delete everything
      </Button>
    </>
  )
}

function Help() {
  return (
    <div className="help">
      <h3>Side by side with Claude or ChatGPT</h3>
      <ol>
        <li>In iPad Settings, open Multitasking and Gestures and choose Windowed Apps.</li>
        <li>Open ResearchLab full screen. Swipe up slightly from the bottom edge to show the Dock.</li>
        <li>Drag the Claude or ChatGPT icon to the left or right edge of the screen and let go.</li>
        <li>In ResearchLab, crop a figure, write your question and tap Ask.</li>
        <li>Press and hold the picture, drag it into the chat and send. Copy picture and Share work too.</li>
        <li>Copy the answer, come back and tap Paste answer. It stays with the crop.</li>
      </ol>
      <h3>Writing</h3>
      <ul>
        <li>The pencil draws. One finger scrolls, two fingers zoom.</li>
        <li>Tap a tool again for its options: eraser type, shapes, crop around a shape.</li>
        <li>
          Write in the space on either side of a page. In half screen, swipe sideways to reach it. The menu in
          a paper also adds blank note pages.
        </li>
      </ul>
      <h3>What leaves this device</h3>
      <p>
        Nothing, until you share, copy or drag something yourself. ResearchLab has no server, no account and
        no tracking. When you ask Claude or ChatGPT, they receive only the picture and message you see in the
        Ask window, under their own privacy terms.
      </p>
      <p className="muted small">Version {__APP_VERSION__}</p>
    </div>
  )
}
