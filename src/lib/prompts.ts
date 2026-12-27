import type { SnippetRec } from './types'

export interface Preset {
  id: string
  name: string
  text: string
}

export const DEFAULT_PRESETS: Preset[] = [
  {
    id: 'question',
    name: 'My question',
    text: 'Explain this in simple language and answer my question. If my question is handwritten, it is in the picture.',
  },
  {
    id: 'simple',
    name: 'Explain simply',
    text: 'Explain this in simple, beginner-friendly language. Assume I am learning this concept for the first time. Explain the important terms, then walk through the idea step by step. Give a small practical example. Do not skip reasoning.',
  },
  {
    id: 'diagram',
    name: 'Diagram',
    text: 'Explain this diagram as if you were teaching me one-on-one. First identify each component, then explain what each arrow or connection means, and finally describe the complete flow from beginning to end. Use a simple example.',
  },
  {
    id: 'equation',
    name: 'Equation',
    text: 'Explain every symbol and operation in this equation, what it computes, why it is used, and how it works step by step. Work through a small numerical example. Do not skip algebraic steps.',
  },
  {
    id: 'code',
    name: 'Code',
    text: 'Walk through this code line by line. Explain the purpose of each important statement, the inputs, the outputs, and the control flow. Use a small example. Point out anything that is easy to misunderstand. Do not silently change the code.',
  },
  {
    id: 'paragraph',
    name: 'Paragraph',
    text: 'Rewrite this passage in clear, simple language without losing its technical meaning. Then explain the main claim, the assumptions, and why it matters.',
  },
  {
    id: 'example',
    name: 'Give an example',
    text: 'Give me a concrete, small example that demonstrates this concept. Work through it step by step and connect each step to the passage or picture.',
  },
]

export function sourceLine(s: Pick<SnippetRec, 'docTitle' | 'page'>): string {
  return s.page === null ? `From my notes on "${s.docTitle}"` : `From "${s.docTitle}", page ${s.page}`
}

export interface PromptParts {
  preset: string
  question: string
  hasHandwriting: boolean
  source: string | null
  passage?: string
}

/** The words that go to the AI app. The picture, if there is one, travels separately. */
export function buildPrompt(p: PromptParts): string {
  const out: string[] = []
  const isText = p.passage !== undefined
  out.push(
    isText
      ? 'I am reading a research paper and need help with the passage below.'
      : 'I am reading a research paper and need help with the attached picture, which I cropped from it.',
  )
  if (p.preset.trim()) out.push(p.preset.trim())
  if (p.question.trim()) out.push(`My question: ${p.question.trim()}`)
  if (p.hasHandwriting)
    out.push('My handwritten notes are in the picture. Please read them and take them into account.')
  if (p.source) out.push(p.source)
  if (isText) out.push(`Passage:\n"""\n${p.passage}\n"""`)
  return out.join('\n\n')
}
