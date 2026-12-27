import { expect, test, type Page } from '@playwright/test'
import { PNG } from 'pngjs'
import { at, importPaper, marks, openLibrary, Pencil, saved, stored, tool, type Pt } from './helpers'

interface Snip {
  id: string
  page: number
  kind: string
  question: string
  answer: string
  text: string
  revisit: boolean
  asks: { target: string; how: string }[]
  deleted?: number
}

const goToPage = async (page: Page, n: number) => {
  await page.getByRole('button', { name: /Go to page/ }).click()
  await page.getByPlaceholder(/^1 to/).fill(String(n))
  await page.keyboard.press('Enter')
  await page.waitForTimeout(350)
}
const workspace = (page: Page) => page.getByRole('dialog', { name: 'Crop workspace' })
const question = (page: Page) => page.getByRole('textbox', { name: /Question/ })

async function cropFigure(page: Page, pen: Pencil) {
  await goToPage(page, 2)
  await tool(page, 'crop').click()
  await pen.draw(
    await at(page, 'p1', [
      [60, 140],
      [560, 310],
    ]),
  )
  await page.getByRole('button', { name: 'Ask or write a note' }).click()
  await expect(workspace(page)).toBeVisible()
  await expect(page.locator('[data-sheet="snippet"] img')).toBeVisible()
  await page.waitForTimeout(150)
}
/** Handwriting in the space below the crop. */
const scribble = async (page: Page, pen: Pencil) => {
  const pts: Pt[] = [
    [40, 300],
    [55, 340],
    [75, 300],
    [95, 340],
    [115, 300],
    [160, 320],
    [200, 300],
    [240, 340],
  ]
  await pen.draw(await at(page, 'snippet', pts, 640))
}
const count = (png: PNG, test: (r: number, g: number, b: number) => boolean) => {
  let n = 0
  for (let i = 0; i < png.data.length; i += 4) if (test(png.data[i]!, png.data[i + 1]!, png.data[i + 2]!)) n++
  return n
}
const isBlueInk = (r: number, g: number, b: number) => r < 80 && g > 60 && g < 130 && b > 180

test.beforeEach(async ({ page }) => {
  await openLibrary(page)
  await importPaper(page)
})

test('crop a diagram, write beside it, copy the picture for Claude, keep the answer', async ({ page }) => {
  const pen = await Pencil.of(page)
  await cropFigure(page, pen)
  await expect(page.getByText('Write your question here')).toBeVisible()
  await scribble(page, pen)
  await expect(page.getByText('Write your question here')).toHaveCount(0)
  await question(page).fill('Why does the directory send a message back?')
  await saved(page)
  await page.screenshot({ path: 'test-results/workspace.png' })

  await page.getByRole('button', { name: 'Ask Claude' }).click()
  const dialog = page.getByRole('dialog', { name: 'Ask Claude' })
  await expect(dialog.getByRole('img')).toBeVisible()
  const message = await dialog.getByLabel('Message').inputValue()
  expect(message).toContain('My question: Why does the directory send a message back?')
  expect(message).toContain('My handwritten notes are in the picture')
  expect(message).toContain('From "Delayed Invalidation in Small Directory Caches", page 2')
  await page.waitForTimeout(200)
  await page.screenshot({ path: 'test-results/ask.png' })

  await dialog.getByRole('button', { name: 'Copy picture' }).click()
  await expect(page.getByText('Picture copied. Paste it into Claude.')).toBeVisible()
  const bytes = await page.evaluate(async () => {
    const [item] = await navigator.clipboard.read()
    return [...new Uint8Array(await (await item!.getType('image/png')).arrayBuffer())]
  })
  const png = PNG.sync.read(Buffer.from(bytes))
  // Large enough for an AI to read, and holding both the figure and the handwriting.
  expect(png.width).toBeGreaterThan(1200)
  expect(count(png, isBlueInk)).toBeGreaterThan(400)
  expect(count(png, (r, g, b) => r < 60 && g < 60 && b < 60)).toBeGreaterThan(4000)

  await dialog.getByRole('button', { name: 'Copy message' }).click()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(message)

  // Coming back from Claude with the answer on the clipboard.
  await dialog.getByRole('button', { name: 'Close' }).click()
  await page.evaluate(() =>
    navigator.clipboard.writeText('The directory **invalidates** sharers. Cost: $s \\cdot e^{-d}$'),
  )
  await page.getByRole('button', { name: 'Paste answer' }).click()
  await expect(page.locator('.markdown strong')).toHaveText('invalidates')
  await expect(page.locator('.markdown math')).toBeVisible()
  await page.getByRole('radio', { name: 'Ask', exact: true }).click()
  await page.getByRole('switch', { name: 'Revisit this later' }).click()
  await page.getByRole('button', { name: 'Close' }).click()
  await expect(workspace(page)).toHaveCount(0)

  const [s] = await stored<Snip>(page, 'snippets')
  expect(s).toMatchObject({ kind: 'image', page: 2, revisit: true })
  expect(s!.asks.map((a) => a.how)).toEqual(['copy-image', 'copy-text'])
  expect(s!.text).toContain('Write buffer')

  // The pin on the page leads back to it, with the handwriting still there.
  await page.locator('.pin').click()
  await expect(page.locator('.markdown strong')).toHaveText('invalidates')
  await page.waitForTimeout(200)
  const shot = PNG.sync.read(await page.locator('[data-sheet="snippet"]').screenshot())
  expect(count(shot, isBlueInk)).toBeGreaterThan(200)
})

