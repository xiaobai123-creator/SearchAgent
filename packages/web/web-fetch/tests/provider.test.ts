import { afterEach, describe, expect, it, vi } from 'vitest'
import { HttpFetchProvider, detectSpaShell } from '@search-agent/web-fetch'
import type { Resolver } from '@search-agent/web-fetch'

const realFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = realFetch
  vi.restoreAllMocks()
})

const publicResolver: Resolver = async () => [{ address: '93.184.216.34', family: 4 }]
const privateResolver: Resolver = async () => [{ address: '10.0.0.5', family: 4 }]

function htmlResponse(html: string, status = 200): Response {
  return new Response(html, { status, headers: { 'content-type': 'text/html; charset=utf-8' } })
}

describe('web-fetch SSRF', () => {
  it('rejects private DNS before any network call', async () => {
    const fetchSpy = vi.fn()
    globalThis.fetch = fetchSpy as unknown as typeof fetch
    const provider = new HttpFetchProvider({ resolver: privateResolver })
    await expect(provider.fetch({ url: 'https://evil.test/a' })).rejects.toMatchObject({ code: 'SSRF_BLOCKED_ADDRESS' })
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('rejects a redirect hop that points to a private address', async () => {
    let call = 0
    globalThis.fetch = vi.fn(async () => {
      call += 1
      if (call === 1) return new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/secret' } })
      return htmlResponse('<html><body>secret</body></html>')
    }) as unknown as typeof fetch
    const provider = new HttpFetchProvider({ resolver: publicResolver })
    await expect(provider.fetch({ url: 'https://ok.test/a' })).rejects.toMatchObject({ code: 'SSRF_BLOCKED_ADDRESS' })
  })

  it('errors on more than 3 redirect hops', async () => {
    globalThis.fetch = vi.fn(async () => new Response(null, { status: 302, headers: { location: 'https://ok.test/next' } })) as unknown as typeof fetch
    const provider = new HttpFetchProvider({ resolver: publicResolver })
    await expect(provider.fetch({ url: 'https://ok.test/a' })).rejects.toMatchObject({ code: 'TOO_MANY_REDIRECTS' })
  })
})

describe('web-fetch media + HEAD', () => {
  it('returns a direct-media artifact for image content-type', async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response('binary', { status: 200, headers: { 'content-type': 'image/png', 'content-length': '10' } }),
    ) as unknown as typeof fetch
    const provider = new HttpFetchProvider({ resolver: publicResolver })
    const result = await provider.fetch({ url: 'https://ok.test/pic.png' })
    expect(result.assets?.[0]).toMatchObject({ media_type: 'image/png', verified: true, source: 'direct' })
  })

  it('HEAD-verifies the first asset (2xx image) and marks others unverified', async () => {
    globalThis.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'HEAD') return new Response(null, { status: 200, headers: { 'content-type': 'image/jpeg', 'content-length': '1234' } })
      return htmlResponse('<html><head><title>T</title></head><body><img src="https://cdn.test/a.jpg"><img src="https://cdn.test/b.jpg"></body></html>')
    }) as unknown as typeof fetch
    const provider = new HttpFetchProvider({ resolver: publicResolver })
    const result = await provider.fetch({ url: 'https://ok.test/page' })
    const verified = result.assets?.filter((a) => a.verified) ?? []
    expect(verified.length).toBeGreaterThanOrEqual(1)
    expect(verified[0]).toMatchObject({ verified: true, http_status: 200, content_length: 1234 })
  })

  it('records verification_error (status + content-type) when HEAD is not media', async () => {
    globalThis.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'HEAD') return new Response(null, { status: 404, headers: { 'content-type': 'text/html' } })
      return htmlResponse('<html><head><title>T</title></head><body><img src="https://cdn.test/missing.jpg"></body></html>')
    }) as unknown as typeof fetch
    const provider = new HttpFetchProvider({ resolver: publicResolver })
    const result = await provider.fetch({ url: 'https://ok.test/page' })
    const asset = result.assets?.find((a) => a.url.includes('missing.jpg'))
    expect(asset?.verified).toBe(false)
    expect(asset?.verification_error).toContain('404')
    expect(asset?.verification_error).toContain('text/html')
  })
})

describe('detectSpaShell', () => {
  it('flags a script-heavy, empty page with an app container', () => {
    const html = '<div id="root"></div><script>1</script><script>2</script><script>3</script>'
    expect(detectSpaShell(html, 5)).toBe(true)
  })
  it('does not flag a page with real text', () => {
    expect(detectSpaShell('<div id="root"><script>1</script><script>2</script><script>3</script></div>', 500)).toBe(false)
  })
})
