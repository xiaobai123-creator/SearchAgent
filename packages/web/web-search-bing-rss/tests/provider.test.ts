import { afterEach, describe, expect, it, vi } from 'vitest'
import { BingRssProvider, parseBingRss } from '@search-agent/web-search-bing-rss'

const realFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = realFetch
  vi.restoreAllMocks()
})

const RSS = `<rss xmlns:dc="http://purl.org/dc/elements/1.1/"><channel>
<item><title>First &amp; best</title><link>https://b/1</link><description><![CDATA[<p>Hello <b>world</b></p>]]></description><pubDate>Mon, 01 Dec 2025 00:00:00 GMT</pubDate></item>
<item><title>No link item</title><description>skip me</description></item>
<item><title>Third</title><link>https://b/3</link><description>${'y'.repeat(300)}</description></item>
</channel></rss>`

describe('parseBingRss', () => {
  it('parses title/link/description/pubDate, drops missing link, strips HTML, truncates snippet', () => {
    const sources = parseBingRss(RSS, 10)
    expect(sources.map((s) => s.url)).toEqual(['https://b/1', 'https://b/3'])
    expect(sources[0]!.title).toBe('First & best')
    expect(sources[0]!.snippet).toBe('Hello world')
    expect(sources[0]!.published).toContain('2025')
    expect(sources[1]!.snippet!.length).toBe(200)
    expect(sources.every((s) => s.provider === 'bing')).toBe(true)
  })

  it('stops at max_results', () => {
    expect(parseBingRss(RSS, 1)).toHaveLength(1)
  })
})

describe('BingRssProvider', () => {
  it('reports success with parsed sources', async () => {
    globalThis.fetch = vi.fn(async () => new Response(RSS, { status: 200 })) as unknown as typeof fetch
    const outcome = await new BingRssProvider().search({ query: 'q' })
    expect(outcome.status).toBe('success')
    expect(outcome.sources).toHaveLength(2)
  })

  it('reports error (no retry on 404) with error_type request', async () => {
    let call = 0
    globalThis.fetch = vi.fn(async () => {
      call += 1
      return new Response('nope', { status: 404 })
    }) as unknown as typeof fetch
    const outcome = await new BingRssProvider().search({ query: 'q' })
    expect(call).toBe(1)
    expect(outcome).toMatchObject({ status: 'error', error_type: 'request' })
  })
})
