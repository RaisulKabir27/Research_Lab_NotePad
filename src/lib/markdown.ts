/**
 * Answers pasted from Claude or ChatGPT are Markdown with LaTeX. They are shown formatted, with
 * equations as MathML, which Safari draws itself. The result is cleaned, because pasted text
 * could contain anything.
 */
export async function renderMarkdown(source: string): Promise<string> {
  const [{ marked }, { default: DOMPurify }, { default: katex }] = await Promise.all([
    import('marked'),
    import('dompurify'),
    import('katex'),
  ])
  const math: string[] = []
  const keep = (tex: string, display: boolean) => {
    math.push(
      katex.renderToString(tex.trim(), { output: 'mathml', displayMode: display, throwOnError: false }),
    )
    return `\u0001${math.length - 1}\u0001`
  }
  // Leave code alone: a dollar sign there is not an equation.
  const parts = source.split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/)
  const prepared = parts
    .map((part, i) =>
      i % 2
        ? part
        : part
            .replace(/\$\$([\s\S]+?)\$\$/g, (_, t: string) => keep(t, true))
            .replace(/\\\[([\s\S]+?)\\\]/g, (_, t: string) => keep(t, true))
            .replace(/\\\(([\s\S]+?)\\\)/g, (_, t: string) => keep(t, false))
            .replace(/(?<![\\$\w])\$(?!\s)([^$\n]+?)(?<!\s)\$(?![\w$])/g, (_, t: string) => keep(t, false)),
    )
    .join('')
  const html = await marked.parse(prepared, { gfm: true, breaks: true })
  // eslint-disable-next-line no-control-regex
  const withMath = html.replace(/\u0001(\d+)\u0001/g, (_, n: string) => math[Number(n)] ?? '')
  return DOMPurify.sanitize(withMath, {
    USE_PROFILES: { html: true, mathMl: true },
    ADD_TAGS: ['semantics', 'annotation'],
    FORBID_TAGS: ['style', 'form', 'input', 'button', 'iframe'],
    FORBID_ATTR: ['style'],
  })
}
