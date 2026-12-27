// Runs the main workflow in WebKitGTK, which shares its engine with Safari.
// Needs: apt install webkit2gtk-driver xvfb; the app on http://localhost:4173 (npm run build && npm run preview)
// Run: xvfb-run -a node scripts/check-webkit.mjs
import { spawn } from 'node:child_process'
import { globSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { PNG } from 'pngjs'

const driver = spawn('WebKitWebDriver', ['--port=4455'], { stdio: 'ignore' })
await new Promise((r) => setTimeout(r, 800))
const call = async (method, path, body) => {
  const res = await fetch(`http://127.0.0.1:4455${path}`, { method, body: body && JSON.stringify(body) })
  const { value } = await res.json()
  if (!res.ok) throw new Error(`${value.error}: ${value.message}`)
  return value
}
let failed = 0
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'pass' : 'FAIL'}  ${name} ${ok ? '' : extra}`)
  if (!ok) failed++
}
mkdirSync('test-results', { recursive: true })

try {
  const [browser] = globSync('/usr/lib/*/webkit2gtk-4*/MiniBrowser')
  const { sessionId, capabilities } = await call('POST', '/session', {
    capabilities: {
      alwaysMatch: { 'webkitgtk:browserOptions': { binary: browser, args: ['--automation'] } },
    },
  })
  console.log(`${capabilities.browserName} ${capabilities.browserVersion}`)
  const s = `/session/${sessionId}`
  await call('POST', `${s}/window/rect`, { width: 1180, height: 900 })
  await call('POST', `${s}/timeouts`, { script: 30_000 })
  const run = (fn, ...args) =>
    call('POST', `${s}/execute/async`, {
      script: `const done = arguments[arguments.length - 1]; (${fn}).apply(null, [...arguments].slice(0, -1)).then((v) => done({ v }), (e) => done({ e: String(e && e.stack || e) }))`,
      args,
    }).then((r) => {
      if (r.e) throw new Error(r.e)
      return r.v
    })
  const shot = async (name) =>
    writeFileSync(`test-results/${name}.png`, Buffer.from(await call('GET', `${s}/screenshot`), 'base64'))
  const wait = (sel, ms = 10_000) =>
    run(
      async (q, limit) => {
        const t = Date.now()
        while (!document.querySelector(q)) {
          if (Date.now() - t > limit) throw new Error(`not found: ${q}`)
          await new Promise((r) => setTimeout(r, 50))
        }
      },
      sel,
      ms,
    )
  const press = (text) =>
    run(async (label) => {
      const el = [...document.querySelectorAll('button, [role=radio]')]
        .reverse()
        .find((b) => (b.getAttribute('aria-label') ?? b.textContent.trim()) === label && !b.disabled)
      if (!el) throw new Error(`no button: ${label}`)
      el.click()
      await new Promise((r) => setTimeout(r, 250))
    }, text)
  /** Pencil events made in the page. WebDriver cannot make real ones, so this checks everything after the hardware. */
  const pen = (sheet, width, points) =>
    run(
      async (id, w, pts) => {
        const root = [...document.querySelectorAll('.scroller')].pop()
        const box = document.querySelector(`[data-sheet="${id}"] .sheet-page`).getBoundingClientRect()
        const k = box.width / w
        const send = (type, [x, y], pressure) => {
          const at = { clientX: box.x + x * k, clientY: box.y + y * k }
          const target = document.elementFromPoint(at.clientX, at.clientY) ?? root
          target.dispatchEvent(
            new PointerEvent(type, {
              ...at,
              pointerType: 'pen',
              pointerId: 7,
              pressure,
              button: 0,
              buttons: 1,
              bubbles: true,
              cancelable: true,
            }),
          )
        }
        send('pointerdown', pts[0], 0.4)
        for (let i = 1; i < pts.length; i++)
          for (let n = 1; n <= 8; n++) {
            const [ax, ay] = pts[i - 1]
            const [bx, by] = pts[i]
            send('pointermove', [ax + ((bx - ax) * n) / 8, ay + ((by - ay) * n) / 8], 0.3 + n * 0.05)
          }
        send('pointerup', pts.at(-1), 0)
        await new Promise((r) => setTimeout(r, 250))
      },
      sheet,
      width,
      points,
    )
  const table = (name) =>
    run(
      (t) =>
        new Promise((ok, no) => {
          const open = indexedDB.open('researchlab')
          open.onerror = () => no(open.error)
          open.onsuccess = () => {
            const q = open.result.transaction(t).objectStore(t).getAll()
            q.onsuccess = () => {
              open.result.close()
              ok(
                q.result
                  .filter((r) => !r.deleted)
                  .map((r) => ({ ...r, data: undefined, image: r.image ? r.image.byteLength : null })),
              )
            }
          }
        }),
      name,
    )
  const drop = (path, name, type) =>
    run(
      async (b64, n, t) => {
        const f = new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], n, { type: t })
        const input = document.querySelector('[data-testid=import-input]')
        const dt = new DataTransfer()
        dt.items.add(f)
        input.files = dt.files
        input.dispatchEvent(new Event('change', { bubbles: true }))
      },
      readFileSync(path).toString('base64'),
      name,
      type,
    )

  await call('POST', `${s}/url`, { url: 'http://localhost:4173/' })
  await wait('.library')
  await run(async () => {
    window.__errors = []
    window.addEventListener('error', (e) => window.__errors.push(e.message))
    window.addEventListener('unhandledrejection', (e) => window.__errors.push(String(e.reason)))
    window.__saved = []
    const make = URL.createObjectURL
    URL.createObjectURL = (b) => {
      if (b instanceof File) window.__saved.push(b)
      return make.call(URL, b)
    }
  })
  await drop('samples/sample-paper.pdf', 'sample.pdf', 'application/pdf')
  await wait('[data-sheet="p0"] [data-drawn="1"]', 20_000)
  check('imports and draws a PDF', true)
  await wait('.textLayer span')
  check('page words can be selected', true)

  // Messages must be small and stay clear of the tools. WebKit once stretched them over the whole page.
  await run(async () => {
    const l = document.querySelector('.textLayer span')
    getSelection().selectAllChildren(l)
    await new Promise((r) => setTimeout(r, 700))
  })
  await press('Copy text')
  const msg = await run(async () => {
    const t = document.querySelector('.toast').getBoundingClientRect()
    return { h: t.height, top: t.top, bottom: t.bottom, window: innerHeight }
  })
  await shot('webkit-message')
  check('messages are small', msg.h > 20 && msg.h < 90, JSON.stringify(msg))

  await press('Pen')
  await pen('p0', 612, [
    [100, 110],
    [300, 110],
  ])
  await press('Highlighter')
  await pen('p0', 612, [
    [75, 157],
    [290, 157],
  ])
  const marks = await table('annots')
  check(
    'pencil strokes are saved in page coordinates',
    marks.length === 2 && Math.abs(marks[0].pts[1] - (marks[0].type === 'pen' ? 110 : 157)) < 2,
    JSON.stringify(marks).slice(0, 200),
  )
  await shot('webkit-reader')
  /** Pixels along a line of a sheet, as drawn on screen. */
  const line = async (file, sheet, width, x1, x2, y) => {
    const png = PNG.sync.read(readFileSync(`test-results/${file}.png`))
    const box = await run(async (id) => {
      const b = document.querySelector(`[data-sheet="${id}"] .sheet-page`).getBoundingClientRect()
      return [b.x, b.y, b.width, window.innerWidth]
    }, sheet)
    const px = png.width / box[3]
    const k = box[2] / width
    return Array.from({ length: 400 }, (_, i) => {
      const at =
        (Math.round((box[1] + y * k) * px) * png.width +
          Math.round((box[0] + (x1 + ((x2 - x1) * i) / 400) * k) * px)) *
        4
      return [...png.data.subarray(at, at + 3)]
    })
  }
  const under = await line('webkit-reader', 'p0', 612, 76, 288, 157)
  check('words stay black under the highlighter', under.filter((c) => Math.max(...c) < 110).length > 25)
  // Just under the letters, where nothing but the highlighter is drawn.
  const below = await line('webkit-reader', 'p0', 612, 90, 280, 161.5)
  check('the highlighter is yellow', below.filter(([r, , b]) => r > 230 && b < 190).length > 250)
  await press('Undo')
  check('undo', (await table('annots')).length === 1)
  await press('Redo')

  await press('Crop and ask')
  await pen('p0', 612, [
    [60, 100],
    [300, 300],
  ])
  await press('Ask or write a note')
  await wait('[data-sheet="snippet"] img')
  await new Promise((r) => setTimeout(r, 500))
  const [sn] = await table('snippets')
  check('crop is saved with its picture', sn?.image > 20_000, JSON.stringify(sn)?.slice(0, 200))
  await pen('snippet', sn.w, [
    [60, sn.h - 40],
    [120, sn.h - 80],
    [180, sn.h - 40],
  ])
  await press('Ask Claude')
  await wait('.ask-picture img')
  const pic = await run(async () => {
    const i = document.querySelector('.ask-picture img')
    await i.decode()
    return [i.naturalWidth, i.naturalHeight]
  })
  check('picture for the AI app is made', pic[0] > 1000, String(pic))
  await shot('webkit-ask')
  await press('Close')
  await press('Close')
  await new Promise((r) => setTimeout(r, 500))

  const lastFile = async (name) => {
    const b64 = await run(async () => {
      const f = window.__saved.at(-1)
      const b = new Uint8Array(await f.arrayBuffer())
      let out = ''
      for (let i = 0; i < b.length; i += 0x8000) out += String.fromCharCode(...b.subarray(i, i + 0x8000))
      return btoa(out)
    })
    writeFileSync(`test-results/${name}`, Buffer.from(b64, 'base64'))
  }
  await press('More')
  await press('Export PDF')
  await press('Create file')
  await wait('.file-ready')
  await press('Download')
  await lastFile('webkit-export.pdf')
  check('exports a PDF', readFileSync('test-results/webkit-export.pdf').subarray(0, 5).toString() === '%PDF-')
  await press('Close')
  await press('More')
  await press('Send this paper to another device')
  await press('Create backup file')
  await wait('.file-ready')
  await press('Download')
  await lastFile('webkit-backup.zip')
  check('makes a backup', readFileSync('test-results/webkit-backup.zip').length > 20_000)
  await press('Close')

  await call('POST', `${s}/refresh`, {})
  await wait('[data-sheet="p0"] [data-drawn="1"]', 20_000)
  check(
    'everything is still there after a restart',
    (await table('annots')).length >= 3 && (await table('snippets')).length === 1,
  )
  await press('Library')
  await wait('.paper .cover img')
  await shot('webkit-library')
  await drop('test-results/webkit-backup.zip', 'b.zip', 'application/zip')
  await wait('dialog .segmented')
  await press('Import')
  await wait('dialog [role=status]')
  check('imports its own backup', (await table('docs')).length === 1)
  await call('DELETE', s)
} catch (e) {
  console.error(e)
  failed++
} finally {
  driver.kill()
}
process.exit(failed ? 1 : 0)
