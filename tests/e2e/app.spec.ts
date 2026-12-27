import { expect, test } from '@playwright/test'
import { at, importPaper, marks, openLibrary, Pencil, saved, tool } from './helpers'

test('works offline after the first visit, and nothing is sent anywhere', async ({ page, context }) => {
  const outside: string[] = []
  page.on('request', (r) => {
    if (!/^(http:\/\/localhost:4173|blob:|data:)/.test(r.url()) || r.method() !== 'GET')
      outside.push(`${r.method()} ${r.url()}`)
  })
  await openLibrary(page)
  await page.evaluate(() => navigator.serviceWorker.ready)
  await expect
    .poll(() =>
      page.evaluate(async () => (await (await caches.open((await caches.keys())[0]!)).keys()).length),
    )
    .toBeGreaterThan(150)
  await importPaper(page)
  await context.setOffline(true)
  await page.reload()
  await expect(page.locator('[data-sheet="p0"] [data-drawn="1"]')).toBeVisible()
  await expect(page.getByText('Offline')).toBeVisible()
  const pen = await Pencil.of(page)
  await tool(page, 'pen').click()
  await pen.draw(
    await at(page, 'p0', [
      [100, 110],
      [300, 110],
    ]),
  )
  await saved(page)
  expect(await marks(page)).toHaveLength(1)
  await tool(page, 'crop').click()
  await pen.draw(
    await at(page, 'p0', [
      [60, 90],
      [300, 300],
    ]),
  )
  await page.getByRole('button', { name: 'Ask or write a note' }).click()
  await page.getByRole('button', { name: 'Ask Claude' }).click()
  await expect(page.getByRole('dialog', { name: 'Ask Claude' }).getByRole('img')).toBeVisible()
  expect(outside).toEqual([])

  // User files must never be in the offline cache of the app itself.
  const cached = await page.evaluate(async () => {
    const urls: string[] = []
    for (const k of await caches.keys()) for (const r of await (await caches.open(k)).keys()) urls.push(r.url)
    return urls
  })
  expect(cached.filter((u) => /\.pdf(\?|$)|blob:/.test(u))).toEqual([])
})

test('can be installed: manifest, icons and offline support are in place', async ({ page, request }) => {
  await page.goto('/')
  const href = await page.locator('link[rel=manifest]').getAttribute('href')
  const manifest = (await (await request.get(`/${href!.replace('./', '')}`)).json()) as {
    display: string
    icons: { src: string }[]
  }
  expect(manifest.display).toBe('standalone')
  for (const i of manifest.icons) expect((await request.get(`/${i.src}`)).ok()).toBe(true)
  expect((await request.get('/icons/apple-touch-icon.png')).ok()).toBe(true)
})

test('tells iPad users in Safari to install before importing', async ({ browser }) => {
  const ctx = await browser.newContext({
    baseURL: 'http://localhost:4173',
    hasTouch: true,
    userAgent:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15',
  })
  const page = await ctx.newPage()
  await page.addInitScript(() => Object.defineProperty(navigator, 'maxTouchPoints', { value: 5 }))
  await openLibrary(page)
  await expect(page.getByText('Add ResearchLab to your Home Screen before you import papers.')).toBeVisible()
  await page.getByRole('button', { name: 'Hide this message' }).click()
  await page.reload()
  await expect(page.getByRole('heading', { name: 'ResearchLab' })).toBeVisible()
  await expect(page.getByText('Add ResearchLab to your Home Screen')).toHaveCount(0)
})

test('every control has a name, and touch targets are large', async ({ page }) => {
  await openLibrary(page)
  await importPaper(page)
  for (const width of [1180, 585]) {
    await page.setViewportSize({ width, height: 820 })
    await tool(page, 'pen').click()
    const bad = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('button, input, select, textarea, a')]
        .filter((e) => e.offsetParent !== null && !e.closest('[data-sheet]'))
        .map((e) => {
          const r = e.getBoundingClientRect()
          const name = e.getAttribute('aria-label') ?? e.textContent?.trim() ?? ''
          return { name, w: Math.round(r.width), h: Math.round(r.height) }
        })
        .filter((x) => !x.name || x.w < 40 || x.h < 40),
    )
    expect(bad).toEqual([])
  }
})

test('dark theme', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await openLibrary(page)
  await importPaper(page)
  await tool(page, 'pen').click()
  await page.waitForTimeout(200)
  await page.screenshot({ path: 'test-results/dark-reader.png' })
  await page.getByRole('button', { name: 'Library' }).click()
  await expect(page.locator('.cover img')).toBeVisible()
  await page.screenshot({ path: 'test-results/dark-library.png' })
})

test('keyboard shortcuts on a PC', async ({ page }) => {
  await openLibrary(page)
  await importPaper(page)
  await page.keyboard.press('p')
  await expect(tool(page, 'pen')).toHaveAttribute('aria-pressed', 'true')
  const pen = await Pencil.of(page)
  await pen.draw(
    await at(page, 'p0', [
      [100, 110],
      [300, 110],
    ]),
  )
  await page.keyboard.press('Control+z')
  await saved(page)
  expect(await marks(page)).toHaveLength(0)
  await page.keyboard.press('Control+Shift+z')
  await saved(page)
  expect(await marks(page)).toHaveLength(1)
  await page.keyboard.press('Control+f')
  await expect(page.getByRole('searchbox', { name: 'Find in this paper' })).toBeFocused()
})
