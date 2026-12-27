import { Copy, Download, ExternalLink, Image as ImageIcon, Share } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { canvasBlob, composeSnippet, hasHandwriting } from '../lib/crop'
import { buildPrompt, sourceLine } from '../lib/prompts'
import { updateSettings, useSettings } from '../lib/settings'
import {
  canCopyImage,
  canShareFile,
  canShareText,
  copyImage,
  copyText,
  downloadFile,
  safeFileName,
  shareFile,
  shareText,
} from '../lib/share'
import { AI_NAMES, type AiTarget, type Annot, type AskRec, type SnippetRec } from '../lib/types'
import { Button, Dialog, Segmented, Switch, toast } from './ui'

const AI_LINKS: Record<AiTarget, string> = {
  claude: 'https://claude.ai/new',
  chatgpt: 'https://chatgpt.com/',
}

interface AskDialogProps {
  snippet: SnippetRec
  annots: Annot[]
  target: AiTarget
  onTarget: (t: AiTarget) => void
  onAsked: (ask: AskRec) => void
  onClose: () => void
}

/** Shows exactly what will leave the app, then hands it over in whichever way works on this device. */
export function AskDialog({ snippet, annots, target, onTarget, onAsked, onClose }: AskDialogProps) {
  const { presets } = useSettings()
  const [showSource, setShowSource] = useState(true)
  const [edited, setEdited] = useState<string | null>(null)
  const [picture, setPicture] = useState<{ url: string; file: File } | null>(null)
  const [failed, setFailed] = useState(false)
  const isText = snippet.kind === 'text'
  const name = AI_NAMES[target]

  const preset = presets.find((p) => p.id === snippet.presetId)
  const auto = useMemo(
    () =>
      buildPrompt({
        preset: preset?.text ?? '',
        question: snippet.question,
        hasHandwriting: !isText && hasHandwriting(annots),
        source: showSource ? sourceLine(snippet) : null,
        passage: isText ? snippet.text : undefined,
      }),
    [preset, snippet, annots, showSource, isText],
  )
  const message = edited ?? auto

  // The picture is made before any button is pressed: the share sheet only opens straight from a tap.
  useEffect(() => {
    if (isText) return
    let gone = false
    let url = ''
    void (async () => {
      try {
        const canvas = await composeSnippet(snippet, annots, { question: snippet.question, showSource })
        const blob = await canvasBlob(canvas)
        canvas.width = canvas.height = 0
        if (gone) return
        url = URL.createObjectURL(blob)
        const label = snippet.page === null ? 'notes' : `page ${snippet.page}`
        setPicture({
          url,
          file: new File([blob], safeFileName(`${snippet.docTitle.slice(0, 40)} ${label}`, 'png'), {
            type: 'image/png',
          }),
        })
      } catch {
        if (!gone) setFailed(true)
      }
    })()
    return () => {
      gone = true
      if (url) URL.revokeObjectURL(url)
    }
  }, [snippet, annots, showSource, isText])

  const log = (how: AskRec['how']) => onAsked({ at: Date.now(), target, prompt: message, how })
  const shareReady = isText ? canShareText() : picture !== null && canShareFile(picture.file)

  const share = async () => {
    // Some apps keep only the picture from a share, so the words are put on the clipboard as well.
    if (!isText) void copyText(message)
    const result = isText ? await shareText(message) : await shareFile(picture!.file, message)
    if (result === 'shared') {
      log('share')
      toast(
        isText
          ? `Shared. The answer will appear in ${name}.`
          : `Shared. If your question did not come along, paste it in ${name}: it is already copied.`,
        undefined,
        7000,
      )
    } else if (result === 'cancelled') toast('Sharing was cancelled. Nothing was sent.')
    else toast('The share sheet did not open. Copy the picture and the message instead.')
  }
  const onCopyImage = async () => {
    if (picture && (await copyImage(picture.file))) {
      log('copy-image')
      toast(`Picture copied. Paste it into ${name}.`)
    } else toast('This browser did not allow copying a picture. Save it, then attach it.')
  }
  const onCopyText = async () => {
    if (await copyText(message)) {
      log('copy-text')
      toast(`Message copied. Paste it into ${name}.`)
    } else toast('This browser did not allow copying. Select the message and copy it by hand.')
  }
  const dragLogged = useRef(false)

  return (
    <Dialog title={`Ask ${name}`} size="large" onClose={onClose}>
      <div className={`ask ${isText ? 'ask-text' : ''}`}>
        {!isText && (
          <figure className="ask-picture">
            {picture ? (
              <img
                src={picture.url}
                alt="The picture that will be sent, with your notes"
                draggable
                onDragStart={() => {
                  if (!dragLogged.current) log('drag')
                  dragLogged.current = true
                }}
              />
            ) : (
              <p className="muted">
                {failed
                  ? 'The picture could not be created. Close this and crop again.'
                  : 'Preparing the picture'}
              </p>
            )}
            <figcaption>
              This is the exact picture. With {name} open beside ResearchLab, press and hold it, then drag it
              into the chat.
            </figcaption>
          </figure>
        )}
        <div className="ask-side">
          <Segmented
            label="Send to"
            value={target}
            options={[
              { value: 'claude', label: 'Claude' },
              { value: 'chatgpt', label: 'ChatGPT' },
            ]}
            onChange={(t) => {
              onTarget(t)
              updateSettings({ aiTarget: t })
            }}
          />
          <div className="ask-actions">
            {shareReady && (
              <Button kind="primary" icon={<Share />} onClick={() => void share()}>
                Share to {name}
              </Button>
            )}
            {!isText && canCopyImage() && (
              <Button
                kind={shareReady ? 'plain' : 'primary'}
                icon={<ImageIcon />}
                disabled={!picture}
                onClick={() => void onCopyImage()}
              >
                Copy picture
              </Button>
            )}
            <Button
              kind={isText && !shareReady ? 'primary' : 'plain'}
              icon={<Copy />}
              onClick={() => void onCopyText()}
            >
              Copy message
            </Button>
            {!isText && (
              <Button
                icon={<Download />}
                disabled={!picture}
                onClick={() => {
                  downloadFile(picture!.file, picture!.file.name)
                  log('save')
                  toast(`Picture saved. Attach it in ${name} from Files or Downloads.`)
                }}
              >
                Save picture
              </Button>
            )}
            <a className="btn btn-quiet" href={AI_LINKS[target]} target="_blank" rel="noopener noreferrer">
              <ExternalLink />
              <span>Open {name}</span>
            </a>
          </div>
          <label className="field">
            Message
            <textarea rows={isText ? 12 : 8} value={message} onChange={(e) => setEdited(e.target.value)} />
          </label>
          {edited !== null && edited !== auto && (
            <Button kind="quiet" onClick={() => setEdited(null)}>
              Undo my changes to the message
            </Button>
          )}
          <Switch
            label="Include paper title and page"
            checked={showSource}
            onChange={(v) => {
              setShowSource(v)
              setEdited(null)
            }}
          />
          <p className="muted small">
            Only what you see here leaves ResearchLab, never the whole PDF. The answer appears in {name}. To
            keep it, copy it there and paste it under Answer.
          </p>
        </div>
      </div>
    </Dialog>
  )
}
