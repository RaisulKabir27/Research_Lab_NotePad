import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AnnotStore } from '../../src/lib/annotStore'
import { cropResolution, cropScale, defaultNoteSpace, usedArea } from '../../src/lib/crop'
import { renderMarkdown } from '../../src/lib/markdown'
import { buildPrompt, sourceLine } from '../../src/lib/prompts'
import { copyText, safeFileName, shareFile } from '../../src/lib/share'
import { settings } from '../../src/lib/settings'
import type { SnippetRec } from '../../src/lib/types'
import { StyleStrip, Toolbar } from '../../src/components/Toolbar'
import { TagField } from '../../src/components/SnippetWorkspace'

afterEach(cleanup)

describe('prompts', () => {
  it('builds a message for a passage, with source, question and exact text', () => {
    const m = buildPrompt({
      preset: 'Explain.',
      question: 'Why β?',
      hasHandwriting: false,
      source: 'From "P", page 3',
      passage: 'if (a < b)\n    x = α;',
    })
    expect(m).toContain('My question: Why β?')
    expect(m).toContain('From "P", page 3')
    expect(m).toContain('if (a < b)\n    x = α;')
    expect(m).not.toContain('picture')
  })
  it('mentions handwriting only when there is some', () => {
    const p = { preset: '', question: '', source: null }
    expect(buildPrompt({ ...p, hasHandwriting: true })).toContain('handwritten')
    expect(buildPrompt({ ...p, hasHandwriting: false })).not.toContain('handwritten')
  })
  it('names the source', () => {
    expect(sourceLine({ docTitle: 'P', page: 3 })).toBe('From "P", page 3')
    expect(sourceLine({ docTitle: 'P', page: null })).toBe('From my notes on "P"')
  })
})

describe('crop sizes', () => {
  it('renders a small equation much sharper than the screen, and a full page within limits', () => {
    expect(cropResolution(200, 40)).toBe(6)
    const r = cropResolution(612, 792)
    expect(612 * r * 792 * r).toBeLessThanOrEqual(14_000_000)
    expect(792 * r).toBeLessThanOrEqual(3200)
  })
  it('shows small crops larger, but not absurdly so', () => {
    expect(cropScale(100, 20)).toBe(3)
    expect(cropScale(640, 300)).toBe(1)
  })
  it('puts writing space below wide crops and beside tall ones', () => {
    expect(defaultNoteSpace(400, 100).side).toBe('below')
    expect(defaultNoteSpace(100, 400).side).toBe('right')
  })
  it('sends only the part of the writing space that was used', () => {
    const s = { w: 600, h: 200, noteSide: 'below', noteSize: 260 } as SnippetRec
    expect(usedArea(s, [])).toEqual({ w: 600, h: 200 })
    const pen = {
      id: 'a',
      ownerId: 's',
      sheetId: 'snippet',
      type: 'pen' as const,
      color: '#000000',
      pts: [10, 250, 0.5, 50, 290, 0.5],
      width: 2,
      opacity: 1,
      createdAt: 1,
      updatedAt: 1,
    }
    expect(usedArea(s, [pen])).toEqual({ w: 600, h: 305 })
  })
})

describe('saved answers', () => {
  it('formats Markdown and equations', async () => {
    const html = await renderMarkdown('**Bold** and $x^2$\n\n$$\\sum_i c_i$$\n\n- one')
    expect(html).toContain('<strong>Bold</strong>')
    expect(html.match(/<math/g)).toHaveLength(2)
    expect(html).toContain('<li>one</li>')
  })
  it('leaves prices and code alone', async () => {
    expect(await renderMarkdown('It costs $5 and $6.')).not.toContain('<math')
    expect(await renderMarkdown('`$a$`')).toContain('<code>$a$</code>')
  })
  it('removes anything that could run', async () => {
    const html = await renderMarkdown(
      '<img src=x onerror=alert(1)><script>alert(1)</script>[a](javascript:alert(1))',
    )
    expect(html).not.toMatch(/onerror|<script|javascript:/)
  })
})

describe('sharing', () => {
  const file = new File(['x'], 'a.png', { type: 'image/png' })
  const nav = (over: object) => {
    for (const [k, v] of Object.entries(over))
      Object.defineProperty(navigator, k, { value: v, configurable: true })
  }
  it('says so when files cannot be shared', async () => {
    nav({ share: undefined, canShare: undefined })
    expect(await shareFile(file)).toBe('unsupported')
  })
  it('drops the text when only the picture is accepted', async () => {
    const share = vi.fn().mockResolvedValue(undefined)
    nav({ share, canShare: (d: ShareData) => !d.text })
    expect(await shareFile(file, 'q')).toBe('shared')
    expect(share).toHaveBeenCalledWith({ files: [file] })
  })
  it('does not call a cancelled share a success', async () => {
    nav({ share: vi.fn().mockRejectedValue(new DOMException('no', 'AbortError')), canShare: () => true })
    expect(await shareFile(file)).toBe('cancelled')
    nav({ share: vi.fn().mockRejectedValue(new Error('x')) })
    expect(await shareFile(file)).toBe('failed')
  })
  it('falls back when the clipboard is blocked', async () => {
    nav({ clipboard: { writeText: () => Promise.reject(new Error('blocked')) } })
    document.execCommand = vi.fn(() => true)
    expect(await copyText('α')).toBe(true)
    document.execCommand = vi.fn(() => false)
    expect(await copyText('α')).toBe(false)
  })
  it('makes safe file names', () => {
    expect(safeFileName('../../etc: "A/B" <test>', 'pdf')).toBe('etc A B test.pdf')
    expect(safeFileName('গবেষণা পত্র', 'pdf')).toBe('গবেষণা পত্র.pdf')
    expect(safeFileName('???', 'zip')).toBe('ResearchLab.zip')
  })
})

describe('controls', () => {
  it('toolbar picks tools and disables undo until there is something to undo', async () => {
    const store = new AnnotStore('d')
    const onTool = vi.fn()
    render(
      <Toolbar
        tool="pen"
        onTool={onTool}
        store={store}
        onUndo={() => undefined}
        onRedo={() => undefined}
        vertical
      />,
    )
    expect(screen.getByRole('button', { name: 'Pen' }).getAttribute('aria-pressed')).toBe('true')
    expect((screen.getByRole('button', { name: 'Undo' }) as HTMLButtonElement).disabled).toBe(true)
    await userEvent.click(screen.getByRole('button', { name: 'Highlighter' }))
    expect(onTool).toHaveBeenCalledWith('highlighter')
  })
  it('remembers a color for each tool separately', async () => {
    render(<StyleStrip tool="pen" vertical />)
    await userEvent.click(screen.getByRole('button', { name: 'Green' }))
    expect(settings.get().styles.pen.color).toBe('#1d9a50')
    expect(settings.get().styles.highlighter.color).toBe('#f4c20d')
  })
  it('adds a tag once', async () => {
    const onChange = vi.fn()
    render(<TagField tags={['Cache']} onChange={onChange} />)
    await userEvent.type(screen.getByRole('textbox'), 'cache{Enter}')
    expect(onChange).not.toHaveBeenCalled()
    await userEvent.type(screen.getByRole('textbox'), 'GPU{Enter}')
    expect(onChange).toHaveBeenCalledWith(['Cache', 'GPU'])
  })
})
