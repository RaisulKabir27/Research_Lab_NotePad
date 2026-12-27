import { test } from '@playwright/test'
import { at, importPaper, openLibrary, Pencil, saved, tool, type Pt } from './helpers'

// Makes the pictures for the user guide: SCREENS=1 npx playwright test screens
test.skip(!process.env.SCREENS, 'only when making the guide')
test.use({ deviceScaleFactor: 1.5 })

const WHY: Pt[][] = [
  [
    [0, 0],
    [4, 20],
    [8, 6],
    [12, 20],
    [16, 0],
  ],
  [
    [23, 0],
    [23, 20],
    [24, 12],
    [28, 8],
    [31, 12],
    [31, 20],
  ],
  [
    [37, 8],
    [42, 18],
  ],
  [
    [48, 8],
    [39, 28],
  ],
  [
    [56, 4],
    [60, 0],
    [65, 3],
    [64, 8],
    [60, 12],
    [60, 15],
  ],
  [
    [60, 19.5],
    [60.6, 20.4],
  ],
]
const write = async (
  pen: Pencil,
  page: Parameters<typeof at>[0],
  id: string,
  width: number,
  x: number,
  y: number,
  k = 1,
) => {
  for (const s of WHY)
    await pen.draw(
      await at(
        page,
        id,
        s.map(([a, b]) => [x + a * k, y + b * k] as Pt),
        width,
      ),
      3,
    )
}

test('guide', async ({ page }) => {
  test.setTimeout(120_000)
  const shot = (name: string) => page.screenshot({ path: `docs/images/${name}.png` })
  await openLibrary(page)
  await importPaper(page, 'samples/scanned-page.pdf')
  await page.getByRole('button', { name: 'Library' }).click()
  await importPaper(page, 'samples/long-300-pages.pdf')
  await page.getByRole('button', { name: 'Library' }).click()
  await importPaper(page)
  const pen = await Pencil.of(page)
  await tool(page, 'highlighter').click()
  await pen.draw(
    await at(page, 'p0', [
      [75, 170],
      [285, 170],
    ]),
    8,
  )
  await tool(page, 'shapes').click()
  await page.getByRole('button', { name: 'Circle', exact: true }).click()
  await pen.draw(
    await at(page, 'p0', [
      [355, 176],
      [470, 196],
    ]),
  )
  await tool(page, 'pen').click()
  await write(pen, page, 'p0', 612, 24, 160, 0.7)
  await page.locator('.style-strip .width-btn').click()
  await page.waitForTimeout(200)
  await shot('annotate')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.waitForTimeout(150)
  await shot('menu')
  await page.getByRole('switch', { name: /Writing margin/ }).click()
  await page.keyboard.press('Escape')
  await page.waitForTimeout(400)
  await write(pen, page, 'p0', 918, 640, 150, 1.6)
  await page.getByRole('button', { name: 'Pages, bookmarks and notes' }).click()
  await page.waitForTimeout(700)
  await shot('margin')
  await page.getByRole('button', { name: 'Hide side panel' }).click()

  await page.setViewportSize({ width: 585, height: 820 })
  await page.getByRole('button', { name: /Go to page/ }).click()
  await page.getByPlaceholder(/^1 to/).fill('2')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(400)
  await page.getByRole('button', { name: /^Zoom/ }).click()
  await page.getByRole('button', { name: 'Fit page width' }).click()
  await page.waitForTimeout(400)
  await tool(page, 'crop').click()
  await pen.draw(
    await at(
      page,
      'p1',
      [
        [60, 140],
        [560, 310],
      ],
      918,
    ),
  )
  await page.waitForTimeout(150)
  await shot('crop')
  await page.getByRole('button', { name: 'Ask or write a note' }).click()
  await page.waitForTimeout(500)
  await write(pen, page, 'snippet', 640, 60, 280, 3)
  await saved(page)
  await shot('question')
  await page.getByRole('button', { name: 'Ask Claude' }).click()
  await page.waitForTimeout(500)
  await shot('ask')
  await page.getByRole('button', { name: 'Close' }).last().click()
  await page.evaluate(() =>
    navigator.clipboard.writeText(
      '**The short answer:** the directory tells other caches to drop their copy.\n\n1. A store leaves *Memory* and waits in the write buffer.\n2. The directory finds every core that holds the line.\n3. It sends one invalidation to each.\n\nThe cost is $T(s,d) = \\alpha + \\beta s e^{-d/\\tau}$, so waiting longer helps.',
    ),
  )
  await page.getByRole('button', { name: 'Paste answer' }).click()
  await page.waitForTimeout(500)
  await shot('answer')
  await page.getByRole('button', { name: 'Close' }).click()
  await page.setViewportSize({ width: 1180, height: 820 })
  await page.waitForTimeout(400)
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('button', { name: 'Export PDF' }).click()
  await page.getByRole('button', { name: 'Create file' }).click()
  await page.getByRole('button', { name: 'Download' }).waitFor()
  await shot('export')
  await page.getByRole('button', { name: 'Close' }).click()
  await page.getByRole('button', { name: 'Library' }).click()
  await page.waitForTimeout(500)
  await shot('library')
  await page.getByRole('button', { name: 'Settings and backup' }).click()
  await page.getByRole('radio', { name: 'Backup' }).click()
  await page.waitForTimeout(200)
  await shot('backup')
})