test('undo, redo and eraser work in the crop workspace', async ({ page }) => {
  const pen = await Pencil.of(page)
  await cropFigure(page, pen)
  await scribble(page, pen)
  await scribble(page, pen)
  await saved(page)
  expect(await marks(page)).toHaveLength(2)
  const ws = workspace(page)
  await ws.getByRole('button', { name: 'Undo' }).click()
  await saved(page)
  expect(await marks(page)).toHaveLength(1)
  await ws.getByRole('button', { name: 'Redo' }).click()
  await tool(page, 'eraser').click()
  await pen.draw(
    await at(
      page,
      'snippet',
      [
        [30, 320],
        [250, 320],
      ],
      640,
    ),
  )
  await saved(page)
  expect(await marks(page)).toHaveLength(0)
  await ws.getByRole('button', { name: 'Undo' }).click()
  await saved(page)
  expect(await marks(page)).toHaveLength(2)
})

test('the crop box can be adjusted, and marks on the page come along', async ({ page }) => {
  const pen = await Pencil.of(page)
  await goToPage(page, 2)
  await tool(page, 'shapes').click()
  await page.getByRole('button', { name: 'Circle', exact: true }).click()
  await pen.draw(
    await at(page, 'p1', [
      [360, 225],
      [450, 275],
    ]),
  )
  await tool(page, 'crop').click()
  await pen.draw(
    await at(page, 'p1', [
      [200, 140],
      [470, 250],
    ]),
  )
  const box = page.locator('.crop-box')
  const h0 = (await box.boundingBox())!.height
  const [c] = (await at(page, 'p1', [[335, 250]])) as [Pt]
  await page.mouse.move(...c)
  await page.mouse.down()
  await page.mouse.move(c[0], c[1] + 60, { steps: 4 })
  await page.mouse.up()
  expect((await box.boundingBox())!.height).toBeCloseTo(h0 + 60, 0)
  await page.getByRole('button', { name: 'Ask or write a note' }).click()
  await expect(workspace(page)).toBeVisible()
  await saved(page)
  const all = await marks(page)
  expect(all.map((m) => m.sheetId).sort()).toEqual(['p1', 'snippet'])
  await page.waitForTimeout(200)
  await page.screenshot({ path: 'test-results/crop-with-marks.png' })
})

test('crop around a shape hides what lies outside it', async ({ page }) => {
  const pen = await Pencil.of(page)
  await goToPage(page, 2)
  await tool(page, 'crop').click()
  await tool(page, 'crop').click()
  await page.getByRole('button', { name: 'Draw around it' }).click()
  // A triangle over the figure: its top right corner is outside.
  await pen.draw(
    await at(page, 'p1', [
      [60, 140],
      [60, 310],
      [560, 310],
      [60, 140],
    ]),
    12,
  )
  await page.getByRole('button', { name: 'Ask or write a note' }).click()
  await expect(page.locator('[data-sheet="snippet"] img')).toBeVisible()
  const corner = await page.evaluate(async () => {
    const img = document.querySelector<HTMLImageElement>('[data-sheet="snippet"] img')!
    await img.decode()
    const c = document.createElement('canvas')
    c.width = img.naturalWidth
    c.height = img.naturalHeight
    const x = c.getContext('2d')!
    x.drawImage(img, 0, 0)
    const dark = (sx: number, sy: number, w: number, h: number) => {
      const d = x.getImageData(sx, sy, w, h).data
      let n = 0
      for (let i = 0; i < d.length; i += 4) if (d[i]! < 100) n++
      return n
    }
    const w = c.width
    const h = c.height
    return { outside: dark(w * 0.7, 0, w * 0.3, h * 0.5), inside: dark(0, h * 0.5, w * 0.6, h * 0.5) }
  })
  expect(corner.outside).toBe(0)
  expect(corner.inside).toBeGreaterThan(100)
})

