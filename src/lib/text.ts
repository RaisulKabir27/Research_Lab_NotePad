import { rectContains } from './geometry'
import type { Rect } from './types'

export interface Word {
  str: string
  rect: Rect
  /** Which line of the page it is on, counting in reading order. */
  line: number
  /** Whether a space comes before it on the same line. */
  spaceBefore: boolean
  mono: boolean
}

interface TextItem {
  str: string
  transform: number[]
  width: number
  height: number
  fontName: string
  hasEOL: boolean
}
interface TextContentLike {
  items: (TextItem | { type: string })[]
  styles: Record<string, { fontFamily: string; ascent: number; descent: number; vertical?: boolean }>
}

/** Rough widths, used only to share out a run's known total width among its characters. */
function charWeight(ch: string): number {
  if (/[ijl.,:;'|!()[\]ftr]/.test(ch)) return 0.55
  if (/[mwMW@%]/.test(ch)) return 1.5
  if (/[A-Z]/.test(ch)) return 1.25
  if (/\s/.test(ch)) return 0.5
  return 1
}

const mul = (m: number[], t: number[]) => [
  m[0]! * t[0]! + m[2]! * t[1]!,
  m[1]! * t[0]! + m[3]! * t[1]!,
  m[0]! * t[2]! + m[2]! * t[3]!,
  m[1]! * t[2]! + m[3]! * t[3]!,
  m[0]! * t[4]! + m[2]! * t[5]! + m[4]!,
  m[1]! * t[4]! + m[3]! * t[5]! + m[5]!,
]

export function wordsFromContent(content: TextContentLike, viewportTransform: number[]): Word[] {
  const words: Word[] = []
  let line = 0
  let last: { cy: number; h: number; right: number } | null = null
  let pendingSpace = false

  for (const raw of content.items) {
    if (!('str' in raw)) continue
    const item = raw
    if (!item.str) {
      if (item.hasEOL) {
        line++
        last = null
      }
      continue
    }
    const style = content.styles[item.fontName]
    const mono = style?.fontFamily === 'monospace'
    const tx = mul(viewportTransform, item.transform)
    const fontH = Math.hypot(tx[2]!, tx[3]!) || item.height
    const len = Math.hypot(tx[0]!, tx[1]!) || 1
    const ux = tx[0]! / len
    const uy = tx[1]! / len
    const unit = Math.hypot(viewportTransform[0]!, viewportTransform[1]!)
    const total = item.width * unit
    const ascent = style?.ascent ? Math.min(Math.abs(style.ascent), 1) : 0.8
    const descent = style?.descent ? Math.min(Math.abs(style.descent), 0.4) : 0.2
    const horizontal = Math.abs(uy) < 0.02 && ux > 0

    // Direction "up" from the baseline, perpendicular to the text.
    const vx = tx[2]! / fontH
    const vy = tx[3]! / fontH
    const boxFor = (from: number, to: number): Rect => {
      const pts = [
        [from, -descent * fontH],
        [to, -descent * fontH],
        [from, ascent * fontH],
        [to, ascent * fontH],
      ].map(([a, b]) => [tx[4]! + ux * a! + vx * b!, tx[5]! + uy * a! + vy * b!] as const)
      const xs = pts.map((p) => p[0])
      const ys = pts.map((p) => p[1])
      const x = Math.min(...xs)
      const y = Math.min(...ys)
      return [x, y, Math.max(...xs) - x, Math.max(...ys) - y]
    }

    const weights = [...item.str].map((ch) => (mono ? 1 : charWeight(ch)))
    const sum = weights.reduce((a, b) => a + b, 0) || 1
    const chars = [...item.str]
    let pos = 0
    let i = 0
    while (i < chars.length) {
      if (/\s/.test(chars[i]!)) {
        pos += weights[i]!
        i++
        pendingSpace = true
        continue
      }
      const start = pos
      let str = ''
      while (i < chars.length && !/\s/.test(chars[i]!)) {
        str += chars[i]
        pos += weights[i]!
        i++
      }
      const rect = boxFor((start / sum) * total, (pos / sum) * total)
      const cy = rect[1] + rect[3] / 2
      if (horizontal && last) {
        // Superscripts and subscripts sit off the line but belong to it.
        const sameLine =
          Math.abs(cy - last.cy) < Math.max(last.h, rect[3]) * 0.6 && rect[0] > last.right - rect[3] * 2
        if (!sameLine) line++
        else if (rect[0] - last.right > rect[3] * 0.18) pendingSpace = true
      }
      words.push({ str, rect, line, spaceBefore: pendingSpace, mono })
      pendingSpace = false
      last = { cy, h: rect[3], right: rect[0] + rect[2] }
    }
    if (item.hasEOL) {
      line++
      last = null
      pendingSpace = false
    }
  }
  return words
}

/** The word under a point, or the closest one. */
export function wordAt(words: Word[], x: number, y: number): number | null {
  let best: number | null = null
  let bestD = Infinity
  for (let i = 0; i < words.length; i++) {
    const r = words[i]!.rect
    if (rectContains(r, x, y)) return i
    const dx = Math.max(r[0] - x, 0, x - r[0] - r[2])
    const dy = Math.max(r[1] - y, 0, y - r[1] - r[3])
    // Prefer words on the same line to closer words on the next one.
    const d = dx + dy * 3
    if (d < bestD) {
      bestD = d
      best = i
    }
  }
  return best
}

/** One rectangle per line for a run of words. */
export function lineRects(words: Word[]): Rect[] {
  const out: { rect: Rect; line: number }[] = []
  for (const w of words) {
    const last = out[out.length - 1]
    if (last && last.line === w.line) {
      const x1 = Math.min(last.rect[0], w.rect[0])
      const y1 = Math.min(last.rect[1], w.rect[1])
      const x2 = Math.max(last.rect[0] + last.rect[2], w.rect[0] + w.rect[2])
      const y2 = Math.max(last.rect[1] + last.rect[3], w.rect[1] + w.rect[3])
      last.rect = [x1, y1, x2 - x1, y2 - y1]
    } else out.push({ rect: [...w.rect], line: w.line })
  }
  return out.map((o) => o.rect)
}

/**
 * Words back to text. Prose is joined into paragraphs and words split by a line-end hyphen are
 * rejoined; code keeps its line breaks and indentation.
 */
export function joinWords(words: Word[]): string {
  if (!words.length) return ''
  const isCode = words.filter((w) => w.mono).length > words.length * 0.6
  if (isCode) {
    const chars = words.reduce((n, w) => n + [...w.str].length, 0)
    const charW = words.reduce((n, w) => n + w.rect[2], 0) / chars || 1
    const left = Math.min(...words.map((w) => w.rect[0]))
    let out = ''
    let prev: Word | null = null
    for (const w of words) {
      if (!prev || prev.line !== w.line) {
        out += (prev ? '\n' : '') + ' '.repeat(Math.max(0, Math.round((w.rect[0] - left) / charW)))
      } else {
        const gap = Math.round((w.rect[0] - prev.rect[0] - prev.rect[2]) / charW)
        out += ' '.repeat(Math.max(w.spaceBefore ? 1 : 0, gap))
      }
      out += w.str
      prev = w
    }
    return out
  }
  let out = ''
  let prev: Word | null = null
  for (const w of words) {
    if (!prev) out = w.str
    else if (prev.line !== w.line) {
      if (/[a-z]-$/.test(out) && /^[a-z]/.test(w.str)) out = out.slice(0, -1) + w.str
      else out += ' ' + w.str
    } else out += (w.spaceBefore ? ' ' : '') + w.str
    prev = w
  }
  return out
    .normalize('NFC')
    .replace(/ﬁ/g, 'fi')
    .replace(/ﬂ/g, 'fl')
    .replace(/ﬀ/g, 'ff')
    .replace(/ﬃ/g, 'ffi')
    .replace(/ﬄ/g, 'ffl')
}

export const wordsInRect = (words: Word[], [x, y, w, h]: Rect) =>
  words.filter(({ rect: r }) => {
    const cx = r[0] + r[2] / 2
    const cy = r[1] + r[3] / 2
    return cx >= x && cx <= x + w && cy >= y && cy <= y + h
  })

export const foldText = (s: string) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()

export interface TextHit {
  rects: Rect[]
  context: string
}

/** Find a phrase on a page, across line breaks and regardless of case and accents. */
export function findInWords(words: Word[], query: string): TextHit[] {
  const q = foldText(query).replace(/\s+/g, ' ').trim()
  if (!q) return []
  let text = ''
  const owner: number[] = []
  words.forEach((w, i) => {
    const prev = words[i - 1]
    if (prev && (w.spaceBefore || prev.line !== w.line)) {
      text += ' '
      owner.push(i - 1)
    }
    const s = foldText(w.str)
    text += s
    for (let k = 0; k < s.length; k++) owner.push(i)
  })
  const hits: TextHit[] = []
  for (let at = text.indexOf(q); at >= 0; at = text.indexOf(q, at + q.length)) {
    const a = owner[at]!
    const b = owner[at + q.length - 1]!
    hits.push({
      rects: lineRects(words.slice(a, b + 1)),
      context: joinWords(words.slice(Math.max(0, a - 5), b + 7)),
    })
  }
  return hits
}
