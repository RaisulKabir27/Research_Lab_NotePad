import { expect, test } from '@playwright/test'
import { importPaper, openLibrary, SAMPLE, saved, stored } from './helpers'

test('import, rename, find, delete, bring back', async ({ page }) => {
  await openLibrary(page)
  await expect(page.getByRole('heading', { name: 'Bring in your first paper' })).toBeVisible()
  await importPaper(page)
  await expect(
    page.getByRole('button', { name: 'Delayed Invalidation in Small Directory Caches' }),
  ).toBeVisible()
  await page.getByRole('button', { name: 'Library' }).click()
  const row = page.locator('.paper')
  await expect(row).toContainText('4 pages, opened today')
  await expect(row.locator('.cover img')).toBeVisible()

  await row.getByRole('button', { name: /^Actions for/ }).click()
  await page.getByRole('button', { name: 'Rename, folder and tags' }).click()
  await page.getByLabel('Title').fill('Caches, reading group')
  await page.getByLabel('Tags').fill('coherence')
  await page.keyboard.press('Enter')
  await page.getByRole('radio', { name: 'Reviewed' }).click()
  await page.getByRole('button', { name: 'Done' }).click()
  await expect(row).toContainText('Caches, reading group')
  await expect(row).toContainText('coherence')

  await page.getByRole('button', { name: /^To read/ }).click()
  await expect(page.getByText('Nothing here yet.')).toBeVisible()
  await page.getByRole('button', { name: /^coherence/ }).click()
  await expect(row).toHaveCount(1)
  await page.getByRole('button', { name: /^All papers/ }).click()

  await page.getByLabel('Search papers').fill('no such thing')
  await expect(page.getByText('No paper matches your search.')).toBeVisible()
  await page.getByLabel('Search papers').fill('reading GROUP')
  await expect(row).toHaveCount(1)
  await page.getByLabel('Search papers').fill('')

  await row.getByRole('button', { name: /^Actions for/ }).click()
  await page.getByRole('button', { name: 'Delete' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()
  await expect(row).toHaveCount(1)
  await row.getByRole('button', { name: /^Actions for/ }).click()
  await page.getByRole('button', { name: 'Delete' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await expect(row).toHaveCount(0)
  await page.getByRole('button', { name: /^Recently deleted/ }).click()
  await page.getByRole('button', { name: 'Bring back' }).click()
  await page.getByRole('button', { name: /^All papers/ }).click()
  await expect(row).toContainText('Caches, reading group')
})

test('explains files it cannot open, and keeps the good ones', async ({ page }) => {
  await openLibrary(page)
  await page
    .getByTestId('import-input')
    .setInputFiles(['samples/not-a-pdf.pdf', 'samples/locked.pdf', SAMPLE, 'samples/scanned-page.pdf'])
  await expect(page.getByRole('heading', { name: '2 files were not imported' })).toBeVisible()
  await expect(page.getByText('This file is not a PDF.')).toBeVisible()
  await expect(page.getByText(/locked with a password/)).toBeVisible()
  await page.getByRole('button', { name: 'Close' }).click()
  await expect(page.locator('.paper')).toHaveCount(2)
})

test('an import finishes while the app is in the background, and the cover follows later', async ({
  page,
}) => {
  // Browsers stop animation frames for hidden pages, and PDF pages are drawn in animation frames.
  await page.addInitScript(() => {
    const real = window.requestAnimationFrame.bind(window)
    const w = window as unknown as { hiddenApp: boolean }
    w.hiddenApp = true
    window.requestAnimationFrame = (fn) => {
      const wait = () => (w.hiddenApp ? void setTimeout(wait, 30) : void real(fn))
      wait()
      return 1
    }
  })
  await openLibrary(page)
  await page.getByTestId('import-input').setInputFiles([SAMPLE, 'samples/scanned-page.pdf'])
  await expect(page.locator('.paper')).toHaveCount(2)
  expect(await stored(page, 'files')).toHaveLength(2)
  await expect(page.getByRole('button', { name: 'Import PDF' }).first()).toBeEnabled()
  expect(await stored(page, 'covers')).toHaveLength(0)
  await page.evaluate(() => ((window as unknown as { hiddenApp: boolean }).hiddenApp = false))
  await expect(page.locator('.cover img')).toHaveCount(2)
})

test('importing the same paper again opens the one already here', async ({ page }) => {
  await openLibrary(page)
  await importPaper(page)
  await page.getByRole('button', { name: 'Library' }).click()
  await importPaper(page)
  await expect(page.getByText('This paper is already in your library.')).toBeVisible()
  await page.getByRole('button', { name: 'Library' }).click()
  await expect(page.locator('.paper')).toHaveCount(1)
})

test('folders hold papers, and deleting a folder keeps them', async ({ page }) => {
  await openLibrary(page)
  await page.getByRole('button', { name: 'New folder' }).click()
  await page.getByLabel('Name').fill('CSE 341')
  await page.getByRole('button', { name: 'Create folder' }).click()
  await importPaper(page)
  await page.getByRole('button', { name: 'Library' }).click()
  await page.getByRole('button', { name: /^CSE 341/ }).click()
  await expect(page.locator('.paper')).toHaveCount(1)
  await page.getByRole('button', { name: 'Change folder CSE 341' }).click()
  await page.getByRole('button', { name: 'Delete folder' }).click()
  await page.getByRole('dialog').last().getByRole('button', { name: 'Delete folder' }).click()
  await expect(page.locator('.paper')).toHaveCount(1)
  await expect(page.getByRole('button', { name: /^CSE 341/ })).toHaveCount(0)
})

test('search looks inside papers and opens the right page', async ({ page }) => {
  await openLibrary(page)
  await importPaper(page)
  await expect.poll(async () => (await stored(page, 'pageText')).length).toBe(4)
  await page.getByRole('button', { name: 'Library' }).click()
  await page.getByLabel('Search papers').fill('send_invalidate')
  await page.getByRole('button', { name: /^Page 3/ }).click()
  await expect(page.getByRole('button', { name: /^Page 3 of 4/ })).toBeVisible()
})

test('dropping a PDF on the library imports it', async ({ page }) => {
  await openLibrary(page)
  const { readFileSync } = await import('node:fs')
  const b64 = readFileSync(SAMPLE).toString('base64')
  const dt = await page.evaluateHandle((data) => {
    const t = new DataTransfer()
    t.items.add(
      new File([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], 'dropped.pdf', {
        type: 'application/pdf',
      }),
    )
    return t
  }, b64)
  await page.locator('.library').dispatchEvent('drop', { dataTransfer: dt })
  await expect(page.locator('.reader')).toBeVisible()
})

test('delete everything needs two confirmations and really empties the app', async ({ page }) => {
  await openLibrary(page)
  await importPaper(page)
  await page.getByRole('button', { name: 'Library' }).click()
  await page.getByRole('button', { name: 'Settings and backup' }).click()
  await page.getByRole('radio', { name: 'Backup' }).click()
  await page.getByRole('button', { name: 'Delete everything' }).click()
  await page.getByRole('dialog').last().getByRole('button', { name: 'Delete everything' }).click()
  await expect(page.getByText('You have never made a backup.')).toBeVisible()
  await page.getByRole('button', { name: 'Yes, delete everything' }).click()
  await expect(page.getByRole('heading', { name: 'Bring in your first paper' })).toBeVisible()
  await saved(page)
  for (const t of ['docs', 'files', 'annots', 'pageText', 'covers'])
    expect(await stored(page, t)).toHaveLength(0)
})
