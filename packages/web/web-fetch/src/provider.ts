/**
 * Static HTTP(S) fetch provider: SSRF-guarded fetch + article/media extraction.
 *
 * @module @search-agent/web-fetch/provider
 */

import type { MediaAsset, WebFetchProvider, WebFetchRequest, WebFetchResult } from '@search-agent/web'
import { WebError } from '@search-agent/web'
import { USER_AGENT } from '@search-agent/core-contracts'
import { extractArticle } from './extract.ts'
import { extractMediaAssets, MAX_AUTO_VERIFIED_ASSETS } from './media.ts'
import { assertSafeUrl, defaultResolver, SsrfError } from './ssrf.ts'
import type { Resolver } from './ssrf.ts'

/** Default per-request timeout in milliseconds. */
export const DEFAULT_TIMEOUT_MS = 15_000
/** HEAD verification timeout, ms. */
export const HEAD_TIMEOUT_MS = 4_000
/** Maximum redirect hops. */
export const MAX_REDIRECTS = 3
/** Max characters of extracted text returned to keep prompt size bounded. */
export const MAX_TEXT_CHARS = 200_000

function toWebError(error: unknown): WebError {
  if (error instanceof SsrfError) return new WebError(`SSRF_${error.code}`, error.message)
  return new WebError('FETCH_FAILED', error instanceof Error ? error.message : String(error))
}

/** Fetch a URL following redirects manually, SSRF-validating every hop. */
async function fetchGuarded(
  rawUrl: string,
  init: RequestInit,
  resolver: Resolver,
  signal: AbortSignal,
  method: string,
): Promise<{ response: Response; finalUrl: string }> {
  let current = rawUrl
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    await assertSafeUrl(current, resolver)
    const response = await fetch(current, { ...init, method, redirect: 'manual', signal })
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location')
      if (!location) return { response, finalUrl: current }
      if (hop === MAX_REDIRECTS) throw new WebError('TOO_MANY_REDIRECTS', `重定向超过 ${MAX_REDIRECTS} 跳：${rawUrl}`)
      current = new URL(location, current).toString()
      continue
    }
    return { response, finalUrl: current }
  }
  throw new WebError('TOO_MANY_REDIRECTS', `重定向超过 ${MAX_REDIRECTS} 跳：${rawUrl}`)
}

/** Combine a caller signal with a fresh timeout signal. */
function withTimeout(signal: AbortSignal | undefined, ms: number): { signal: AbortSignal; done: () => void } {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), ms)
  const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal
  return { signal: combined, done: () => clearTimeout(timer) }
}

function isMediaType(contentType: string): boolean {
  return contentType.startsWith('image/') || contentType.startsWith('video/')
}

/** Detect a near-empty SPA shell. */
export function detectSpaShell(html: string, textLength: number): boolean {
  if (textLength >= 80) return false
  const scripts = html.match(/<script\b/gi)?.length ?? 0
  const scriptBytes = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].reduce(
    (sum, m) => sum + (m[1]?.length ?? 0),
    0,
  )
  const hasAppContainer = /(id|class)\s*=\s*["'][^"']*(root|app|__next|__nuxt|main-app|mount)[^"']*["']/i.test(html)
  return (scripts >= 3 || scriptBytes >= 2000) && hasAppContainer
}

/** HEAD-verify a media URL: 2xx + image/*|video/*. Never throws. */
async function verifyAsset(asset: MediaAsset, resolver: Resolver, signal: AbortSignal | undefined): Promise<MediaAsset> {
  const { signal: timed, done } = withTimeout(signal, HEAD_TIMEOUT_MS)
  try {
    const { response, finalUrl } = await fetchGuarded(
      asset.url,
      { headers: { 'User-Agent': USER_AGENT, Accept: 'image/*, video/*;q=0.9, */*;q=0.1' } },
      resolver,
      timed,
      'HEAD',
    )
    const contentType = response.headers.get('content-type') ?? ''
    const lengthHeader = response.headers.get('content-length')
    const ok = response.status >= 200 && response.status < 300 && isMediaType(contentType)
    if (ok) {
      return {
        ...asset,
        verified: true,
        final_url: finalUrl,
        http_status: response.status,
        ...(lengthHeader ? { content_length: Number(lengthHeader) } : {}),
      }
    }
    return {
      ...asset,
      verified: false,
      http_status: response.status,
      verification_error: `HTTP ${response.status}, content-type=${contentType || 'unknown'}`,
    }
  } catch (error) {
    const status = error instanceof WebError && error.code.startsWith('SSRF') ? 'blocked' : 'error'
    return {
      ...asset,
      verified: false,
      verification_error: `${status}: ${error instanceof Error ? error.message : String(error)}`,
    }
  } finally {
    done()
  }
}

/** Static fetch provider. */
export class HttpFetchProvider implements WebFetchProvider {
  readonly id = 'http-static'
  private readonly timeoutMs: number
  private readonly resolver: Resolver

  constructor(options?: { timeoutMs?: number; resolver?: Resolver }) {
    this.timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS
    this.resolver = options?.resolver ?? defaultResolver
  }

  available(): boolean {
    return true
  }

  async fetch(request: WebFetchRequest): Promise<WebFetchResult> {
    try {
      await assertSafeUrl(request.url, this.resolver)
    } catch (error) {
      throw toWebError(error)
    }

    const { signal, done } = withTimeout(request.signal, this.timeoutMs)
    try {
      const { response, finalUrl } = await fetchGuarded(
        request.url,
        {
          headers: {
            'User-Agent': USER_AGENT,
            Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,image/*,video/*;q=0.5,*/*;q=0.3',
          },
        },
        this.resolver,
        signal,
        'GET',
      )

      const contentType = response.headers.get('content-type') ?? ''
      if (isMediaType(contentType)) {
        const asset: MediaAsset = {
          url: finalUrl,
          media_type: contentType.split(';')[0]!.trim(),
          source: 'direct',
          verified: true,
          http_status: response.status,
          final_url: finalUrl,
          ...(response.headers.get('content-length')
            ? { content_length: Number(response.headers.get('content-length')) }
            : {}),
        }
        return {
          url: finalUrl,
          statusCode: response.status,
          body: { kind: 'text', content: `[direct media] ${asset.media_type} ${finalUrl}` },
          truncated: false,
          assets: [asset],
        }
      }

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

      const extracted = extractMediaAssets(html, finalUrl)
      const assets: MediaAsset[] = []
      for (let i = 0; i < extracted.length; i += 1) {
        assets.push(i < MAX_AUTO_VERIFIED_ASSETS ? await verifyAsset(extracted[i]!, this.resolver, request.signal) : extracted[i]!)
      }

      const spaShell = detectSpaShell(html, article.text.length)
      return {
        url: finalUrl,
        statusCode: response.status,
        body: { kind: 'text', content },
        ...(article.title ? { title: article.title } : {}),
        truncated,
        ...(assets.length > 0 ? { assets } : {}),
        ...(spaShell ? { spaShell: true } : {}),
      }
    } catch (error) {
      if (error instanceof SsrfError) throw toWebError(error)
      if (error instanceof WebError) throw error
      const aborted = signal.aborted
      throw new WebError(
        aborted ? 'FETCH_TIMEOUT' : 'FETCH_FAILED',
        aborted
          ? `抓取超时（>${this.timeoutMs}ms）：${request.url}`
          : `抓取失败：${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      )
    } finally {
      done()
    }
  }
}
