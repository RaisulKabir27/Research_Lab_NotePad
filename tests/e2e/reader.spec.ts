import { expect, test } from '@playwright/test'
import {
  at,
  colorAt,
  importPaper,
  marks,
  openLibrary,
  Pencil,
  saved,
  sheet,
  stored,
  tool,
  type Pt,
} from './helpers'

test.beforeEach(async ({ page }) => {
  await openLibrary(page)
  await importPaper(page)
})

test('goes to a page and opens there again after a restart', async ({ page }) => {
  await page.getByRole('button', { name: /^Page 1 of 4/ }).click()
  await page.getByPlaceholder('1 to 4').fill('3')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: /^Page 3 of 4/ })).toBeVisible()
  await page.waitForTimeout(400)
  await page.reload()
  await expect(page.getByRole('button', { name: /^Page 3 of 4/ })).toBeVisible()
  await expect(sheet(page, 'p2').locator('[data-drawn="1"]')).toBeVisible()
})

test('zooming and turning the iPad keep the same place on screen', async ({ page }) => {
  await page.getByRole('button', { name: /^Page 1 of 4/ }).click()
  await page.getByPlaceholder('1 to 4').fill('2')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(300)
  await page.getByRole('button', { name: /^Zoom/ }).click()
  await page.getByRole('button', { name: 'Zoom in' }).click()
  await page.getByRole('button', { name: 'Zoom in' }).click()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: /^Page 2 of 4/ })).toBeVisible()
  await page.setViewportSize({ width: 820, height: 1180 })
  await expect(page.getByRole('button', { name: /^Page 2 of 4/ })).toBeVisible()
  await page.setViewportSize({ width: 585, height: 820 })
  await expect(page.getByRole('button', { name: /^Page 2 of 4/ })).toBeVisible()
})

test('pencil strokes land where the pencil was, at any zoom, and survive a restart', async ({ page }) => {
  const pen = await Pencil.of(page)
  await tool(page, 'pen').click()
  await page.getByRole('button', { name: 'Red', exact: true }).click()
  await pen.draw(
    await at(page, 'p0', [
      [100, 110],
      [300, 110],
    ]),
    20,
  )
  await saved(page)
  const [m] = await marks(page)
  expect(m).toMatchObject({ type: 'pen', sheetId: 'p0', color: '#d92d2d' })
  expect(m!.pts![0]).toBeCloseTo(100, 0)
  expect(m!.pts![1]).toBeCloseTo(110, 0)
  const isRed = async () => {
    const [p] = (await at(page, 'p0', [[200, 110]])) as [Pt]
    const [r, g, b] = await colorAt(page, p, 1)
    // At a small zoom the line is about one pixel thick and its edges are soft.
    return r > 180 && r - g > 80 && r - b > 80
  }
  expect(await isRed()).toBe(true)

  await page.getByRole('button', { name: /^Zoom/ }).click()
  await page.getByRole('button', { name: 'Fit whole page' }).click()
  await page.waitForTimeout(300)
  expect(await isRed()).toBe(true)
  await page.setViewportSize({ width: 820, height: 1180 })
  await page.waitForTimeout(400)
  expect(await isRed()).toBe(true)

  await page.reload()
  await expect(sheet(page, 'p0').locator('[data-drawn="1"]')).toBeVisible()
  await page.waitForTimeout(200)
  expect(await isRed()).toBe(true)
  expect(await marks(page)).toHaveLength(1)
})

test('a finger scrolls while the pen tool is on, and never draws', async ({ page }) => {
  const pen = await Pencil.of(page)
  await tool(page, 'pen').click()
  const top = () => page.locator('.reader .scroller').evaluate((e) => e.scrollTop)
  const before = await top()
  await pen.fingers([[[600, 700]], [[600, 640]], [[600, 560]], [[600, 460]], [[600, 360]], [[600, 260]]])
  await expect.poll(top).toBeGreaterThan(before + 150)
  expect(await marks(page)).toHaveLength(0)
})

