/**
 * DeepSeek Search API provider for the `ctx.web` seam.
 *
 * POST https://api.deepseek.com/v1/tools/search with `{ query, count,
 * need_content: false }`, 10s timeout. Maps HTTP status to an error_type and
 * retries once only on timeout/408/429/5xx/network. Ranks its own results by
 * `rerank_score` descending and truncates to max_results; never compares
 * rerank scores across providers.
 *
 * @module @search-agent/web-search-deepseek
 */

import type { Context } from 'cordis'
import type {} from '@search-agent/web'
import type {
  ProviderAvailability,
  ProviderSearchOutcome,
  WebSearchProvider,
  WebSearchRequest,
  WebSearchSource,
} from '@search-agent/web'
import { retryOnce } from '@search-agent/web'
import { optionalEnv, truncateSnippet } from '@search-agent/core-contracts'

/** Search endpoint. */
export const DEEPSEEK_SEARCH_ENDPOINT = 'https://api.deepseek.com/v1/tools/search'
/** Request timeout, ms. */
export const DEEPSEEK_SEARCH_TIMEOUT_MS = 10_000

/** One wire result. */
interface DeepSeekResult {
  title?: string
  url?: string
  snippet?: string
  summary?: string
  date?: string
  rerank_score?: number
  authority?: number
  site_name?: string
}

/** Map a DeepSeek HTTP status to an error_type (per old project). */
export function deepseekErrorType(status: number): string {
  if (status === 401) return 'auth'
  if (status === 402) return 'quota'
  if (status === 400 || status === 403 || status === 404 || status === 413) return 'request'
  if (status === 408) return 'timeout'
  if (status === 429) return 'rate_limited'
  if (status >= 500) return 'server'
  return 'request'
}

/** Whether a status is retryable (timeout/408/429/5xx). */
export function isDeepSeekRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500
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
class ParseError extends Error {}

function isRetryable(error: unknown): boolean {
  if (error instanceof HttpError) return isDeepSeekRetryableStatus(error.status)
  return error instanceof NetworkError
}

/** DeepSeek Search provider. */
export class DeepSeekSearchProvider implements WebSearchProvider {
  readonly id = 'deepseek-search'
  private readonly apiKey: string | undefined
  private readonly enabled: boolean

  constructor(options?: { apiKey?: string; enabled?: boolean }) {
    this.apiKey = options?.apiKey ?? optionalEnv('DEEPSEEK_API_KEY')
    this.enabled = options?.enabled ?? (optionalEnv('DEEPSEEK_SEARCH_ENABLED') ?? 'true') !== 'false'
  }

  availability(): ProviderAvailability {
    if (!this.enabled) return { ready: false, reason: 'disabled_by_config' }
    if (this.apiKey === undefined || this.apiKey === '') return { ready: false, reason: 'missing_api_key' }
    return { ready: true }
  }

  async search(request: WebSearchRequest, signal?: AbortSignal): Promise<ProviderSearchOutcome> {
    const apiKey = this.apiKey
    if (!apiKey) return { status: 'error', sources: [], error: 'DEEPSEEK_API_KEY 未设置', error_type: 'auth' }
    const count = request.maxResults ?? 10

    try {
      const json = await retryOnce(async () => {
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), DEEPSEEK_SEARCH_TIMEOUT_MS)
        const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal
        try {
          const response = await fetch(DEEPSEEK_SEARCH_ENDPOINT, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${apiKey}`,
              'Content-Type': 'application/json',
              Accept: 'application/json',
            },
            body: JSON.stringify({ query: request.query, count, need_content: false }),
            signal: combined,
          })
          if (!response.ok) {
            const detail = await response.text().catch(() => '')
            throw new HttpError(response.status, `DeepSeek Search ${response.status}: ${detail.slice(0, 300)}`)
          }
          const text = await response.text()
          try {
            return JSON.parse(text) as { results?: DeepSeekResult[] }
          } catch {
            throw new ParseError('DeepSeek Search 响应 JSON 解析失败')
          }
        } catch (error) {
          if (error instanceof HttpError || error instanceof ParseError) throw error
          throw new NetworkError(error)
        } finally {
          clearTimeout(timer)
        }
      }, isRetryable)

      const results = json.results ?? []
      const ranked = results
        .filter((item) => typeof item.url === 'string' && item.url.length > 0 && typeof item.title === 'string')
        .sort((a, b) => (b.rerank_score ?? 0) - (a.rerank_score ?? 0))
        .slice(0, count)

      const sources: WebSearchSource[] = ranked.map((item) => {
        const snippet = item.snippet && item.snippet.length > 0 ? item.snippet : item.summary ?? ''
        return {
          url: item.url!,
          provider: this.id,
          ...(item.title ? { title: item.title } : {}),
          ...(snippet ? { snippet: truncateSnippet(snippet) } : {}),
          ...(item.date ? { published: item.date } : {}),
        }
      })
      return { status: sources.length > 0 ? 'success' : 'empty', sources }
    } catch (error) {
      if (error instanceof HttpError) {
        return { status: 'error', sources: [], error: error.message, error_type: deepseekErrorType(error.status) }
      }
      if (error instanceof ParseError) {
        return { status: 'error', sources: [], error: error.message, error_type: 'parse' }
      }
      return { status: 'error', sources: [], error: String(error instanceof Error ? error.message : error), error_type: 'network' }
    }
  }
}

/** Cordis plugin name. */
export const name = 'web-search-deepseek'
/** The seam this provider registers into. */
export const inject = ['web']

export function apply(ctx: Context): void {
  ctx.web.registerSearchProvider(new DeepSeekSearchProvider())
}

export default apply
