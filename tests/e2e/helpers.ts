import { expect, type CDPSession, type Locator, type Page } from '@playwright/test'

export const SAMPLE = 'samples/sample-paper.pdf'

export type Pt = [x: number, y: number]

/** A real pencil as the browser sees it: pointer events of type "pen" with pressure. */
export class Pencil {
  private constructor(
    private page: Page,
    private cdp: CDPSession,
  ) {}
  static async of(page: Page) {
    return new Pencil(page, await page.context().newCDPSession(page))
  }
  private send(type: 'mousePressed' | 'mouseMoved' | 'mouseReleased', [x, y]: Pt, force = 0.5) {
    return this.cdp.send('Input.dispatchMouseEvent', {
      type,
      x,
      y,
      button: 'left',
      buttons: type === 'mouseReleased' ? 0 : 1,
      clickCount: type === 'mouseMoved' ? 0 : 1,
      pointerType: 'pen',
      force,
    })
  }
  async down(p: Pt) {
    await this.send('mousePressed', p)
  }
  async move(p: Pt, force?: number) {
    await this.send('mouseMoved', p, force)
  }
  async up(p: Pt) {
    await this.send('mouseReleased', p)
  }
  async draw(points: Pt[], steps = 6) {
    await this.down(points[0]!)
    for (let i = 1; i < points.length; i++) {
      const [ax, ay] = points[i - 1]!
      const [bx, by] = points[i]!
      for (let k = 1; k <= steps; k++)
        await this.move(
          [ax + ((bx - ax) * k) / steps, ay + ((by - ay) * k) / steps],
          0.3 + 0.4 * Math.random(),
        )
    }
    await this.up(points[points.length - 1]!)
  }
  /** Finger input. Points are per frame, then per finger. */
  async fingers(frames: Pt[][]) {
    const pts = (f: Pt[]) => f.map(([x, y], id) => ({ x, y, id }))
    await this.cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pts(frames[0]!) })
    for (const f of frames.slice(1)) {
      await this.cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pts(f) })
      await this.page.waitForTimeout(16)
    }
    await this.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  }
}

export async function openLibrary(page: Page) {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'ResearchLab' })).toBeVisible()
}

export async function importPaper(page: Page, file = SAMPLE) {
  await page.getByTestId('import-input').setInputFiles(file)
  await expect(page.locator('.reader')).toBeVisible()
  await expect(page.locator('[data-sheet="p0"] [data-drawn="1"]')).toBeVisible()
}

export const tool = (page: Page, id: string) => page.locator(`[data-tool-button="${id}"]`).last()
export const sheet = (page: Page, id: string): Locator => page.locator(`[data-sheet="${id}"]`)

/** Screen position of a point given in PDF points from the top left of a page. Beside it, x is negative or large. */
export async function at(page: Page, sheetId: string, points: Pt[], sheetWidth = 612): Promise<Pt[]> {
  const box = (await sheet(page, sheetId).locator('.sheet-page').boundingBox())!
  const k = box.width / sheetWidth
  return points.map(([x, y]) => [box.x + x * k, box.y + y * k])
}

interface StoredMark {
  id: string
  type: string
  sheetId: string
  color: string
  deleted?: number
  pts?: number[]
  x?: number
  y?: number
  w?: number
  h?: number
  rects?: number[][]
  text?: string
}

/** What is really in the browser's database. */
export function stored<T>(page: Page, table: string): Promise<T[]> {
  return page.evaluate(
    (name) =>
      new Promise<unknown[]>((resolve, reject) => {
        const open = indexedDB.open('researchlab')
        open.onerror = () => reject(open.error as Error)
        open.onsuccess = () => {
          const req = open.result.transaction(name).objectStore(name).getAll()
          req.onsuccess = () => {
            open.result.close()
            resolve(req.result)
          }
          req.onerror = () => reject(req.error as Error)
        }
      }),
    table,
  ) as Promise<T[]>
}
export const marks = async (page: Page) =>
  (await stored<StoredMark>(page, 'annots')).filter((m) => !m.deleted)

export async function saved(page: Page) {
  await expect(page.locator('.badge-saved').first()).toBeAttached()
  await page.waitForTimeout(60)
}

/** Average color of a small area of the screen. */
export async function colorAt(page: Page, [x, y]: Pt, size = 4): Promise<[number, number, number]> {
  const { PNG } = await import('pngjs')
  const shot = PNG.sync.read(
    await page.screenshot({ clip: { x: x - size / 2, y: y - size / 2, width: size, height: size } }),
  )
  const sum = [0, 0, 0]
  for (let i = 0; i < shot.data.length; i += 4) for (let c = 0; c < 3; c++) sum[c]! += shot.data[i + c]!
  const n = shot.data.length / 4
  return sum.map((v) => Math.round(v / n)) as [number, number, number]
}
