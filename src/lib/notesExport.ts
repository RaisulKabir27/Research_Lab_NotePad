import { canvasBlob, composeSnippet } from './crop'
import { db } from './db'
import { renderMarkdown } from './markdown'
import type { DocRec } from './types'

const esc = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

const toDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(r.result as string)
    r.onerror = () => reject(new Error('The picture could not be read.'))
    r.readAsDataURL(blob)
  })

/** One web page with the paper's takeaway and every snippet, question and saved answer. */
export async function exportNotes(doc: DocRec): Promise<Blob> {
  const snippets = (await db.snippets.where('docId').equals(doc.id).toArray())
    .filter((s) => !s.deleted)
    .sort((a, b) => (a.page ?? 0) - (b.page ?? 0) || a.createdAt - b.createdAt)
  const body: string[] = []
  for (const s of snippets) {
    body.push('<section>')
    body.push(`<h2>${esc(s.title || (s.page === null ? 'From my notes' : `Page ${s.page}`))}</h2>`)
    if (s.title && s.page !== null) body.push(`<p class="src">Page ${s.page}</p>`)
    if (s.kind === 'image') {
      const annots = (await db.annots.where('ownerId').equals(s.id).toArray()).filter((a) => !a.deleted)
      const canvas = await composeSnippet(s, annots, { question: '', showSource: false, maxEdge: 1600 })
      body.push(
        `<img alt="Crop from page ${s.page ?? ''}" src="${await toDataUrl(await canvasBlob(canvas))}">`,
      )
      canvas.width = canvas.height = 0
    } else body.push(`<blockquote>${esc(s.text)}</blockquote>`)
    if (s.question) body.push(`<p class="q"><b>Question:</b> ${esc(s.question)}</p>`)
    if (s.note) body.push(`<p>${esc(s.note).replace(/\n/g, '<br>')}</p>`)
    if (s.answer) body.push(`<div class="a">${await renderMarkdown(s.answer)}</div>`)
    if (s.revisit) body.push('<p class="r">Marked to revisit</p>')
    body.push('</section>')
  }
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>${esc(doc.title)}: notes</title><style>
body{font:17px/1.55 -apple-system,"Segoe UI",sans-serif;max-width:46rem;margin:2rem auto;padding:0 1.2rem;color:#14211c}
h1{font-size:1.7rem;line-height:1.25}h2{font-size:1.15rem;margin:0 0 .4rem}
section{border-top:1px solid #c4cfc8;padding:1.4rem 0;break-inside:avoid}
img{max-width:100%;border:1px solid #c4cfc8}blockquote{margin:0;padding-left:1rem;border-left:3px solid #0e6b50}
.src,.r{color:#5b6b64;margin:.2rem 0}.a{background:#f1f5f2;padding:.6rem 1rem;margin-top:.8rem}
pre{overflow:auto;background:#fff;padding:.8rem}table{border-collapse:collapse}td,th{border:1px solid #c4cfc8;padding:.3rem .6rem}
</style></head><body><h1>${esc(doc.title)}</h1>
${doc.takeaway ? `<p>${esc(doc.takeaway).replace(/\n/g, '<br>')}</p>` : ''}
${body.join('\n') || '<p>No snippets yet.</p>'}
</body></html>`
  return new Blob([html], { type: 'text/html' })
}
