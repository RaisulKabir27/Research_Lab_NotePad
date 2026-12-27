// Creates the sample PDFs in samples/. The papers are invented, so they are safe to share.
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import {
  concatTransformationMatrix,
  degrees,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFString,
  rgb,
  StandardFonts,
} from '@cantoo/pdf-lib'
import { PNG } from 'pngjs'

mkdirSync('samples', { recursive: true })

const fontsOf = async (d) => ({
  serif: await d.embedFont(StandardFonts.TimesRoman),
  bold: await d.embedFont(StandardFonts.TimesRomanBold),
  italic: await d.embedFont(StandardFonts.TimesRomanItalic),
  sans: await d.embedFont(StandardFonts.Helvetica),
  mono: await d.embedFont(StandardFonts.Courier),
  symbol: await d.embedFont(StandardFonts.Symbol),
})

function wrap(text, font, size, width) {
  const lines = []
  let line = ''
  for (const w of text.split(' ')) {
    const next = line ? `${line} ${w}` : w
    if (font.widthOfTextAtSize(next, size) > width) {
      lines.push(line)
      line = w
    } else line = next
  }
  lines.push(line)
  return lines
}
const para = (page, text, x, y, width, font, size = 10, lead = 13) => {
  for (const l of wrap(text, font, size, width)) {
    page.drawText(l, { x, y, size, font })
    y -= lead
  }
  return y
}
const arrow = (page, x1, y1, x2, y2) => {
  page.drawLine({ start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, thickness: 1.2 })
  const a = Math.atan2(y2 - y1, x2 - x1)
  for (const s of [0.45, -0.45])
    page.drawLine({
      start: { x: x2, y: y2 },
      end: { x: x2 - 7 * Math.cos(a + s), y: y2 - 7 * Math.sin(a + s) },
      thickness: 1.2,
    })
}
const box = (page, f, label, x, y, w = 78, h = 40) => {
  page.drawRectangle({
    x,
    y,
    width: w,
    height: h,
    borderWidth: 1.2,
    borderColor: rgb(0.1, 0.15, 0.2),
    color: rgb(0.93, 0.96, 0.98),
  })
  const tw = f.sans.widthOfTextAtSize(label, 9)
  page.drawText(label, { x: x + (w - tw) / 2, y: y + h / 2 - 3, size: 9, font: f.sans })
}

const A =
  'The write buffer absorbs short bursts of stores so that the pipeline does not wait for the shared cache. When the buffer fills, the front end stalls and the cost of a coherence miss becomes visible to the program.'
const B =
  'We model each core as a five-stage pipeline with a private first-level cache. A directory records which caches hold a line, and every write to a shared line sends one invalidation message to each holder before the store can complete.'
const C =
  'This simple rule keeps the caches coherent, but it couples the latency of a store to the slowest sharer. Our measurements show that a small, predictable delay in the buffer removes most of the invalidation traffic with-'
const C2 = 'out changing the memory model that programmers rely on.'

