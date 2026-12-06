import { describe, expect, it } from 'vitest'
import { extractArticle } from '@search-agent/web-fetch'

const FIXTURE_HTML = `<!doctype html>
<html>
  <head>
    <title>Fixture Article Title</title>
    <style>.hidden { display: none; }</style>
    <script>console.log('should not appear')</script>
  </head>
  <body>
    <nav><a href="/">Home</a> <a href="/about">About</a></nav>
    <article>
      <h1>Fixture Article Title</h1>
      <p>This is the first paragraph of the actual article body.</p>
      <p>This is the second paragraph with more real content to read.</p>
    </article>
    <footer>Copyright footer text that is not article content.</footer>
  </body>
</html>`

describe('extractArticle', () => {
  it('extracts the article title and body text', () => {
    const result = extractArticle(FIXTURE_HTML, 'https://example.com/article')
    expect(result.title).toContain('Fixture Article Title')
    expect(result.text).toContain('first paragraph of the actual article body')
    expect(result.text).toContain('second paragraph')
  })

  it('drops script and style content', () => {
    const result = extractArticle(FIXTURE_HTML, 'https://example.com/article')
    expect(result.text).not.toContain('should not appear')
    expect(result.text).not.toContain('display: none')
  })

  it('falls back to body text when readability finds no article', () => {
    const result = extractArticle('<html><body><div>tiny</div></body></html>', 'https://example.com')
    // Either readability succeeds or the fallback path always yields some text.
    expect(result.text.length).toBeGreaterThan(0)
  })
})
