import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, test, type Page } from '@playwright/test'
import { PNG } from 'pngjs'
import { at, importPaper, marks, openLibrary, Pencil, SAMPLE, saved, stored, tool, type Pt } from './helpers'

// Exported files are opened with Poppler, a different PDF program from the ones inside the app.
const DPI = 144
function renderPdf(file: string, page: number): PNG {
  const out = join(mkdtempSync(join(tmpdir(), 'rl-')), 'p')
  execFileSync('pdftoppm', [
    '-r',
    String(DPI),
    '-cropbox',
    '-f',
    String(page),
    '-l',
    String(page),
    '-png',
    '-singlefile',
    file,
    out,
  ])
  return PNG.sync.read(readFileSync(`${out}.png`))
}
const pixel = (png: PNG, [x, y]: Pt) => {
  const i = (Math.round((y * DPI) / 72) * png.width + Math.round((x * DPI) / 72)) * 4
  return [...png.data.subarray(i, i + 3)] as [number, number, number]
}
const pdfText = (file: string) => execFileSync('pdftotext', ['-layout', file, '-']).toString()
const pageCount = (file: string) =>
  Number(/Pages:\s+(\d+)/.exec(execFileSync('pdfinfo', [file]).toString())![1])
const sha = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex')

async function exportPdf(page: Page, choose?: () => Promise<void>): Promise<string> {
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('button', { name: 'Export PDF' }).click()
  await choose?.()
  await page.getByRole('button', { name: 'Create file' }).click()
  const wait = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download' }).click()
  const d = await wait
  const path = join(mkdtempSync(join(tmpdir(), 'rl-')), d.suggestedFilename())
  await d.saveAs(path)
  await page.getByRole('button', { name: 'Close' }).click()
  return path
}
const pick = async (page: Page, id: string, color?: string) => {
  await tool(page, id).click()
  if (color) await page.locator('.style-strip').getByRole('button', { name: color, exact: true }).click()
}
const shape = async (page: Page, name: string, color: string) => {
  await tool(page, 'shapes').click()
  await page.getByRole('button', { name, exact: true }).click()
  await page.locator('.style-strip').getByRole('button', { name: color, exact: true }).click()
}

test('the exported PDF opens in another reader with every mark in place', async ({ page }) => {
  await openLibrary(page)
  await importPaper(page)
  const pen = await Pencil.of(page)
  await pick(page, 'pen', 'Red')
  await pen.draw(
    await at(page, 'p0', [
      [100, 110],
      [300, 110],
    ]),
    20,
  )
  await pick(page, 'highlighter', 'Yellow')
  await pen.draw(
    await at(page, 'p0', [
      [75, 157],
      [290, 157],
    ]),
    10,
  )
  await shape(page, 'Rectangle', 'Green')
  await pen.draw(
    await at(page, 'p0', [
      [320, 200],
      [420, 260],
    ]),
  )
  await shape(page, 'Circle', 'Red')
  await pen.draw(
    await at(page, 'p0', [
      [440, 200],
      [540, 260],
    ]),
  )
  await shape(page, 'Arrow', 'Blue')
  await pen.draw(
    await at(page, 'p0', [
      [320, 300],
      [420, 300],
    ]),
  )
  await pick(page, 'text')
  const [t] = (await at(page, 'p0', [[330, 30]])) as [Pt]
  await pen.draw([t, t])
  await page.getByLabel('Typed note').fill('Verify this claim')
  await page.getByRole('button', { name: 'Undo' }).focus()
  await pen.draw(
    (await at(page, 'p0', [
      [430, 52],
      [430, 52],
    ])) as Pt[],
  )
  await page.getByLabel('Typed note').fill('এটা বুঝিনি')
  await page.getByRole('button', { name: 'Undo' }).focus()
  await saved(page)
  expect(await marks(page)).toHaveLength(7)

  const file = await exportPdf(page)
  expect(file).toMatch(/Delayed Invalidation in Small Directory Caches marked\.pdf$/)
  expect(pageCount(file)).toBe(4)
  const text = pdfText(file)
  expect(text).toContain('Delayed Invalidation')
  expect(text).toContain('Verify this claim')
  expect(text).not.toContain('?')

  const png = renderPdf(file, 1)
  const near = (got: number[], want: number[]) =>
    got.forEach((v, i) => expect(Math.abs(v - want[i]!)).toBeLessThan(40))
  near(pixel(png, [200, 110]), [217, 45, 45])
  near(pixel(png, [320, 230]), [29, 154, 80])
  near(pixel(png, [490, 200]), [217, 45, 45])
  near(pixel(png, [350, 300]), [31, 95, 214])
  // Yellow lies behind the words: the gap between lines is yellow and the letters are still black.
  const [r, g, b] = pixel(png, [288, 157])
  expect(r).toBeGreaterThan(230)
  expect(g).toBeGreaterThan(200)
  expect(b).toBeLessThan(180)
  let black = 0
  for (let x = 75; x < 290; x += 0.5) if (Math.max(...pixel(png, [x, 157])) < 90) black++
  expect(black).toBeGreaterThan(20)
  // The Bangla note is placed as a picture, so something dark must be there.
  let bangla = 0
  for (let x = 425; x < 500; x += 0.5)
    for (let y = 44; y < 66; y += 0.5) if (Math.max(...pixel(png, [x, y])) < 100) bangla++
  expect(bangla).toBeGreaterThan(30)

  execFileSync('qpdf', ['--check', file])
  execFileSync('cp', [file, 'test-results/exported.pdf'])

  // The stored original is still the file that was imported.
  const original = await exportPdf(page, () => page.getByRole('radio', { name: 'Original PDF' }).click())
  expect(sha(original)).toBe(sha(SAMPLE))
})

