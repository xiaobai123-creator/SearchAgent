import { describe, expect, it } from 'vitest'
import { sanitizeToolText } from '@search-agent/core-contracts'

describe('sanitizeToolText', () => {
  it('keeps legal escapes and \n\t', () => {
    expect(sanitizeToolText('a\\u4e2d b\\x41\n\tc')).toBe('a\\u4e2d b\\x41\n\tc')
  })
  it('replaces truncated \\u and \\x', () => {
    const a = sanitizeToolText('bad \\u12 end')
    expect(a).not.toContain('\\u12')
    expect(a).toContain('bad')
    expect(a).toContain('end')
    expect(sanitizeToolText('x\\x1y')).toBe('x y')
    expect(sanitizeToolText('tail \\u')).not.toContain('\\u')
  })
  it('replaces lone control characters but keeps newline/tab', () => {
    expect(sanitizeToolText('a\x00b\x1fc')).toBe('a b c')
    expect(sanitizeToolText('a\nb\tc')).toBe('a\nb\tc')
  })
  it('preserves a legal surrogate pair and replaces a truncated high surrogate', () => {
    const text = 'ok \\uD83D\\uDE00 then broken \\uD83 end'
    const out = sanitizeToolText(text)
    expect(out).toContain('\\uD83D\\uDE00') // legal pair intact
    expect(out).not.toContain('\\uD83 ') // the truncated one is gone
    expect(out).toContain('broken')
    expect(out).toContain('end')
  })
})
