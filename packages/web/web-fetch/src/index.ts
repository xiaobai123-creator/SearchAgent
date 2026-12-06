/**
 * Static HTTP(S) fetch provider for the `ctx.web` seam.
 *
 * `fetch(url)` performs a GET with a 15s `AbortController` timeout, then
 * extracts the article text with `@mozilla/readability` over jsdom. Non-2xx
 * responses are returned as results (status is part of the resource state); a
 * network/timeout failure raises `WebError`. SSRF protection is intentionally
 * deferred to M2; `WebFetchRequest.policy` is the reserved seam for it.
 *
 * @module @search-agent/web-fetch
 */

import type { Context } from 'cordis'
import type {} from '@search-agent/web'
import type { WebFetchProvider, WebFetchRequest, WebFetchResult } from '@search-agent/web'
import { WebError } from '@search-agent/web'
import { extractArticle } from './extract.ts'

/** Default per-request timeout in milliseconds (M1 requirement: 15s). */
export const DEFAULT_TIMEOUT_MS = 15_000

/** Max characters of extracted text returned to keep prompt size bounded. */
export const MAX_TEXT_CHARS = 200_000

/** A descriptive User-Agent; not a browser disguise. */
const USER_AGENT = 'SearchAgent/0.1 (+https://github.com/xiaobai123-creator/SearchAgent)'

/** Static fetch provider. */
export class HttpFetchProvider implements WebFetchProvider {
  readonly id = 'http-static'
  private readonly timeoutMs: number

  constructor(options?: { timeoutMs?: number }) {
    this.timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS
  }

  available(): boolean {
    return true
  }

  async fetch(request: WebFetchRequest): Promise<WebFetchResult> {
    let parsed: URL
    try {
      parsed = new URL(request.url)
    } catch {
      throw new WebError('INVALID_URL', `无效的 URL：${request.url}`)
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new WebError('UNSUPPORTED_PROTOCOL', `仅支持 http/https，收到 ${parsed.protocol}`)
    }

    // Combine the caller's signal with our timeout signal so either can abort.
    const timeoutController = new AbortController()
    const timer = setTimeout(() => timeoutController.abort(), this.timeoutMs)
    const signal = request.signal
      ? AbortSignal.any([request.signal, timeoutController.signal])
      : timeoutController.signal

    let response: Response
    try {
      response = await fetch(parsed, {
        redirect: 'follow',
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5',
        },
        signal,
      })
    } catch (error) {
      const aborted = timeoutController.signal.aborted
      throw new WebError(
        aborted ? 'FETCH_TIMEOUT' : 'FETCH_FAILED',
        aborted
          ? `抓取超时（>${this.timeoutMs}ms）：${request.url}`
          : `抓取失败：${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      )
    } finally {
      clearTimeout(timer)
    }

    const contentType = response.headers.get('content-type') ?? ''
    const finalUrl = response.url || parsed.toString()
    const isHtml = contentType.includes('text/html') || contentType.includes('application/xhtml')

    if (!isHtml) {
      const raw = await response.text()
      const truncated = raw.length > MAX_TEXT_CHARS
      return {
        url: finalUrl,
        statusCode: response.status,
        body: { kind: 'text', content: truncated ? raw.slice(0, MAX_TEXT_CHARS) : raw },
        truncated,
      }
    }

    const html = await response.text()
    const article = extractArticle(html, finalUrl)
    const truncated = article.text.length > MAX_TEXT_CHARS
    const content = truncated ? article.text.slice(0, MAX_TEXT_CHARS) : article.text
    return {
      url: finalUrl,
      statusCode: response.status,
      body: { kind: 'text', content },
      ...(article.title ? { title: article.title } : {}),
      truncated,
    }
  }
}

/** Cordis plugin name. */
export const name = 'web-fetch'
/** The seam this provider registers into. */
export const inject = ['web']
/** Re-export extraction for tests. */
export { extractArticle } from './extract.ts'
export type { ExtractedArticle } from './extract.ts'

/**
 * Register the static fetch provider on `ctx.web`.
 *
 * @param ctx - The plugin context; must have `ctx.web`.
 */
export function apply(ctx: Context): void {
  ctx.web.registerFetchProvider(new HttpFetchProvider())
}

export default apply