test('a palm resting next to the pencil does nothing', async ({ page }) => {
  const pen = await Pencil.of(page)
  await tool(page, 'pen').click()
  const top = () => page.locator('.reader .scroller').evaluate((e) => e.scrollTop)
  const [a, b] = (await at(page, 'p0', [
    [100, 200],
    [200, 200],
  ])) as [Pt, Pt]
  const before = await top()
  await pen.draw([a, b])
  // The palm lands right after the stroke and slides.
  await pen.fingers([[[700, 700]], [[700, 600]], [[700, 450]]])
  expect(await top()).toBe(before)
  await saved(page)
  expect(await marks(page)).toHaveLength(1)
})

test('two fingers zoom around the point between them', async ({ page }) => {
  const pen = await Pencil.of(page)
  await tool(page, 'pen').click()
  const width = async () => (await sheet(page, 'p0').boundingBox())!.width
  const before = await width()
  const box = (await sheet(page, 'p0').boundingBox())!
  const rel = (600 - box.x) / box.width
  const frames: Pt[][] = []
  for (let i = 0; i <= 10; i++)
    frames.push([
      [560 - i * 12, 400],
      [640 + i * 12, 400],
    ])
  await pen.fingers(frames)
  await expect.poll(width).toBeGreaterThan(before * 2)
  const after = (await sheet(page, 'p0').boundingBox())!
  expect((600 - after.x) / after.width).toBeCloseTo(rel, 1)
  expect(await marks(page)).toHaveLength(0)
})

test('drawing with a finger can be turned on', async ({ page }) => {
  await page.getByRole('button', { name: 'Library' }).click()
  await page.getByRole('button', { name: 'Settings and backup' }).click()
  await page.getByRole('switch', { name: /Draw with a finger/ }).click()
  await page.getByRole('button', { name: 'Close' }).click()
  await page.locator('.paper-open').click()
  await expect(sheet(page, 'p0').locator('[data-drawn="1"]')).toBeVisible()
  const pen = await Pencil.of(page)
  await tool(page, 'pen').click()
  await pen.fingers([[[500, 400]], [[540, 420]], [[600, 440]], [[660, 420]]])
  await saved(page)
  expect(await marks(page)).toHaveLength(1)
  const top = () => page.locator('.reader .scroller').evaluate((e) => e.scrollTop)
  await pen.fingers([
    [
      [500, 600],
      [600, 600],
    ],
    [
      [500, 500],
      [600, 500],
    ],
    [
      [500, 380],
      [600, 380],
    ],
    [
      [500, 300],
      [600, 300],
    ],
  ])
  await expect.poll(top).toBeGreaterThan(150)
  expect(await marks(page)).toHaveLength(1)
})

test('shapes in red, yellow and green, then undo, redo and erase', async ({ page }) => {
  const pen = await Pencil.of(page)
  const draw = async (shape: string, color: string, from: Pt, to: Pt) => {
    await tool(page, 'shapes').click()
    await page.getByRole('button', { name: shape, exact: true }).click()
    await page.locator('.style-strip').getByRole('button', { name: color, exact: true }).click()
    await pen.draw(await at(page, 'p0', [from, to]))
  }
  await draw('Circle', 'Red', [80, 130], [200, 170])
  await draw('Rectangle', 'Yellow', [320, 130], [420, 170])
  await draw('Arrow', 'Green', [80, 220], [200, 260])
  await draw('Line', 'Blue', [320, 220], [420, 260])
  await saved(page)
  expect((await marks(page)).map((m) => m.type).sort()).toEqual(['arrow', 'ellipse', 'line', 'rect'])
  const undo = page.getByRole('button', { name: 'Undo' })
  await undo.click()
  await undo.click()
  await saved(page)
  expect((await marks(page)).map((m) => m.type).sort()).toEqual(['ellipse', 'rect'])
  await page.getByRole('button', { name: 'Redo' }).click()
  await saved(page)
  expect(await marks(page)).toHaveLength(3)
  await page.screenshot({ path: 'test-results/shapes.png' })

  await tool(page, 'eraser').click()
  // Rubbing inside the circle misses its line; crossing the line removes it.
  await pen.draw(
    await at(page, 'p0', [
      [130, 150],
      [150, 150],
    ]),
  )
  await saved(page)
  expect(await marks(page)).toHaveLength(3)
  await pen.draw(
    await at(page, 'p0', [
      [70, 150],
      [95, 150],
    ]),
  )
  await saved(page)
  expect((await marks(page)).map((m) => m.type).sort()).toEqual(['arrow', 'rect'])
  await undo.click()
  await saved(page)
  expect(await marks(page)).toHaveLength(3)
})

