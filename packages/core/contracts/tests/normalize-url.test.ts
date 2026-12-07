import { describe, expect, it } from 'vitest'
import { normalizeUrl } from '@search-agent/core-contracts'

describe('normalizeUrl', () => {
  it('lowercases host, drops scheme, default port, and trailing slash', () => {
    expect(normalizeUrl('HTTPS://Example.COM:443/Path/')).toBe('example.com/Path')
    expect(normalizeUrl('http://example.com:80/a')).toBe('example.com/a')
    expect(normalizeUrl('https://example.com/')).toBe('example.com')
  })

  it('treats http and https of the same resource as equal', () => {
    expect(normalizeUrl('http://example.com/x')).toBe(normalizeUrl('https://example.com/x/'))
  })

  it('strips utm_* and fbclid/gclid/mc_cid/mc_eid, keeps meaningful params', () => {
    expect(normalizeUrl('https://example.com/a?utm_source=x&b=2&fbclid=z&gclid=q&a=1&mc_cid=1&mc_eid=2')).toBe(
      'example.com/a?a=1&b=2',
    )
  })

  it('assumes https for a bare host', () => {
    expect(normalizeUrl('example.com/a')).toBe('example.com/a')
  })

  it('sorts remaining params for order-independent comparison', () => {
    expect(normalizeUrl('https://e.com/?b=2&a=1')).toBe(normalizeUrl('https://e.com/?a=1&b=2'))
  })
})
