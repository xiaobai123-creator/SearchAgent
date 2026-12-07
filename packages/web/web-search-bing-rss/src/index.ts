/**
 * Bing RSS search provider for the ctx.web seam.
 *
 * GET https://cn.bing.com/search?q=<quote_plus(query)>&format=rss, browser UA,
 * no key, 8s timeout. Parses each item's title/link/description/pubDate. Only
 * timeout/429/5xx/network retries once.
 *
 * @module @search-agent/web-search-bing-rss
 */

import type { Context } from 'cordis'
import type {} from '@search-agent/web'
import type {
  ProviderSearchOutcome,
  WebSearchProvider,
  WebSearchRequest,
  WebSearchSource,
} from '@search-agent/web'
import { retryOnce } from '@search-agent/web'
import { USER_AGENT, truncateSnippet } from '@search-agent/core-contracts'

/** Bing RSS endpoint base. */
export const BING_RSS_ENDPOINT = 'https://cn.bing.com/search'
/** Request timeout, ms. */
export const BING_TIMEOUT_MS = 8_000

/** Decode the five predefined XML entities plus numeric refs. */
function decodeXml(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, '&')
}

/** Strip HTML tags and collapse whitespace to plain text. */
export function stripHtml(html: string): string {
  return decodeXml(html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim()
}

/** Extract the inner text of the first tag (CDATA-aware). */
function tagText(xml: string, tag: string): string | undefined {
  const re = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i')
  const match = re.exec(xml)
  if (!match) return undefined
  let value = match[1] ?? ''
  const cdata = /^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/.exec(value)
  if (cdata) value = cdata[1] ?? ''
  return value.trim()
}

/** Parse an RSS document into normalized sources (pure; unit-testable). */
export function parseBingRss(xml: string, maxResults: number): WebSearchSource[] {
  const sources: WebSearchSource[] = []
  const itemRe = /<item\b[\s\S]*?<\/item>/gi
  let match: RegExpExecArray | null
  while ((match = itemRe.exec(xml)) !== null && sources.length < maxResults) {
    const block = match[0]
    const title = tagText(block, 'title')
    const link = tagText(block, 'link')
    if (!title || !link) continue
    const description = tagText(block, 'description')
    const pubDate = tagText(block, 'pubDate')
    sources.push({
      url: decodeXml(link),
      provider: 'bing',
      title: decodeXml(title),
      ...(description ? { snippet: truncateSnippet(stripHtml(description)) } : {}),
      ...(pubDate ? { published: decodeXml(pubDate) } : {}),
    })
  }
  return sources
}

class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
  }
}
class NetworkError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause))
  }
}

function isRetryable(error: unknown): boolean {
  if (error instanceof HttpError) return error.status === 429 || error.status >= 500
  return error instanceof NetworkError
}

/** Bing RSS provider. */
export class BingRssProvider implements WebSearchProvider {
  readonly id = 'bing-rss'

  availability(): { ready: true } {
    return { ready: true }
  }

  async search(request: WebSearchRequest, signal?: AbortSignal): Promise<ProviderSearchOutcome> {
    const maxResults = request.maxResults ?? 8
    const url = `${BING_RSS_ENDPOINT}?q=${encodeURIComponent(request.query)}&format=rss`
    try {
      const xml = await retryOnce(async () => {
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), BING_TIMEOUT_MS)
        const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal
        try {
          const response = await fetch(url, {
            headers: {
              'User-Agent': USER_AGENT,
              Accept: 'application/rss+xml,application/xml,text/xml;q=0.9,*/*;q=0.5',
            },
            signal: combined,
          })
          if (!response.ok) throw new HttpError(response.status, `Bing RSS ${response.status}`)
          return await response.text()
        } catch (error) {
          if (error instanceof HttpError) throw error
          throw new NetworkError(error)
        } finally {
          clearTimeout(timer)
        }
      }, isRetryable)

      const sources = parseBingRss(xml, maxResults)
      return { status: sources.length > 0 ? 'success' : 'empty', sources }
    } catch (error) {
      if (error instanceof HttpError) {
        const type = error.status === 429 ? 'rate_limited' : error.status >= 500 ? 'server' : 'request'
        return { status: 'error', sources: [], error: error.message, error_type: type }
      }
      return { status: 'error', sources: [], error: String(error instanceof Error ? error.message : error), error_type: 'network' }
    }
  }
}

/** Cordis plugin name. */
export const name = 'web-search-bing-rss'
/** The seam this provider registers into. */
export const inject = ['web']

export function apply(ctx: Context): void {
  ctx.web.registerSearchProvider(new BingRssProvider())
}

export default apply