test('the eraser can remove only what it touches', async ({ page }) => {
  const pen = await Pencil.of(page)
  await tool(page, 'pen').click()
  await pen.draw(
    await at(page, 'p0', [
      [100, 100],
      [300, 100],
    ]),
    20,
  )
  await tool(page, 'eraser').click()
  await tool(page, 'eraser').click()
  await page.getByRole('radio', { name: 'Only what it touches' }).click()
  await page.keyboard.press('Escape')
  await pen.draw(
    await at(page, 'p0', [
      [200, 80],
      [200, 120],
    ]),
  )
  await saved(page)
  expect(await marks(page)).toHaveLength(2)
  await page.getByRole('button', { name: 'Undo' }).click()
  await saved(page)
  expect(await marks(page)).toHaveLength(1)
})

test('marks can be selected, moved, resized, recolored, copied and deleted', async ({ page }) => {
  const pen = await Pencil.of(page)
  await tool(page, 'shapes').click()
  await page.getByRole('button', { name: 'Rectangle', exact: true }).click()
  await pen.draw(
    await at(page, 'p0', [
      [100, 300],
      [200, 340],
    ]),
  )
  await tool(page, 'select').click()
  await pen.draw(
    await at(page, 'p0', [
      [100, 320],
      [150, 370],
    ]),
  )
  await saved(page)
  let [m] = await marks(page)
  expect(m!.x).toBeCloseTo(150, 0)
  expect(m!.y).toBeCloseTo(350, 0)
  await pen.draw(
    await at(page, 'p0', [
      [251, 391],
      [301, 431],
    ]),
  )
  await saved(page)
  ;[m] = await marks(page)
  expect(m!.w).toBeGreaterThan(140)
  await page.locator('.float-bar').getByRole('button', { name: 'Green' }).click()
  await page.locator('.float-bar').getByRole('button', { name: 'Duplicate' }).click()
  await saved(page)
  expect((await marks(page)).map((x) => x.color)).toEqual(['#1d9a50', '#1d9a50'])
  await page.locator('.float-bar').getByRole('button', { name: 'Delete' }).click()
  await saved(page)
  expect(await marks(page)).toHaveLength(1)
})

test('select text with the pencil, then highlight, underline and copy it', async ({ page }) => {
  const pen = await Pencil.of(page)
  await tool(page, 'words').click()
  await page.waitForTimeout(300)
  await pen.draw(
    await at(page, 'p0', [
      [80, 157],
      [285, 170],
    ]),
  )
  await page.getByRole('button', { name: 'Highlight', exact: true }).click()
  await saved(page)
  const [h] = await marks(page)
  expect(h).toMatchObject({ type: 'highlight' })
  expect(h!.text).toBe(
    'The write buffer absorbs short bursts of stores so that the pipeline does not wait for the shared cache. When',
  )
  expect(h!.rects).toHaveLength(2)
  await pen.draw(
    await at(page, 'p0', [
      [80, 157],
      [135, 157],
    ]),
  )
  await page.getByRole('button', { name: 'Underline' }).click()
  await pen.draw(
    await at(page, 'p0', [
      [80, 157],
      [135, 157],
    ]),
  )
  await page.getByRole('button', { name: 'Copy text' }).click()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('The write buffer')
  await page.screenshot({ path: 'test-results/textmarks.png' })
})

test('ordinary press-and-drag selection works in reading mode', async ({ page }) => {
  const [a, b] = (await at(page, 'p0', [
    [74, 157],
    [150, 157],
  ])) as [Pt, Pt]
  await page.mouse.move(...a)
  await page.mouse.down()
  await page.mouse.move(...b, { steps: 6 })
  await page.mouse.up()
  await expect(page.getByRole('button', { name: 'Ask AI' })).toBeVisible()
  await page.getByRole('button', { name: 'Highlight', exact: true }).click()
  await saved(page)
  expect((await marks(page))[0]!.text).toBe('The write buffer')
})