async function paper() {
  const d = await PDFDocument.create()
  d.setTitle('Delayed Invalidation in Small Directory Caches')
  d.setAuthor('ResearchLab sample')
  const f = await fontsOf(d)

  // Page 1: two columns of text.
  const p1 = d.addPage([612, 792])
  p1.drawText('Delayed Invalidation in Small Directory Caches', { x: 88, y: 716, size: 20, font: f.bold })
  p1.drawText('A sample paper with invented results', { x: 210, y: 692, size: 12, font: f.italic })
  p1.drawText('Abstract', { x: 72, y: 652, size: 12, font: f.bold })
  let y = para(p1, `${A} ${B}`, 72, 634, 222, f.serif)
  p1.drawText('1  Introduction', { x: 72, y: y - 12, size: 12, font: f.bold })
  y = para(p1, C, 72, y - 30, 222, f.serif)
  para(
    p1,
    `${C2} ${A} Section 3 gives the cost model, and Figure 1 shows the pipeline [1].`,
    72,
    y,
    222,
    f.serif,
  )
  p1.drawText('2  Background', { x: 318, y: 652, size: 12, font: f.bold })
  y = para(p1, `${B} ${A} ${B}`, 318, 634, 222, f.serif)
  p1.drawText('2.1  Terms', { x: 318, y: y - 12, size: 11, font: f.bold })
  para(p1, `${C}${C2} ${A}`.replace('with-out', 'without'), 318, y - 30, 222, f.serif)

  // Page 2: a diagram and equations.
  const p2 = d.addPage([612, 792])
  p2.drawText('3  Pipeline and cost model', { x: 72, y: 716, size: 14, font: f.bold })
  const stages = ['Fetch', 'Decode', 'Execute', 'Memory', 'Write back']
  stages.forEach((s, i) => {
    box(p2, f, s, 72 + i * 97, 600)
    if (i) arrow(p2, 72 + (i - 1) * 97 + 78, 620, 72 + i * 97, 620)
  })
  box(p2, f, 'Write buffer', 363, 520)
  box(p2, f, 'Directory', 232, 520)
  arrow(p2, 402, 600, 402, 560)
  arrow(p2, 363, 540, 310, 540)
  arrow(p2, 271, 560, 271, 600)
  p2.drawText('invalidate', { x: 276, y: 576, size: 8, font: f.italic })
  p2.drawText('Figure 1. Stores leave the pipeline through the write buffer.', {
    x: 160,
    y: 494,
    size: 10,
    font: f.italic,
  })
  y = para(
    p2,
    'Let the store latency depend on the number of sharers s and the buffer delay d. The expected cost of one store is',
    72,
    460,
    468,
    f.serif,
  )
  const eq = (x, yy, parts) => {
    for (const [t, font, size, dy = 0] of parts) {
      p2.drawText(t, { x, y: yy + dy, size, font: f[font] })
      x += f[font].widthOfTextAtSize(t, size)
    }
  }
  eq(150, y - 22, [
    ['T', 'italic', 16],
    ['(s, d) = ', 'serif', 16],
    ['\u03b1', 'symbol', 16],
    [' + ', 'serif', 16],
    ['\u03b2', 'symbol', 16],
    [' s e', 'italic', 16],
    ['\u2212', 'symbol', 10, 7],
    ['d', 'italic', 10, 7],
    ['/\u03c4', 'symbol', 10, 7],
    [' + ', 'serif', 16],
    ['\u2211', 'symbol', 20, -2],
    ['i=1', 'serif', 8, -9],
    [' c', 'italic', 16],
    ['i', 'italic', 9, -4],
    [' x', 'italic', 16],
    ['i', 'italic', 9, -4],
    ['2', 'serif', 9, 7],
  ])
  p2.drawText('(1)', { x: 520, y: y - 22, size: 11, font: f.serif })
  para(
    p2,
    'where the first term is the fixed cost of the buffer, the second term is the invalidation cost that decays with the delay, and the sum collects the contention cost of each bank.',
    72,
    y - 60,
    468,
    f.serif,
  )

  // Page 3: a table and code.
  const p3 = d.addPage([612, 792])
  p3.drawText('4  Results', { x: 72, y: 716, size: 14, font: f.bold })
  p3.drawText('Table 1. Invalidation messages per thousand stores.', {
    x: 72,
    y: 690,
    size: 10,
    font: f.italic,
  })
  const rows = [
    ['Workload', 'Baseline', 'Delay 8', 'Delay 16'],
    ['Matrix', '41.2', '18.7', '12.4'],
    ['Queue', '88.0', '61.5', '39.9'],
    ['Graph', '63.4', '40.1', '33.0'],
  ]
  rows.forEach((r, i) => {
    const ty = 660 - i * 20
    p3.drawLine({ start: { x: 72, y: ty + 14 }, end: { x: 472, y: ty + 14 }, thickness: i < 2 ? 1 : 0.4 })
    r.forEach((c, k) => p3.drawText(c, { x: 78 + k * 100, y: ty, size: 10, font: i ? f.serif : f.bold }))
  })
  p3.drawLine({ start: { x: 72, y: 594 }, end: { x: 472, y: 594 }, thickness: 1 })
  p3.drawText('Listing 1. Draining the write buffer.', { x: 72, y: 560, size: 10, font: f.italic })
  const code = [
    'int drain(buffer_t *b, int now) {',
    '    int sent = 0;',
    '    while (b->head != b->tail) {',
    '        entry_t *e = &b->slot[b->head];',
    '        if (now - e->time < DELAY)',
    '            break;            /* still waiting */',
    '        send_invalidate(e->line);',
    '        b->head = (b->head + 1) % SLOTS;',
    '        sent++;',
    '    }',
    '    return sent;',
    '}',
  ]
  code.forEach((l, i) => p3.drawText(l, { x: 84, y: 536 - i * 13, size: 9.5, font: f.mono }))
  p3.drawText('References', { x: 72, y: 340, size: 12, font: f.bold })
  p3.drawText('[1] A. Sample and B. Example. Notes on directories. 2024.', {
    x: 72,
    y: 320,
    size: 10,
    font: f.serif,
  })

  // Page 4: landscape.
  const p4 = d.addPage([792, 612])
  p4.drawText('Appendix: message flow (landscape page)', { x: 72, y: 540, size: 14, font: f.bold })
  ;['Core 0', 'Core 1', 'Core 2', 'Core 3'].forEach((s, i) => {
    box(p4, f, s, 72 + i * 175, 400, 110, 50)
    arrow(p4, 127 + i * 175, 400, 380 + (i - 1.5) * 20, 290)
  })
  box(p4, f, 'Directory', 326, 240, 130, 50)

  // A link from "[1]" on page 1 to the references, and a web link.
  const link = (page, rect, extra) =>
    page.node.addAnnot(
      d.context.register(
        d.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: rect, Border: [0, 0, 0], ...extra }),
      ),
    )
  link(p1, [72, 240, 294, 330], { Dest: [p3.ref, 'XYZ', 72, 352, null] })
  link(p3, [72, 316, 330, 332], {
    A: { Type: 'Action', S: 'URI', URI: PDFString.of('https://example.com/') },
  })

  // Table of contents.
  const items = [
    ['1 Introduction', p1, 500],
    ['3 Pipeline and cost model', p2, 730],
    ['4 Results', p3, 730],
    ['Appendix', p4, 560],
  ]
  const root = d.context.nextRef()
  const refs = items.map(() => d.context.nextRef())
  items.forEach(([t, page, top], i) =>
    d.context.assign(
      refs[i],
      d.context.obj({
        Title: PDFString.of(t),
        Parent: root,
        Dest: [page.ref, 'XYZ', 0, top, null],
        ...(i ? { Prev: refs[i - 1] } : {}),
        ...(i < items.length - 1 ? { Next: refs[i + 1] } : {}),
      }),
    ),
  )
  d.context.assign(
    root,
    d.context.obj({ Type: 'Outlines', First: refs[0], Last: refs.at(-1), Count: items.length }),
  )
  d.catalog.set(PDFName.of('Outlines'), root)
  return d.save()
}