test('rotated and cropped pages export with marks in the right place', async ({ page }) => {
  await openLibrary(page)
  await importPaper(page, 'samples/odd-pages.pdf')
  const pen = await Pencil.of(page)
  const docs = await stored<{ pageSizes: [number, number][] }>(page, 'docs')
  const sizes = docs[0]!.pageSizes
  await shape(page, 'Rectangle', 'Red')
  for (let i = 0; i < sizes.length; i++) {
    await page.getByRole('button', { name: /Go to page/ }).click()
    await page.getByPlaceholder(/^1 to/).fill(String(i + 1))
    await page.keyboard.press('Enter')
    await expect(page.locator(`[data-sheet="p${i}"] [data-drawn="1"]`)).toBeVisible()
    await page.waitForTimeout(200)
    await pen.draw(
      await at(
        page,
        `p${i}`,
        [
          [40, 30],
          [140, 90],
        ],
        sizes[i]![0],
      ),
    )
  }
  await saved(page)
  expect(await marks(page)).toHaveLength(sizes.length)
  const file = await exportPdf(page)
  for (let i = 0; i < sizes.length; i++) {
    const png = renderPdf(file, i + 1)
    // Poppler ignores the user unit, so measure in shares of the page.
    const k = (png.width * 72) / DPI / sizes[i]![0]
    expect((png.height * 72) / DPI / sizes[i]![1]).toBeCloseTo(k, 1)
    for (const [x, y] of [
      [90, 30],
      [40, 60],
      [140, 60],
      [90, 90],
    ] as Pt[]) {
      const [r, g] = pixel(png, [x * k, y * k])
      expect(r - g, `page ${i + 1} at ${x},${y}`).toBeGreaterThan(90)
    }
  }
})

