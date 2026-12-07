import { describe, expect, it } from 'vitest'
import { classifyQuestion, isOriginQuery, SNIPPET_LIMIT, truncateSnippet, USER_AGENT } from '@search-agent/core-contracts'

describe('classifyQuestion', () => {
  it('flags greetings as casual, not required', () => {
    const r = classifyQuestion('你好')
    expect(r.casual).toBe(true)
    expect(r.required).toBe(false)
  })
  it('flags origin category for meme/provenance questions', () => {
    const r = classifyQuestion('这个热梗的出处是什么')
    expect(r.required).toBe(true)
    expect(r.categories.origin).toBe(true)
    expect(isOriginQuery('这个热梗的出处')).toBe(true)
  })
  it('flags explicit URL', () => {
    const r = classifyQuestion('总结 https://example.com/a 的内容')
    expect(r.categories.url).toBe(true)
    expect(r.preferFetch).toBe(true)
  })
})

describe('snippet + UA constants', () => {
  it('truncates to SNIPPET_LIMIT', () => {
    expect(truncateSnippet('x'.repeat(300)).length).toBe(SNIPPET_LIMIT)
    expect(truncateSnippet('short')).toBe('short')
  })
  it('exposes the shared UA string', () => {
    expect(USER_AGENT).toContain('Chrome/131.0.0.0')
  })
})