test('words stay black under every kind of highlight, on pages and in crops', async ({ page }) => {
  const pen = await Pencil.of(page)
  const check = async (id: string, width: number, x1: number, x2: number, y: number) => {
    await page.waitForTimeout(250)
    const [a, b] = (await at(
      page,
      id,
      [
        [x1, y],
        [x2, y],
      ],
      width,
    )) as [Pt, Pt]
    const { PNG } = await import('pngjs')
    const png = PNG.sync.read(
      await page.screenshot({ clip: { x: a[0], y: a[1] - 5, width: b[0] - a[0], height: 10 } }),
    )
    let black = 0
    let yellow = 0
    for (let i = 0; i < png.data.length; i += 4) {
      const [r, g, bl] = [png.data[i]!, png.data[i + 1]!, png.data[i + 2]!]
      if (Math.max(r, g, bl) < 90) black++
      if (r > 230 && bl < 190) yellow++
    }
    expect(black).toBeGreaterThan(300)
    expect(yellow).toBeGreaterThan(1500)
  }
  await tool(page, 'highlighter').click()
  await pen.draw(
    await at(page, 'p0', [
      [75, 157],
      [290, 157],
    ]),
    10,
  )
  await check('p0', 612, 80, 280, 157)
  await page.getByRole('button', { name: /^Zoom/ }).click()
  await page.getByRole('button', { name: 'Fit whole page' }).click()
  await page.getByRole('button', { name: /^Zoom/ }).click()
  await page.getByRole('button', { name: 'Fit page width' }).click()
  await page.waitForTimeout(300)
  await check('p0', 612, 80, 280, 157)
  await tool(page, 'crop').click()
  await pen.draw(
    await at(page, 'p0', [
      [70, 140],
      [300, 240],
    ]),
  )
  await page.getByRole('button', { name: 'Ask or write a note' }).click()
  await expect(page.locator('[data-sheet="snippet"] img')).toBeVisible()
  // The crop is 230 points wide and drawn 640 wide.
  const k = 640 / 230
  await check('snippet', 640, 10 * k, 210 * k, 17 * k)
})

test('typed notes can be added, edited and removed', async ({ page }) => {
  const pen = await Pencil.of(page)
  await tool(page, 'text').click()
  const [p] = (await at(page, 'p0', [[330, 400]])) as [Pt]
  await pen.draw([p, p])
  const editor = page.getByLabel('Typed note')
  await expect(editor).toBeFocused()
  await editor.fill('Check the proof')
  await page.getByRole('button', { name: 'Zoom' }).first().focus()
  await saved(page)
  expect((await marks(page))[0]).toMatchObject({ type: 'text', text: 'Check the proof' })
  await pen.draw([p, p])
  await expect(editor).toHaveValue('Check the proof')
  await editor.fill('')
  await page.getByRole('button', { name: 'Zoom' }).first().focus()
  await saved(page)
  expect(await marks(page)).toHaveLength(0)
})

test('every page opens with space to write on the left and the right', async ({ page }) => {
  const pen = await Pencil.of(page)
  const p0 = sheet(page, 'p0')
  const [whole, paper] = [(await p0.boundingBox())!, (await p0.locator('.sheet-page').boundingBox())!]
  // Both spaces are on screen at once, each half as wide as the page.
  expect(whole.x).toBeGreaterThanOrEqual(0)
  expect(whole.x + whole.width).toBeLessThanOrEqual(1180)
  expect(paper.x - whole.x).toBeCloseTo(paper.width / 2, -1)
  expect(whole.x + whole.width - paper.x - paper.width).toBeCloseTo(paper.width / 2, -1)

  await tool(page, 'pen').click()
  await pen.draw(
    await at(page, 'p0', [
      [-250, 100],
      [-60, 140],
    ]),
  )
  await pen.draw(
    await at(page, 'p0', [
      [660, 100],
      [880, 140],
    ]),
  )
  // An arrow may start on the page and end beside it.
  await tool(page, 'shapes').click()
  await page.getByRole('button', { name: 'Arrow', exact: true }).click()
  await pen.draw(
    await at(page, 'p0', [
      [90, 300],
      [-80, 330],
    ]),
  )
  await tool(page, 'text').click()
  const [t] = (await at(page, 'p0', [[-280, 400]])) as [Pt]
  await pen.draw([t, t])
  await page.getByLabel('Typed note').fill('How does git work?')
  await page.getByRole('button', { name: 'Undo' }).focus()
  await saved(page)
  const all = await marks(page)
  expect(all).toHaveLength(4)
  const xs = all.filter((m) => m.type === 'pen').map((m) => m.pts![0]!)
  expect(Math.min(...xs)).toBeCloseTo(-250, 0)
  expect(Math.max(...xs)).toBeCloseTo(660, 0)
  const text = all.find((m) => m.type === 'text')!
  expect(text.x! + text.w!).toBeLessThanOrEqual(0)

  await page.reload()
  await expect(p0.locator('[data-drawn="1"]')).toBeVisible()
  await page.waitForTimeout(300)
  const [l, r] = (await at(page, 'p0', [
    [-155, 120],
    [770, 120],
  ])) as [Pt, Pt]
  for (const p of [l, r]) {
    const [red, , blue] = await colorAt(page, p, 3)
    expect(blue - red).toBeGreaterThan(60)
  }
  await page.screenshot({ path: 'test-results/space.png' })
})