test('notes beside the page and note pages are exported; ranges and marked pages too', async ({ page }) => {
  await openLibrary(page)
  await importPaper(page)
  const pen = await Pencil.of(page)
  await pick(page, 'pen', 'Blue')
  await pen.draw(
    await at(page, 'p0', [
      [-250, 100],
      [-50, 100],
    ]),
    20,
  )
  await pick(page, 'pen', 'Red')
  await pen.draw(
    await at(page, 'p0', [
      [660, 100],
      [860, 100],
    ]),
    20,
  )
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('button', { name: 'Add a note page here' }).click()
  await page.getByRole('button', { name: 'Add page' }).click()
  await page.waitForTimeout(400)
  const id = (await page.locator('.sheet-note').getAttribute('data-sheet'))!
  await pick(page, 'pen', 'Blue')
  await pen.draw(
    await at(page, id, [
      [100, 110],
      [300, 110],
    ]),
    20,
  )
  await saved(page)

  const all = await exportPdf(page)
  expect(pageCount(all)).toBe(5)
  const first = renderPdf(all, 1)
  expect((first.width * 72) / DPI).toBeCloseTo(612 * 2, 0)
  const isBlue = ([r, , b]: number[]) => b! - r! > 100
  // The page now starts 306 points in.
  expect(isBlue(pixel(first, [306 - 150, 100]))).toBe(true)
  const [r, g] = pixel(first, [306 + 760, 100])
  expect(r - g).toBeGreaterThan(100)
  expect(isBlue(pixel(renderPdf(all, 2), [200, 110]))).toBe(true)
  // Pages without notes beside them keep their own size.
  expect((renderPdf(all, 3).width * 72) / DPI).toBeCloseTo(612, 0)
  expect(pdfText(all)).toContain('Pipeline and cost model')

  const marked = await exportPdf(page, () =>
    page.getByRole('radio', { name: 'Only pages with marks' }).click(),
  )
  expect(pageCount(marked)).toBe(2)
  const range = await exportPdf(page, async () => {
    await page.getByRole('radio', { name: 'Choose pages' }).click()
    await page.getByRole('textbox', { name: 'Pages' }).fill('3-4')
  })
  expect(pageCount(range)).toBe(2)
  expect(pdfText(range)).toContain('Table 1')
})

test('notes export holds pictures, questions and formatted answers', async ({ page }) => {
  await openLibrary(page)
  await importPaper(page)
  const pen = await Pencil.of(page)
  await tool(page, 'crop').click()
  await pen.draw(
    await at(page, 'p0', [
      [60, 120],
      [300, 300],
    ]),
  )
  await page.getByRole('button', { name: 'Ask or write a note' }).click()
  await page.getByRole('textbox', { name: /Question/ }).fill('What is <b>coherence</b>?')
  await page.getByRole('radio', { name: 'Answer' }).click()
  await page.getByRole('textbox', { name: 'Answer' }).fill('It keeps $x$ equal.')
  await page.getByRole('button', { name: 'Close' }).click()
  const file = await exportPdf(page, () => page.getByRole('radio', { name: 'Snippets and answers' }).click())
  const html = readFileSync(file, 'utf8')
  expect(html).toContain('What is &lt;b&gt;coherence&lt;/b&gt;?')
  expect(html).toContain('<math')
  expect(html).toContain('data:image/png;base64,')
})