test('a crop can include notes written beside the page', async ({ page }) => {
  const pen = await Pencil.of(page)
  await goToPage(page, 2)
  await tool(page, 'pen').click()
  await pen.draw(
    await at(page, 'p1', [
      [-200, 200],
      [-150, 240],
      [-100, 200],
      [-60, 240],
    ]),
  )
  await tool(page, 'crop').click()
  await pen.draw(
    await at(page, 'p1', [
      [-250, 140],
      [330, 310],
    ]),
  )
  await page.getByRole('button', { name: 'Ask or write a note' }).click()
  await expect(page.locator('[data-sheet="snippet"] img')).toBeVisible()
  await page.getByRole('button', { name: 'Ask Claude' }).click()
  await page.getByRole('button', { name: 'Copy picture' }).click()
  await expect(page.getByText(/Picture copied/)).toBeVisible()
  const bytes = await page.evaluate(async () => {
    const [item] = await navigator.clipboard.read()
    return [...new Uint8Array(await (await item!.getType('image/png')).arrayBuffer())]
  })
  const png = PNG.sync.read(Buffer.from(bytes))
  expect(count(png, isBlueInk)).toBeGreaterThan(300)
  expect(count(png, (r, g, b) => r < 60 && g < 60 && b < 60)).toBeGreaterThan(1500)
})

test('copy a crop straight from the page', async ({ page }) => {
  const pen = await Pencil.of(page)
  await goToPage(page, 2)
  await tool(page, 'crop').click()
  await pen.draw(
    await at(page, 'p1', [
      [140, 330],
      [470, 375],
    ]),
  )
  await page.locator('.action-bar').getByRole('button', { name: 'Copy' }).click()
  await expect(page.getByText('Picture copied. Paste it anywhere.')).toBeVisible()
  const width = await page.evaluate(async () => {
    const [item] = await navigator.clipboard.read()
    return (await createImageBitmap(await item!.getType('image/png'))).width
  })
  // A small equation is drawn again from the PDF at about 430 dots per inch.
  expect(width).toBeGreaterThan(1800)
  expect(await stored(page, 'snippets')).toHaveLength(0)
})

test('ask ChatGPT about selected code, keeping it exact', async ({ page }) => {
  const pen = await Pencil.of(page)
  await goToPage(page, 3)
  await tool(page, 'words').click()
  await page.waitForTimeout(250)
  await pen.draw(
    await at(page, 'p2', [
      [88, 252],
      [90, 396],
    ]),
  )
  await page.getByRole('button', { name: 'Ask AI' }).click()
  await expect(page.getByRole('radio', { name: 'Code' })).toHaveAttribute('aria-checked', 'true')
  await page.getByRole('button', { name: 'Ask ChatGPT' }).click()
  const dialog = page.getByRole('dialog', { name: 'Ask ChatGPT' })
  const message = await dialog.getByLabel('Message').inputValue()
  expect(message).toContain('    while (b->head != b->tail) {\n        entry_t *e = &b->slot[b->head];')
  await dialog.getByRole('button', { name: 'Copy message' }).click()
  await dialog.getByRole('radio', { name: 'Claude' }).click()
  await expect(page.getByRole('dialog', { name: 'Ask Claude' })).toBeVisible()
  await page.getByRole('button', { name: 'Close' }).last().click()
  await page.getByRole('button', { name: 'Close' }).click()
  const [s] = await stored<Snip>(page, 'snippets')
  expect(s).toMatchObject({ kind: 'text', page: 3 })
  expect(s!.asks).toHaveLength(1)
})

test('a passage that was not asked about is not kept', async ({ page }) => {
  const pen = await Pencil.of(page)
  await tool(page, 'words').click()
  await page.waitForTimeout(250)
  await pen.draw(
    await at(page, 'p0', [
      [80, 157],
      [135, 157],
    ]),
  )
  await page.getByRole('button', { name: 'Ask AI' }).click()
  await page.getByRole('button', { name: 'Close' }).click()
  await expect(workspace(page)).toHaveCount(0)
  expect(await stored(page, 'snippets')).toHaveLength(0)
})