test('a paper marked up in version 1.0 gets the space, and its marks do not move', async ({ page }) => {
  const pen = await Pencil.of(page)
  await tool(page, 'pen').click()
  await pen.draw(
    await at(page, 'p0', [
      [100, 110],
      [300, 110],
    ]),
    20,
  )
  await saved(page)
  const before = await marks(page)
  await page.getByRole('button', { name: 'Library' }).click()
  // Put the record back to what version 1.0 wrote.
  await page.evaluate(async () => {
    const open = indexedDB.open('researchlab')
    await new Promise((r) => (open.onsuccess = r))
    const store = open.result.transaction('docs', 'readwrite').objectStore('docs')
    const all = store.getAll()
    await new Promise((r) => (all.onsuccess = r))
    const d = all.result[0] as Record<string, unknown>
    delete d.space
    d.margin = 0
    d.position = { sheetId: 'p0', offset: 0, zoomMode: 'paper', zoom: 1, at: Date.now() }
    await new Promise((r) => (store.put(d).onsuccess = r))
    open.result.close()
  })
  await page.reload()
  await page.locator('.paper-open').click()
  await expect(sheet(page, 'p0').locator('[data-drawn="1"]')).toBeVisible()
  await expect(sheet(page, 'p0').locator('.sheet-margin')).toHaveCount(2)
  expect((await sheet(page, 'p0').boundingBox())!.width).toBeLessThan(1180)
  await page.waitForTimeout(300)
  expect((await marks(page)).map((m) => m.pts)).toEqual(before.map((m) => m.pts))
  const [p] = (await at(page, 'p0', [[200, 110]])) as [Pt]
  const [r, , b] = await colorAt(page, p, 1)
  expect(b - r).toBeGreaterThan(100)
})

test('in half screen the page fills the window, and the space is a swipe or one tap away', async ({
  page,
}) => {
  await page.setViewportSize({ width: 585, height: 820 })
  await page.waitForTimeout(300)
  const paper = sheet(page, 'p0').locator('.sheet-page')
  const box = (await paper.boundingBox())!
  expect(Math.abs(box.x - 12)).toBeLessThan(1)
  expect(box.width).toBeCloseTo(561, 0)
  const pen = await Pencil.of(page)
  await tool(page, 'pen').click()
  const left = () => page.locator('.reader .scroller').evaluate((e) => e.scrollLeft)
  const start = await left()
  await pen.fingers([[[300, 400]], [[250, 400]], [[180, 400]], [[100, 400]], [[40, 400]]])
  await expect.poll(left).toBeGreaterThan(start + 100)
  await pen.fingers([[[100, 400]], [[200, 400]], [[350, 400]], [[500, 400]]])
  await pen.fingers([[[100, 400]], [[200, 400]], [[350, 400]], [[500, 400]]])
  await expect.poll(left).toBeLessThan(start - 50)
  expect(await marks(page)).toHaveLength(0)
  await page.getByRole('button', { name: 'Show writing space' }).click()
  await expect.poll(async () => (await sheet(page, 'p0').boundingBox())!.width).toBeLessThan(585)
  await page.getByRole('button', { name: 'Fit page width' }).click()
  await expect.poll(async () => Math.round((await paper.boundingBox())!.width)).toBe(561)
  expect(Math.abs((await paper.boundingBox())!.x - 12)).toBeLessThan(1)
})