test('a backup moves everything to another device and merges both ways', async ({ page, browser }) => {
  await openLibrary(page)
  await importPaper(page)
  const pen = await Pencil.of(page)
  await pick(page, 'pen', 'Red')
  await pen.draw(
    await at(page, 'p0', [
      [100, 110],
      [300, 110],
    ]),
  )
  await tool(page, 'crop').click()
  await pen.draw(
    await at(page, 'p0', [
      [60, 100],
      [300, 300],
    ]),
  )
  await page.getByRole('button', { name: 'Ask or write a note' }).click()
  await page.getByRole('textbox', { name: /Question/ }).fill('Why a directory?')
  await page.getByRole('button', { name: 'Close' }).click()
  await page.getByRole('button', { name: 'Library' }).click()

  const backup = async (p: Page) => {
    await p.getByRole('button', { name: 'Settings and backup' }).click()
    await p.getByRole('radio', { name: 'Backup' }).click()
    await p.getByRole('button', { name: 'Back up the library' }).click()
    await p.getByRole('button', { name: 'Create backup file' }).click()
    const wait = p.waitForEvent('download')
    await p.getByRole('button', { name: 'Download' }).click()
    const path = join(mkdtempSync(join(tmpdir(), 'rl-')), 'backup.zip')
    await (await wait).saveAs(path)
    await p.getByRole('button', { name: 'Close' }).click()
    return path
  }
  const file = await backup(page)
  const names = execFileSync('unzip', ['-Z1', file]).toString()
  for (const part of ['manifest.json', 'library.json', 'README.txt', 'pdfs/', 'snippets/', 'annotations/'])
    expect(names).toContain(part)

  // The "PC": a browser with nothing in it.
  const pc = await (
    await browser.newContext({ baseURL: 'http://localhost:4173', viewport: { width: 1400, height: 900 } })
  ).newPage()
  await openLibrary(pc)
  await pc.getByTestId('import-input').setInputFiles(file)
  await expect(pc.getByText(/It has 1 paper, 2 marks and 1 snippet/)).toBeVisible()
  await pc.getByRole('button', { name: 'Import', exact: true }).click()
  await expect(pc.getByText('1 paper added.')).toBeVisible()
  await pc.getByRole('button', { name: 'Done' }).click()
  await pc.locator('.paper-open').click()
  await expect(pc.locator('[data-sheet="p0"] [data-drawn="1"]')).toBeVisible()
  await expect(pc.locator('.pin')).toBeVisible()
  // Draw with a mouse on the PC, then send it back.
  await tool(pc, 'pen').click()
  const [a, b] = (await at(pc, 'p0', [
    [330, 200],
    [450, 240],
  ])) as [Pt, Pt]
  await pc.mouse.move(...a)
  await pc.mouse.down()
  await pc.mouse.move(...b, { steps: 5 })
  await pc.mouse.up()
  await saved(pc)
  await pc.getByRole('button', { name: 'Library' }).click()
  const back = await backup(pc)

  await page.getByTestId('import-input').setInputFiles(back)
  await expect(page.getByText('One paper is already here.')).toBeVisible()
  await page.getByRole('button', { name: 'Import', exact: true }).click()
  await expect(page.getByText('1 paper brought up to date.')).toBeVisible()
  expect(await marks(page)).toHaveLength(3)
  expect(await stored(page, 'docs')).toHaveLength(1)
  expect(await stored(page, 'snippets')).toHaveLength(1)
})

test('a backup without PDFs asks for the file when the paper is opened', async ({ page, browser }) => {
  await openLibrary(page)
  await importPaper(page)
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('button', { name: 'Send this paper to another device' }).click()
  await page.getByRole('switch', { name: /Include the PDF/ }).click()
  await page.getByRole('button', { name: 'Create backup file' }).click()
  const wait = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download' }).click()
  const path = join(mkdtempSync(join(tmpdir(), 'rl-')), 'small.zip')
  await (await wait).saveAs(path)
  const pc = await (await browser.newContext({ baseURL: 'http://localhost:4173' })).newPage()
  await openLibrary(pc)
  await pc.getByTestId('import-input').setInputFiles(path)
  await pc.getByRole('button', { name: 'Import', exact: true }).click()
  await expect(pc.getByText(/1 paper came without its PDF/)).toBeVisible()
  await pc.getByRole('button', { name: 'Done' }).click()
  await pc.locator('.paper-open').click()
  await expect(pc.getByText(/its PDF is not on this device/)).toBeVisible()
  await pc.locator('input[type=file]').setInputFiles(SAMPLE)
  await expect(pc.locator('[data-sheet="p0"] [data-drawn="1"]')).toBeVisible()
})

test('a damaged backup is refused and nothing changes', async ({ page }) => {
  await openLibrary(page)
  await importPaper(page)
  await page.getByRole('button', { name: 'Library' }).click()
  await page
    .getByTestId('import-input')
    .setInputFiles({ name: 'x.zip', mimeType: 'application/zip', buffer: Buffer.from('nope') })
  await expect(page.getByText('This file is not a ResearchLab backup, or it is incomplete.')).toBeVisible()
  expect(await stored(page, 'docs')).toHaveLength(1)
})
