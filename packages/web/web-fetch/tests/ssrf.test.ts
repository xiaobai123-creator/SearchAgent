import { describe, expect, it } from 'vitest'
import { isPublicAddress, assertSafeUrl, assertUrlStructure, SsrfError } from '@search-agent/web-fetch'
import type { Resolver } from '@search-agent/web-fetch'

const fake = (map: Record<string, string[]>): Resolver => async (host) =>
  (map[host] ?? []).map((address) => ({ address, family: address.includes(':') ? 6 : 4 }))

describe('isPublicAddress', () => {
  it('rejects private/loopback/link-local/CGNAT/reserved/multicast', () => {
    for (const ip of ['10.1.2.3', '127.0.0.1', '169.254.1.1', '172.16.5.5', '192.168.1.1', '100.64.0.1', '0.0.0.0', '224.0.0.1', '240.0.0.1', '255.255.255.255']) {
      expect(isPublicAddress(ip), ip).toBe(false)
    }
  })
  it('accepts public IPv4 and IPv6, rejects loopback/ULA/link-local IPv6', () => {
    expect(isPublicAddress('8.8.8.8')).toBe(true)
    expect(isPublicAddress('2606:4700:4700::1111')).toBe(true)
    expect(isPublicAddress('::1')).toBe(false)
    expect(isPublicAddress('fc00::1')).toBe(false)
    expect(isPublicAddress('fe80::1')).toBe(false)
    expect(isPublicAddress('::ffff:10.0.0.1')).toBe(false)
  })
})

describe('assertUrlStructure', () => {
  it('rejects non-http(s), credentials, localhost names', () => {
    expect(() => assertUrlStructure('ftp://x.com/a')).toThrow(SsrfError)
    expect(() => assertUrlStructure('http://user:pass@x.com/a')).toThrow(SsrfError)
    expect(() => assertUrlStructure('http://localhost/a')).toThrow(SsrfError)
    expect(() => assertUrlStructure('http://foo.localhost/a')).toThrow(SsrfError)
    expect(() => assertUrlStructure('http://localhost.localdomain/a')).toThrow(SsrfError)
  })
  it('accepts a normal URL', () => {
    expect(assertUrlStructure('https://example.com/a').hostname).toBe('example.com')
  })
})

describe('assertSafeUrl (DNS)', () => {
  it('rejects a host resolving to a private address', async () => {
    await expect(assertSafeUrl('https://evil.test/a', fake({ 'evil.test': ['10.0.0.5'] }))).rejects.toThrow(SsrfError)
  })
  it('rejects when ANY resolved address is non-public', async () => {
    await expect(assertSafeUrl('https://mixed.test/a', fake({ 'mixed.test': ['8.8.8.8', '192.168.0.1'] }))).rejects.toThrow(SsrfError)
  })
  it('accepts a host resolving only to public addresses', async () => {
    const url = await assertSafeUrl('https://ok.test/a', fake({ 'ok.test': ['93.184.216.34'] }))
    expect(url.hostname).toBe('ok.test')
  })
  it('validates IP-literal hosts directly (loopback rejected)', async () => {
    await expect(assertSafeUrl('http://127.0.0.1/a', fake({}))).rejects.toThrow(SsrfError)
    const url = await assertSafeUrl('http://8.8.8.8/a', fake({}))
    expect(url.hostname).toBe('8.8.8.8')
  })
})