test('writing space can be moved or turned off, but pages with notes keep it', async ({ page }) => {
  const pen = await Pencil.of(page)
  const spaces = (id: string) => sheet(page, id).locator('.sheet-margin')
  await tool(page, 'pen').click()
  await pen.draw(
    await at(page, 'p0', [
      [-200, 100],
      [-60, 140],
    ]),
  )
  await saved(page)
  const choose = async (name: string) => {
    await page.getByRole('button', { name: 'More', exact: true }).click()
    await page.getByRole('radio', { name, exact: true }).click()
    await page.keyboard.press('Escape')
  }
  await choose('Off')
  await expect(spaces('p1')).toHaveCount(0)
  await expect(sheet(page, 'p0').locator('.sheet-margin-left')).toHaveCount(1)
  await expect(sheet(page, 'p0').locator('.sheet-margin-right')).toHaveCount(0)
  await choose('Right')
  await expect(sheet(page, 'p1').locator('.sheet-margin-right')).toHaveCount(1)
  await expect(sheet(page, 'p1').locator('.sheet-margin-left')).toHaveCount(0)
  await page.reload()
  await expect(sheet(page, 'p1').locator('.sheet-margin-right')).toHaveCount(1)
})

test('messages are small, and the pencil works while one is showing', async ({ page }) => {
  const pen = await Pencil.of(page)
  await tool(page, 'words').click()
  await page.waitForTimeout(300)
  await pen.draw(
    await at(page, 'p0', [
      [80, 157],
      [135, 157],
    ]),
  )
  await page.getByRole('button', { name: 'Copy text' }).click()
  const message = page.locator('.toast', { hasText: 'Text copied.' })
  const box = (await message.boundingBox())!
  expect(box.height).toBeLessThan(70)
  expect(box.y).toBeGreaterThan(50)
  expect(box.y + box.height).toBeLessThan(200)
  await tool(page, 'pen').click()
  const y = box.y + box.height / 2
  await pen.draw([
    [box.x - 40, y],
    [box.x + box.width + 40, y],
  ])
  await saved(page)
  expect(await marks(page)).toHaveLength(1)
  await expect(message).toHaveCount(0, { timeout: 4000 })
})

