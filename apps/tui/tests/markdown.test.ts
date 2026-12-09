import { describe, expect, it } from 'vitest'
import { blockPlainText, renderMarkdownBlocks, stringWidth } from '@search-agent/tui'

describe('stringWidth', () => {
  it('counts ASCII as 1, CJK as 2, emoji as 2', () => {
    expect(stringWidth('abc')).toBe(3)
    expect(stringWidth('中文')).toBe(4)
    expect(stringWidth('😀')).toBe(2)
  })
  it('handles mixed content', () => {
    expect(stringWidth('a中b')).toBe(4)
  })
})

describe('renderMarkdownBlocks', () => {
  it('maps heading levels to heading/subheading roles', () => {
    const blocks = renderMarkdownBlocks('# 标题\n### 小标题', 40)
    expect(blocks[0]!.kind).toBe('heading')
    expect(blocks[0]!.lines[0]![0]!.role).toBe('heading')
    expect(blocks[1]!.lines[0]![0]!.role).toBe('subheading')
  })
  it('renders bullets and ordered lists', () => {
    const blocks = renderMarkdownBlocks('- 一项\n- 二项\n\n1. 第一\n2. 第二', 40)
    expect(blocks.filter((b) => b.kind === 'bullet')).toHaveLength(2)
    expect(blocks.filter((b) => b.kind === 'ordered')).toHaveLength(2)
    expect(blockPlainText(blocks)).toContain('• 一项')
    expect(blockPlainText(blocks)).toContain('1. 第一')
  })
  it('parses inline bold, code and links', () => {
    const blocks = renderMarkdownBlocks('这是**重点**和`code`以及[链接](https://a.example/x)', 80)
    const text = blockPlainText(blocks)
    expect(text).toContain('重点')
    expect(text).toContain('code')
    expect(text).toContain('https://a.example/x')
    const roles = blocks[0]!.lines.flat().map((s) => s.role)
    expect(roles).toContain('heading')
    expect(roles).toContain('code')
    expect(roles).toContain('link')
  })
  it('renders a horizontal rule as a muted line', () => {
    const blocks = renderMarkdownBlocks('上面\n\n---\n\n下面', 40)
    expect(blocks.some((b) => b.kind === 'rule')).toBe(true)
  })
  it('returns no blocks for empty input', () => {
    expect(renderMarkdownBlocks('', 40)).toEqual([])
  })
  it('passes through unsupported syntax without dropping content', () => {
    const source = '```\nconst x = 1\n```\n\n| a | b |\n| - | - |'
    const text = blockPlainText(renderMarkdownBlocks(source, 40))
    expect(text).toContain('const x = 1')
    expect(text).toContain('a')
    expect(text).toContain('b')
  })
})

describe('no dropped characters invariant', () => {
  const fixtures = [
    '这是一段很长的中文段落，用来验证折行不会吞掉任何字符，也不会因为宽度很小而丢失内容，重复若干遍测试保险。'.repeat(2),
    '代码块：\n```\nfunction add(a, b) { return a + b }\n```\n结束。',
    '| 列一 | 列二 |\n| --- | --- |\n| 甲 | 乙 |',
    '混合**粗体**、`代码`与[链接](https://example.com/path)在同一行。',
  ]
  it.each(fixtures)('keeps non-syntax characters (fixture %#)', (fixture) => {
    const rendered = blockPlainText(renderMarkdownBlocks(fixture, 24)).replace(/\s+/g, '')
    const expected = fixture
      .replace(/[#*`>\-[\]()|]/g, '')
      .replace(/\s+/g, '')
    // Every non-syntax char in the source must appear in the rendered output.
    for (const ch of expected) {
      if (ch === '─') continue
      expect(rendered).toContain(ch)
    }
  })
})
