/**
 * Zero-dependency Markdown renderer for the answer card. Pure functions only:
 * text in, structured blocks out. The TUI decides colors from span roles.
 *
 * Supported: headings, bullets, ordered lists, horizontal rules, inline bold /
 * code / links, paragraph wrapping. Unsupported constructs (fenced code, tables,
 * nested lists, images) pass through as plain paragraphs — never dropped.
 *
 * @module @search-agent/tui/markdown
 */

/** Span role inside a rendered line. */
export type MdSpanRole = 'heading' | 'subheading' | 'text' | 'code' | 'link' | 'marker'

export interface MdSpan {
  readonly text: string
  readonly role: MdSpanRole
}

export type MdBlockKind = 'heading' | 'bullet' | 'ordered' | 'paragraph' | 'rule'

export interface MdBlock {
  readonly kind: MdBlockKind
  readonly lines: readonly (readonly MdSpan[])[]
}

const ZERO_WIDTH = /[\u0300-\u036f\u200b-\u200f\ufe00-\ufe0f]/

function isWide(cp: number): boolean {
  return (
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0x303e) ||
    (cp >= 0x3041 && cp <= 0x33ff) ||
    (cp >= 0x3400 && cp <= 0x4dbf) ||
    (cp >= 0x4e00 && cp <= 0x9fff) ||
    (cp >= 0xa000 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe6f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x1f300 && cp <= 0x1faff) ||
    (cp >= 0x2600 && cp <= 0x27bf) ||
    (cp >= 0x1f000 && cp <= 0x1f2ff) ||
    (cp >= 0x20000 && cp <= 0x3fffd)
  )
}

/** Terminal display width: CJK/emoji = 2, ASCII = 1, combining = 0. */
export function stringWidth(input: string): number {
  let width = 0
  for (const ch of input) {
    if (ZERO_WIDTH.test(ch)) continue
    width += isWide(ch.codePointAt(0) ?? 0) ? 2 : 1
  }
  return width
}

interface Cell {
  readonly ch: string
  readonly role: MdSpanRole
  readonly w: number
}

function cellsOf(spans: readonly MdSpan[]): Cell[] {
  const cells: Cell[] = []
  for (const span of spans) {
    for (const ch of span.text) {
      cells.push({ ch, role: span.role, w: ch === '\t' ? 1 : ZERO_WIDTH.test(ch) ? 0 : isWide(ch.codePointAt(0) ?? 0) ? 2 : 1 })
    }
  }
  return cells
}

function cellsToSpans(cells: readonly Cell[]): MdSpan[] {
  const spans: MdSpan[] = []
  for (const cell of cells) {
    const last = spans[spans.length - 1]
    if (last && last.role === cell.role) {
      spans[spans.length - 1] = { text: last.text + cell.ch, role: last.role }
    } else {
      spans.push({ text: cell.ch, role: cell.role })
    }
  }
  return spans
}

function wrapCells(cells: readonly Cell[], width: number): Cell[][] {
  const lines: Cell[][] = []
  let line: Cell[] = []
  let w = 0
  let lastSpace = -1
  const flush = (): void => {
    lines.push(line)
    line = []
    w = 0
    lastSpace = -1
  }
  for (const cell of cells) {
    if (cell.ch === '\n') {
      flush()
      continue
    }
    if (w + cell.w > width && line.length > 0) {
      if (lastSpace > 0 && cell.ch !== ' ') {
        const head = line.slice(0, lastSpace)
        const tail = line.slice(lastSpace + 1)
        lines.push(head)
        line = tail
        w = tail.reduce((sum, c) => sum + c.w, 0)
        lastSpace = -1
      } else {
        flush()
      }
    }
    line.push(cell)
    w += cell.w
    if (cell.ch === ' ') lastSpace = line.length - 1
  }
  if (line.length > 0 || lines.length === 0) lines.push(line)
  return lines
}

