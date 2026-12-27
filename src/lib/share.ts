import { errorName } from './db'

export type ShareOutcome = 'shared' | 'cancelled' | 'unsupported' | 'failed'

export function canShareFile(file: File): boolean {
  try {
    return typeof navigator.share === 'function' && navigator.canShare?.({ files: [file] }) === true
  } catch {
    return false
  }
}

export const canShareText = () => typeof navigator.share === 'function'

async function run(data: ShareData): Promise<ShareOutcome> {
  try {
    await navigator.share(data)
    return 'shared'
  } catch (e) {
    if (errorName(e) === 'AbortError') return 'cancelled'
    return 'failed'
  }
}

/**
 * Open the share sheet. Must be called straight from a tap. The result only says that the share
 * sheet finished; no browser reports which app was picked or what that app did with the content.
 */
export function shareFile(file: File, text?: string): Promise<ShareOutcome> {
  if (!canShareFile(file)) return Promise.resolve('unsupported')
  const both: ShareData = { files: [file], text }
  return run(text && navigator.canShare(both) ? both : { files: [file] })
}

export function shareText(text: string): Promise<ShareOutcome> {
  if (!canShareText()) return Promise.resolve('unsupported')
  return run({ text })
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    // Older browsers and blocked clipboards: the classic selection method.
    const ta = document.createElement('textarea')
    ta.value = text
    ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0'
    document.body.append(ta)
    ta.select()
    try {
      return document.execCommand('copy')
    } catch {
      return false
    } finally {
      ta.remove()
    }
  }
}

export const canCopyImage = () =>
  typeof ClipboardItem !== 'undefined' && typeof navigator.clipboard?.write === 'function'

/** Safari only allows this when the copy starts during the tap, so it accepts a picture still being made. */
export async function copyImage(png: Blob | Promise<Blob>): Promise<boolean> {
  if (!canCopyImage()) return false
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
    return true
  } catch {
    return false
  }
}

export function safeFileName(name: string, ext: string): string {
  const base = name
    .normalize('NFC')
    .replace(/[^\p{L}\p{M}\p{N} ._-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[. ]+/, '')
    .trim()
    .slice(0, 80)
    .trim()
  return `${base || 'ResearchLab'}.${ext}`
}

/** Save through the browser's own download, which goes to Files on an iPad. */
export function downloadFile(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
