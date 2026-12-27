import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  findInWords,
  joinWords,
  lineRects,
  wordAt,
  wordsFromContent,
  wordsInRect,
  type Word,
} from '../../src/lib/text'
import { sample } from './setup'

type Content = Parameters<typeof wordsFromContent>[0]
const pages: Word[][] = []
beforeAll(async () => {
  const pdf = await getDocument({
    data: sample('sample-paper.pdf'),
    standardFontDataUrl: 'node_modules/pdfjs-dist/standard_fonts/',
    verbosity: 0,
  }).promise
  for (let i = 1; i <= pdf.numPages; i++) {
    const p = await pdf.getPage(i)
    pages.push(wordsFromContent((await p.getTextContent()) as Content, p.getViewport({ scale: 1 }).transform))
  }
})
const indexOf = (page: number, str: string, nth = 0) =>
  pages[page]!.map((w, i) => (w.str === str ? i : -1)).filter((i) => i >= 0)[nth]!

describe('words of a real PDF', () => {
  it('finds words where they are printed', () => {
    const w = pages[0]![indexOf(0, 'Abstract')]!
    // Drawn at x 72, baseline 652 from the bottom of a 792 point page.
    expect(w.rect[0]).toBeCloseTo(72, 0)
    expect(w.rect[1]).toBeGreaterThan(126)
    expect(w.rect[1] + w.rect[3]).toBeLessThan(145)
    expect(wordAt(pages[0]!, w.rect[0] + 5, w.rect[1] + 5)).toBe(indexOf(0, 'Abstract'))
  })
  it('rejoins a word split at the end of a line', () => {
    const i = pages[0]!.findIndex((w) => w.str === 'with-')
    expect(joinWords(pages[0]!.slice(i - 2, i + 4))).toBe('invalidation traffic without changing the')
  })
  it('keeps one rectangle per line of a selection', () => {
    const i = indexOf(0, 'write')
    expect(lineRects(pages[0]!.slice(i, i + 14))).toHaveLength(2)
  })
  it('keeps code exactly, with line breaks and indentation', () => {
    const p = pages[2]!
    const code = joinWords(wordsInRect(p, [80, 245, 400, 165]))
    expect(code.split('\n').slice(0, 5)).toEqual([
      'int drain(buffer_t *b, int now) {',
      '    int sent = 0;',
      '    while (b->head != b->tail) {',
      '        entry_t *e = &b->slot[b->head];',
      '        if (now - e->time < DELAY)',
    ])
    expect(code.trimEnd().endsWith('}')).toBe(true)
  })
  it('keeps the symbols of an equation', () => {
    const eq = joinWords(wordsInRect(pages[1]!, [140, 330, 300, 60]))
    for (const c of ['α', 'β', 'τ', '∑']) expect(eq).toContain(c)
  })
  it('finds a phrase across a line break, ignoring case', () => {
    const hits = findInWords(pages[0]!, 'SHARED CACHE when')
    expect(findInWords(pages[0]!, 'shared cache').length).toBeGreaterThan(1)
    expect(hits).toHaveLength(0)
    expect(findInWords(pages[0]!, 'shared cache. When the buffer')[0]!.rects.length).toBe(2)
  })
})

describe('typography', () => {
  const w = (str: string, x: number, line = 0): Word => ({
    str,
    rect: [x, line * 12, str.length * 5, 10],
    line,
    spaceBefore: x > 0,
    mono: false,
  })
  it('turns ligatures into letters, so copied text can be searched', () => {
    expect(joinWords([w('eﬃcient', 0), w('ﬂow', 50)])).toBe('efficient flow')
    expect(findInWords([w('eﬃcient', 0)], 'efficient')).toHaveLength(1)
  })
  it('keeps a real hyphen', () => {
    expect(joinWords([w('L-', 0), w('Shaped', 0, 1)])).toBe('L- Shaped')
  })
})