function wrapSpans(spans: readonly MdSpan[], width: number): MdSpan[][] {
  return wrapCells(cellsOf(spans), Math.max(1, width)).map(cellsToSpans)
}

const LINK = /\[([^\]]+)\]\(([^)]+)\)/
const BOLD = /\*\*([^*]+)\*\*/
const CODE = /`([^`]+)`/

/** Parse one inline segment into role-tagged spans (bold/code/link). */
function parseInline(text: string): MdSpan[] {
  const spans: MdSpan[] = []
  let rest = text
  while (rest.length > 0) {
    const link = LINK.exec(rest)
    const bold = BOLD.exec(rest)
    const code = CODE.exec(rest)
    const candidates = [link, bold, code].filter((m): m is RegExpExecArray => m !== null)
    if (candidates.length === 0) {
      spans.push({ text: rest, role: 'text' })
      break
    }
    const match = candidates.reduce((a, b) => (a.index <= b.index ? a : b))
    if (match.index > 0) spans.push({ text: rest.slice(0, match.index), role: 'text' })
    if (match === link) {
      spans.push({ text: link![1]!, role: 'text' })
      spans.push({ text: ` ${link![2]!}`, role: 'link' })
    } else if (match === bold) {
      spans.push({ text: bold![1]!, role: 'heading' })
    } else {
      spans.push({ text: code![1]!, role: 'code' })
    }
    rest = rest.slice(match.index + match[0].length)
  }
  return spans.length > 0 ? spans : [{ text: '', role: 'text' }]
}

/**
 * Render Markdown text into blocks whose lines are wrapped to `width` columns.
 * Inline syntax is converted to spans; unsupported blocks fall through as text.
 */
export function renderMarkdownBlocks(text: string, width: number): MdBlock[] {
  const blocks: MdBlock[] = []
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  let paragraph: string[] = []

  const flushParagraph = (): void => {
    if (paragraph.length === 0) return
    const joined = paragraph.join(' ')
    blocks.push({ kind: 'paragraph', lines: wrapSpans(parseInline(joined), width) })
    paragraph = []
  }

  for (const raw of lines) {
    const line = raw.trimEnd()
    if (line.trim() === '') {
      flushParagraph()
      continue
    }
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      flushParagraph()
      blocks.push({ kind: 'rule', lines: [[{ text: '─'.repeat(Math.max(3, Math.min(width, 60))), role: 'link' }]] })
      continue
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line)
    if (heading) {
      flushParagraph()
      const level = heading[1]!.length
      const role: MdSpanRole = level <= 2 ? 'heading' : 'subheading'
      const spans: MdSpan[] = [{ text: heading[2]!, role }]
      blocks.push({ kind: 'heading', lines: wrapSpans(spans, width) })
      continue
    }
    const bullet = /^\s*[-*+]\s+(.*)$/.exec(line)
    if (bullet) {
      flushParagraph()
      const spans: MdSpan[] = [{ text: '• ', role: 'marker' }, ...parseInline(bullet[1]!)]
      blocks.push({ kind: 'bullet', lines: wrapSpans(spans, Math.max(1, width)) })
      continue
    }
    const ordered = /^\s*(\d+)[.)]\s+(.*)$/.exec(line)
    if (ordered) {
      flushParagraph()
      const spans: MdSpan[] = [{ text: `${ordered[1]}. `, role: 'subheading' }, ...parseInline(ordered[2]!)]
      blocks.push({ kind: 'ordered', lines: wrapSpans(spans, Math.max(1, width)) })
      continue
    }
    paragraph.push(line.trim())
  }
  flushParagraph()
  return blocks
}

/** Plain text of a block, for the "no dropped characters" invariant tests. */
export function blockPlainText(blocks: readonly MdBlock[]): string {
  return blocks
    .flatMap((block) => block.lines.map((line) => line.map((span) => span.text).join('')))
    .join('\n')
}