test('the share sheet gets one picture and the message, never the PDF; cancelling is not success', async ({
  page,
}) => {
  await page.evaluate(() => {
    const w = window as unknown as { shares: unknown[]; mode: string }
    w.shares = []
    w.mode = 'ok'
    Object.defineProperty(navigator, 'canShare', { value: () => true, configurable: true })
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: (d: ShareData) => {
        w.shares.push({
          text: d.text,
          files: d.files?.map((f) => ({ name: f.name, type: f.type, size: f.size })),
        })
        return w.mode === 'ok' ? Promise.resolve() : Promise.reject(new DOMException('x', w.mode))
      },
    })
  })
  const pen = await Pencil.of(page)
  await cropFigure(page, pen)
  await page.getByRole('button', { name: 'Ask Claude' }).click()
  const share = page.getByRole('button', { name: 'Share to Claude' })
  await page.evaluate(() => ((window as unknown as { mode: string }).mode = 'AbortError'))
  await share.click()
  await expect(page.getByText('Sharing was cancelled. Nothing was sent.')).toBeVisible()
  await page.evaluate(() => ((window as unknown as { mode: string }).mode = 'ok'))
  await share.click()
  await expect(page.getByText(/^Shared\./)).toBeVisible()
  const shares = await page.evaluate(
    () => (window as unknown as { shares: { files: { type: string }[] }[] }).shares,
  )
  expect(shares).toHaveLength(2)
  expect(shares[1]!.files).toHaveLength(1)
  expect(shares[1]!.files[0]!.type).toBe('image/png')
  await page.getByRole('button', { name: 'Close' }).last().click()
  await page.getByRole('button', { name: 'Close' }).click()
  const [s] = await stored<Snip>(page, 'snippets')
  expect(s!.asks.map((a) => a.how)).toEqual(['share'])
})

test('snippets view: search, filters, reopen, delete with undo', async ({ page }) => {
  const pen = await Pencil.of(page)
  await cropFigure(page, pen)
  await question(page).fill('What is a write buffer?')
  await page.getByRole('switch', { name: 'Revisit this later' }).click()
  await page.getByRole('button', { name: 'Close' }).click()
  await page.getByRole('button', { name: 'Library' }).click()
  await page.getByRole('button', { name: 'Snippets and answers' }).click()
  const card = page.locator('.snip-card')
  await expect(card).toHaveCount(1)
  await expect(card.locator('img')).toBeVisible()
  await page.screenshot({ path: 'test-results/snippets.png' })
  await page.getByRole('radio', { name: 'Answered', exact: true }).click()
  await expect(card).toHaveCount(0)
  await page.getByRole('radio', { name: 'To revisit' }).click()
  await expect(card).toHaveCount(1)
  await page.getByLabel('Search snippets').fill('write buffer')
  await expect(card).toHaveCount(1)
  await card.click()
  await expect(question(page)).toHaveValue('What is a write buffer?')
  await page.getByRole('radio', { name: 'Details' }).click()
  await page.getByRole('button', { name: 'Delete snippet' }).click()
  await expect(card).toHaveCount(0)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(card).toHaveCount(1)
  await card.click()
  await page.getByRole('button', { name: 'Show in paper' }).click()
  await expect(page.getByRole('button', { name: /^Page 2 of 4/ })).toBeVisible()
})

for (const [name, viewport] of [
  ['half screen beside Claude', { width: 585, height: 820 }],
  ['one third', { width: 375, height: 820 }],
  ['portrait', { width: 820, height: 1180 }],
] as const)
  test(`the whole crop flow fits in ${name}`, async ({ page }) => {
    await page.setViewportSize(viewport)
    const pen = await Pencil.of(page)
    await page.waitForTimeout(300)
    await cropFigure(page, pen)
    await scribble(page, pen)
    await page.screenshot({ path: `test-results/flow-${viewport.width}.png` })
    await page.getByRole('button', { name: 'Ask Claude' }).click()
    await expect(page.getByRole('dialog', { name: 'Ask Claude' }).getByRole('img')).toBeVisible()
    await page.waitForTimeout(150)
    await page.screenshot({ path: `test-results/ask-${viewport.width}.png` })
    const wide = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
    expect(wide).toBe(false)
    await page.getByRole('button', { name: 'Copy picture' }).click()
    await expect(page.getByText(/Picture copied/)).toBeVisible()
  })