test('note pages', async ({ page }) => {
  const pen = await Pencil.of(page)
  await tool(page, 'pen').click()
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('button', { name: 'Add a note page here' }).click()
  await page.getByRole('radio', { name: 'Grid' }).click()
  await page.getByRole('button', { name: 'Add page' }).click()
  await expect(page.locator('.sheet-note')).toBeVisible()
  await expect(page.getByRole('button', { name: /Go to page/ })).toContainText('Notes')
  await page.waitForTimeout(300)
  const id = (await page.locator('.sheet-note').getAttribute('data-sheet'))!
  await pen.draw(
    await at(page, id, [
      [100, 100],
      [300, 140],
    ]),
  )
  await saved(page)
  expect(await marks(page)).toHaveLength(1)
  await page.screenshot({ path: 'test-results/notes.png' })

  await tool(page, 'read').click()
  await page.getByRole('button', { name: 'Delete this note page' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete page' }).click()
  await expect(page.locator('.sheet-note')).toHaveCount(0)
  await page.getByRole('button', { name: 'Undo' }).last().click()
  await expect(page.locator('.sheet-note')).toHaveCount(1)
  expect(await marks(page)).toHaveLength(1)
})

test('find in the paper, contents, bookmarks, marks and links', async ({ page }) => {
  await page.getByRole('button', { name: 'Find in this paper' }).click()
  await page.getByRole('searchbox', { name: 'Find in this paper' }).fill('directory')
  await expect(page.locator('.find [role=status]')).toContainText('matches')
  await page
    .locator('.find-hit')
    .filter({ hasText: 'Notes on directories' })
    .or(page.locator('.find-hit').last())
    .last()
    .click()
  await expect(page.locator('.found-box').first()).toBeVisible()

  await page.getByRole('tab', { name: 'Contents' }).click()
  await page.getByRole('button', { name: '4 Results' }).click()
  await expect(page.getByRole('button', { name: /^Page 3 of 4/ })).toBeVisible()
  await page.getByRole('button', { name: 'Bookmark this page' }).click()
  await expect(page.getByLabel('Bookmark name')).toHaveValue('Page 3')
  await page.getByRole('button', { name: 'Hide side panel' }).click()

  await page.getByRole('button', { name: /^Page 3 of 4/ }).click()
  await page.getByPlaceholder('1 to 4').fill('1')
  await page.keyboard.press('Enter')
  await page.locator('[data-sheet="p0"] .page-link').click()
  await expect(page.getByRole('button', { name: /^Page 3 of 4/ })).toBeVisible()
  await page.getByRole('button', { name: 'Back to page 1' }).click()
  await expect(page.getByRole('button', { name: /^Page 1 of 4/ })).toBeVisible()
})

test('works with a scan: no text, but it can be marked and cropped', async ({ page }) => {
  await page.getByRole('button', { name: 'Library' }).click()
  await importPaper(page, 'samples/scanned-page.pdf')
  const pen = await Pencil.of(page)
  await tool(page, 'words').click()
  await page.waitForTimeout(200)
  await pen.draw(
    await at(page, 'p0', [
      [100, 200],
      [200, 200],
    ]),
  )
  await expect(page.getByText(/no selectable text/)).toBeVisible()
  await tool(page, 'crop').click()
  await pen.draw(
    await at(page, 'p0', [
      [100, 100],
      [400, 200],
    ]),
  )
  await page.getByRole('button', { name: 'Ask or write a note' }).click()
  await expect(page.getByRole('dialog', { name: 'Crop workspace' })).toBeVisible()
})

test('a 300-page paper keeps only nearby pages in memory', async ({ page }) => {
  test.setTimeout(90_000)
  await page.getByRole('button', { name: 'Library' }).click()
  await importPaper(page, 'samples/long-300-pages.pdf')
  const canvases = () => page.locator('.reader canvas').count()
  expect(await canvases()).toBeLessThan(8)
  await page.getByRole('button', { name: /^Page 1 of 300/ }).click()
  await page.getByPlaceholder('1 to 300').fill('250')
  await page.keyboard.press('Enter')
  await expect(sheet(page, 'p249').locator('[data-drawn="1"]')).toBeVisible()
  await page.locator('.reader .scroller').evaluate(async (e) => {
    for (let i = 0; i < 60; i++) {
      e.scrollTop -= 900
      await new Promise((r) => requestAnimationFrame(r))
    }
  })
  await page.waitForTimeout(800)
  expect(await canvases()).toBeLessThan(8)
  await page.getByRole('button', { name: 'Find in this paper' }).click()
  await page.getByRole('searchbox', { name: 'Find in this paper' }).fill('zebra299')
  await expect(page.locator('.find-hit')).toHaveCount(1, { timeout: 30_000 })
})

test('sharp text at high zoom', async ({ page }) => {
  await page.getByRole('button', { name: /^Zoom/ }).click()
  for (let i = 0; i < 6; i++) await page.getByRole('button', { name: 'Zoom in' }).click()
  await page.keyboard.press('Escape')
  await expect(sheet(page, 'p0').locator('canvas.layer-paper')).toHaveCount(2)
  await page.waitForTimeout(500)
  await page.screenshot({ path: 'test-results/zoom.png' })
})

test('hiding the controls leaves the page and a way back', async ({ page }) => {
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('button', { name: 'Hide the controls' }).click()
  await expect(page.locator('.topbar')).toHaveCount(0)
  await page.getByRole('button', { name: 'Show the controls' }).click()
  await expect(page.locator('.topbar')).toBeVisible()
})

test('the reading position is saved', async ({ page }) => {
  await page.locator('.reader .scroller').evaluate((e) => (e.scrollTop = 900))
  await page.waitForTimeout(500)
  const [doc] = await stored<{ position: { sheetId: string; offset: number } }>(page, 'docs')
  expect(doc!.position.sheetId).toBe('p1')
  expect(doc!.position.offset).toBeGreaterThanOrEqual(0)
})