/** Pages with rotation, crop boxes, a user unit and drawing state left open, as real files have. */
async function oddPages() {
  const d = await PDFDocument.create()
  d.setTitle('Odd page shapes')
  const f = await fontsOf(d)
  const target = (page, text) => {
    page.drawText(text, { x: 120, y: 300, size: 16, font: f.bold })
    page.drawRectangle({ x: 200, y: 200, width: 60, height: 40, borderWidth: 1, borderColor: rgb(0, 0, 0) })
  }
  for (const r of [0, 90, 180, 270]) {
    const p = d.addPage([400, 500])
    p.setRotation(degrees(r))
    target(p, `Rotated ${r}`)
  }
  for (const r of [0, 90]) {
    const p = d.addPage([460, 560])
    p.setCropBox(30, 40, 380, 460)
    p.setRotation(degrees(r))
    target(p, `Crop box ${r}`)
    p.drawText('OUTSIDE', { x: 415, y: 300, size: 10, font: f.sans })
  }
  const u = d.addPage([400, 500])
  u.node.set(PDFName.of('UserUnit'), PDFNumber.of(2))
  target(u, 'User unit 2')
  const open = d.addPage([400, 500])
  target(open, 'Open state')
  open.pushOperators(concatTransformationMatrix(0.5, 0, 0, 0.5, 40, 40))
  return d.save()
}

/** One page that is only a picture, like a scan. */
async function scan() {
  const w = 850
  const h = 1100
  const png = new PNG({ width: w, height: h, colorType: 0 })
  let seed = 7
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let v = 244 - rnd() * 14
      const line = Math.floor((y - 120) / 28)
      const inText = y > 120 && y < 980 && x > 100 && x < 750 && (y - 120) % 28 < 12
      if (inText && Math.sin(x * 0.55 + line * 3.1) + Math.sin(x * 0.21 + line) > 0.15) v = 40 + rnd() * 40
      const i = (y * w + x) * 4
      png.data[i] = png.data[i + 1] = png.data[i + 2] = v
      png.data[i + 3] = 255
    }
  const d = await PDFDocument.create()
  d.setTitle('Scanned page')
  const img = await d.embedPng(PNG.sync.write(png))
  d.addPage([612, 792]).drawImage(img, { x: 0, y: 0, width: 612, height: 792 })
  return d.save()
}

async function long(count) {
  const d = await PDFDocument.create()
  d.setTitle(`Long document, ${count} pages`)
  const f = await fontsOf(d)
  for (let i = 1; i <= count; i++) {
    const p = d.addPage([595, 842])
    p.drawText(`Page ${i}`, { x: 72, y: 760, size: 18, font: f.bold })
    let y = 730
    for (let k = 0; k < 4; k++) y = para(p, `${A} ${B}`, 72, y, 450, f.serif) - 8
    p.drawText(`Marker word: zebra${i}`, { x: 72, y: 80, size: 10, font: f.sans })
  }
  return d.save()
}

writeFileSync('samples/sample-paper.pdf', await paper())
writeFileSync('samples/odd-pages.pdf', await oddPages())
writeFileSync('samples/scanned-page.pdf', await scan())
writeFileSync('samples/long-300-pages.pdf', await long(300))
writeFileSync('samples/not-a-pdf.pdf', 'This is a text file with the wrong name.')
try {
  execFileSync('qpdf', [
    '--encrypt',
    'secret',
    'owner',
    '256',
    '--',
    'samples/sample-paper.pdf',
    'samples/locked.pdf',
  ])
  execFileSync('qpdf', [
    '--encrypt',
    '',
    'owner',
    '256',
    '--print=none',
    '--',
    'samples/sample-paper.pdf',
    'samples/restricted.pdf',
  ])
} catch {
  rmSync('samples/locked.pdf', { force: true })
  console.warn('qpdf is not installed; the locked samples were not made.')
}
console.log('Samples written to samples/')
