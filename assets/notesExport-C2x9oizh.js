import{b as e,n,r,t}from"./index-f-mvwgQY.js";var i=e=>e.replace(/[&<>"]/g,e=>({"&":`&amp;`,"<":`&lt;`,">":`&gt;`,'"':`&quot;`})[e]),a=e=>new Promise((n,r)=>{let t=new FileReader;t.onload=()=>n(t.result),t.onerror=()=>r(Error(`The picture could not be read.`)),t.readAsDataURL(e)});async function o(o){let s=(await e.snippets.where(`docId`).equals(o.id).toArray()).filter(e=>!e.deleted).sort((e,n)=>(e.page??0)-(n.page??0)||e.createdAt-n.createdAt),c=[];for(let o of s){if(c.push(`<section>`),c.push(`<h2>${i(o.title||(o.page===null?`From my notes`:`Page ${o.page}`))}</h2>`),o.title&&o.page!==null&&c.push(`<p class="src">Page ${o.page}</p>`),o.kind===`image`){let t=(await e.annots.where(`ownerId`).equals(o.id).toArray()).filter(e=>!e.deleted),i=await r(o,t,{question:``,showSource:!1,maxEdge:1600});c.push(`<img alt="Crop from page ${o.page??``}" src="${await a(await n(i))}">`),i.width=i.height=0}else c.push(`<blockquote>${i(o.text)}</blockquote>`);o.question&&c.push(`<p class="q"><b>Question:</b> ${i(o.question)}</p>`),o.note&&c.push(`<p>${i(o.note).replace(/\n/g,`<br>`)}</p>`),o.answer&&c.push(`<div class="a">${await t(o.answer)}</div>`),o.revisit&&c.push(`<p class="r">Marked to revisit</p>`),c.push(`</section>`)}let l=`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>${i(o.title)}: notes</title><style>
body{font:17px/1.55 -apple-system,"Segoe UI",sans-serif;max-width:46rem;margin:2rem auto;padding:0 1.2rem;color:#14211c}
h1{font-size:1.7rem;line-height:1.25}h2{font-size:1.15rem;margin:0 0 .4rem}
section{border-top:1px solid #c4cfc8;padding:1.4rem 0;break-inside:avoid}
img{max-width:100%;border:1px solid #c4cfc8}blockquote{margin:0;padding-left:1rem;border-left:3px solid #0e6b50}
.src,.r{color:#5b6b64;margin:.2rem 0}.a{background:#f1f5f2;padding:.6rem 1rem;margin-top:.8rem}
pre{overflow:auto;background:#fff;padding:.8rem}table{border-collapse:collapse}td,th{border:1px solid #c4cfc8;padding:.3rem .6rem}
</style></head><body><h1>${i(o.title)}</h1>
${o.takeaway?`<p>${i(o.takeaway).replace(/\n/g,`<br>`)}</p>`:``}
${c.join(`
`)||`<p>No snippets yet.</p>`}
</body></html>`;return new Blob([l],{type:`text/html`})}export{o as exportNotes};