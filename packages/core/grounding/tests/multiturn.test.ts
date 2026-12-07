import { describe, expect, it } from 'vitest'
import { findFabricatedUrls } from '@search-agent/core-grounding'

describe('grounding multi-turn allowed set', () => {
  it('allows a URL previously fetched in an earlier turn (history citations)', () => {
    const fabricated = findFabricatedUrls(
      '参照 https://old.example/page 的结论。',
      [], // no citations this turn
      '接着上一轮',
      ['https://old.example/page'], // from prior turn's tool message
    )
    expect(fabricated).toEqual([])
  })
  it('still flags a URL that never appeared anywhere', () => {
    const fabricated = findFabricatedUrls('编造 https://fake.example/x', [], 'q', ['https://old.example/page'])
    expect(fabricated).toEqual(['https://fake.example/x'])
  })
})
