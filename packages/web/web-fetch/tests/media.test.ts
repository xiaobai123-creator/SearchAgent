import { describe, expect, it } from 'vitest'
import { extractMediaAssets, mediaTypeFor, MAX_ASSETS } from '@search-agent/web-fetch'

const HTML = `<!doctype html><html><head>
  <title>Page Title</title>
  <meta property="og:image" content="/og.png">
  <meta name="twitter:image" content="https://cdn.test/tw.jpg">
  <meta property="og:video" content="https://cdn.test/v.mp4">
  <script type="application/ld+json">
  {"@type":"NewsArticle","image":{"@type":"ImageObject","contentUrl":"https://cdn.test/ld.jpg","name":"LD caption"},
   "video":{"@type":"VideoObject","contentUrl":"https://cdn.test/ld.mp4","name":"LD video"}}
  </script>
</head><body>
  <img src="/a.gif" alt="A gif">
  <img data-src="relative/b.webp" title="B webp">
  <img data-original="https://cdn.test/c.avif">
  <video src="/movie.webm"></video>
</body></html>`

describe('extractMediaAssets', () => {
  it('extracts from img/video/meta/jsonld and resolves relative URLs', () => {
    const assets = extractMediaAssets(HTML, 'https://site.test/page/')
    const urls = assets.map((a) => a.url)
    expect(urls).toContain('https://site.test/a.gif')
    expect(urls).toContain('https://site.test/page/relative/b.webp')
    expect(urls).toContain('https://site.test/og.png') // og:image resolved from root
    expect(urls).toContain('https://cdn.test/tw.jpg')
    expect(urls).toContain('https://cdn.test/v.mp4')
    expect(urls).toContain('https://cdn.test/ld.jpg') // JSON-LD image
    expect(urls).toContain('https://cdn.test/ld.mp4') // JSON-LD video
    expect(urls).toContain('https://site.test/movie.webm')
  })

  it('maps media_type by extension and defaults by kind', () => {
    expect(mediaTypeFor('https://x/a.GIF', 'image')).toBe('image/gif')
    expect(mediaTypeFor('https://x/a.webp', 'image')).toBe('image/webp')
    expect(mediaTypeFor('https://x/a.mp4', 'video')).toBe('video/mp4')
    expect(mediaTypeFor('https://x/noext', 'video')).toBe('video/mp4')
  })

  it('dedupes by normalized URL and strips fragments', () => {
    const html = '<img src="https://x/a.png#frag"><img src="https://x/a.png">'
    const assets = extractMediaAssets(html, 'https://x/')
    expect(assets.filter((a) => a.url.includes('a.png'))).toHaveLength(1)
    expect(assets[0]!.url).not.toContain('#')
  })

  it('caps at MAX_ASSETS', () => {
    const many = Array.from({ length: 40 }, (_, i) => `<img src="https://x/${i}.png">`).join('')
    expect(extractMediaAssets(`<html><body>${many}</body></html>`, 'https://x/')).toHaveLength(MAX_ASSETS)
  })
})
