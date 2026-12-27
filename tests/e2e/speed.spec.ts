import { expect, test } from '@playwright/test'
import { at, importPaper, openLibrary, Pencil, saved, sheet, stored, tool, type Pt } from './helpers'

test('writing stays quick on a page that is already full of ink', async ({ page }) => {
  await openLibrary(page)
  await importPaper(page)
  // 1,500 handwritten strokes on one page is far more than anyone writes.
  const [doc] = await stored<{ id: string }>(page, 'docs')
  await page.evaluate(async (ownerId) => {
    const open = indexedDB.open('researchlab')
    await new Promise((r) => (open.onsuccess = r))
    const tx = open.result.transaction('annots', 'readwrite')
    for (let i = 0; i < 1500; i++) {
      const pts: number[] = []
      const x = 60 + (i % 50) * 9.5
      const y = 60 + Math.floor(i / 50) * 22
      for (let k = 0; k < 30; k++) pts.push(x + k * 0.3, y + Math.sin(k) * 5, 0.3 + (k % 5) * 0.1)
      tx.objectStore('annots').put({
        id: `m${i}`,
        ownerId,
        sheetId: 'p0',
        type: 'pen',
        color: '#1f5fd6',
        pts,
        width: 1.2,
        opacity: 1,
        createdAt: i,
        updatedAt: i,
      })
    }
    await new Promise((r) => (tx.oncomplete = r))
    open.result.close()
  }, doc!.id)
  await page.reload()
  await expect(sheet(page, 'p0').locator('[data-drawn="1"]')).toBeVisible()
  await tool(page, 'pen').click()
  await page.evaluate(() => {
    const w = window as unknown as { slow: number[] }
    w.slow = []
    const root = document.querySelector('.reader .scroller')!
    // Time spent in the app for each pencil event, measured around its own handlers.
    for (const t of ['pointerdown', 'pointermove', 'pointerup']) {
      let start = 0
      window.addEventListener(t, () => (start = performance.now()), true)
      root.parentElement!.addEventListener(t, () => w.slow.push(performance.now() - start))
    }
  })
  const pen = await Pencil.of(page)
  for (let n = 0; n < 8; n++) {
    const wave: Pt[] = Array.from({ length: 24 }, (_, i) => [100 + i * 15, 300 + n * 10 + Math.sin(i) * 8])
    await pen.draw(await at(page, 'p0', wave), 4)
  }
  await saved(page)
  const slow = (await page.evaluate(() => (window as unknown as { slow: number[] }).slow)).sort(
    (a, b) => a - b,
  )
  const p99 = slow[Math.floor(slow.length * 0.99)]!
  console.log(
    `pencil events: ${slow.length}, median ${slow[slow.length >> 1]!.toFixed(2)} ms, 99% under ${p99.toFixed(2)} ms, worst ${slow.at(-1)!.toFixed(2)} ms`,
  )
  expect(p99).toBeLessThan(8)
})
