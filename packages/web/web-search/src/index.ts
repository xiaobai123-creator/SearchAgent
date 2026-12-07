/**
 * Tavily-backed search provider for the `ctx.web` seam.
 *
 * Calls the Tavily REST search API and normalizes hits to `WebSearchSource`.
 * `available()` checks the key locally (no network) so the multi-provider
 * fan-out can skip it when `TAVILY_API_KEY` is absent. Registered on
 * `ctx.web` by `apply()`.
 *
 * @module @search-agent/web-search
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

/** Tavily REST endpoint. */
export const TAVILY_ENDPOINT = 'https://api.tavily.com/search'
/** Tavily request timeout, ms. */
export const TAVILY_TIMEOUT_MS = 15_000

/** Wire response shape we rely on. */
interface TavilyResponse {
  results?: Array<{
    title?: string
    url?: string
    content?: string
    published_date?: string
    score?: number
  }>
}

/** Default number of results requested per query. */
const DEFAULT_MAX_RESULTS = 8

/** Map a Tavily HTTP status to an error_type (per old project). */
export function tavilyErrorType(status: number): string {
  if (status === 401 || status === 403) return 'auth'
  if (status === 432 || status === 433) return 'quota'
  if (status === 400 || status === 422) return 'request'
  if (status === 429) return 'rate_limited'
  if (status >= 500) return 'server'
  return 'request'
}

/** Whether a Tavily failure is retryable: 429 only (its 5xx are NOT retried). */
function isTavilyRetryable(error: unknown): boolean {
  if (error instanceof TavilyHttpError) return error.status === 429
  return error instanceof NetworkError
}

/** Internal typed error carrying the HTTP status. */
class TavilyHttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
  }
}

/** Tavily search provider. */
export class TavilySearchProvider implements WebSearchProvider {
  readonly id = 'tavily'
  private readonly apiKey: string | undefined
  private readonly enabled: boolean

  constructor(options?: { apiKey?: string; enabled?: boolean }) {
    this.apiKey = options?.apiKey ?? optionalEnv('TAVILY_API_KEY')
    this.enabled = options?.enabled ?? (optionalEnv('TAVILY_ENABLED') ?? 'true') !== 'false'
  }

  /** Local readiness (no network): disabled flag first, then key presence. */
  availability(): ProviderAvailability {
    if (!this.enabled) return { ready: false, reason: 'disabled_by_config' }
    if (this.apiKey === undefined || this.apiKey === '') return { ready: false, reason: 'missing_api_key' }
    return { ready: true }
  }

  async search(request: WebSearchRequest, signal?: AbortSignal): Promise<ProviderSearchOutcome> {
    const apiKey = this.apiKey
    if (!apiKey) return { status: 'error', sources: [], error: 'TAVILY_API_KEY 未设置', error_type: 'auth' }
    const maxResults = request.maxResults ?? DEFAULT_MAX_RESULTS

    try {
      const json = await retryOnce(
        async () => {
          const controller = new AbortController()
          const timer = setTimeout(() => controller.abort(), TAVILY_TIMEOUT_MS)
          const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal
          try {
            const response = await fetch(TAVILY_ENDPOINT, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
              body: JSON.stringify({
                query: request.query,
                max_results: maxResults,
                search_depth: 'basic',
                include_answer: false,
                include_raw_content: false,
                include_published_date: true,
              }),
              signal: combined,
            })
            if (!response.ok) {
              const detail = await response.text().catch(() => '')
              throw new TavilyHttpError(response.status, `Tavily ${response.status}: ${detail.slice(0, 300)}`)
            }
            return (await response.json()) as TavilyResponse
          } catch (error) {
            if (error instanceof TavilyHttpError) throw error
            // Network / timeout: retryable.
            throw new NetworkError(error)
          } finally {
            clearTimeout(timer)
          }
        },
        isTavilyRetryable,
      )

      const results = json.results ?? []
      const sources: WebSearchSource[] = results
        .filter((item): item is { title?: string; url: string; content?: string; published_date?: string } =>
          typeof item.url === 'string' && item.url.length > 0)
        .map((item) => ({
          url: item.url,
          provider: this.id,
          ...(item.title ? { title: item.title } : {}),
          ...(item.content ? { snippet: truncateSnippet(item.content) } : {}),
          ...(item.published_date ? { published: item.published_date } : {}),
        }))
      return { status: sources.length > 0 ? 'success' : 'empty', sources }
    } catch (error) {
      if (error instanceof TavilyHttpError) {
        return { status: 'error', sources: [], error: error.message, error_type: tavilyErrorType(error.status) }
      }
      if (error instanceof NetworkError) {
        return { status: 'error', sources: [], error: String(error.message), error_type: 'network' }
      }
      return { status: 'error', sources: [], error: String(error), error_type: 'network' }
    }
  }
}

/** Marker for network/timeout failures (retryable). */
class NetworkError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause))
  }
}

/** Cordis plugin name. */
export const name = 'web-search'
/** The seam this provider registers into. */
export const inject = ['web']

/**
 * Register the Tavily search provider on `ctx.web`.
 *
 * @param ctx - The plugin context; must have `ctx.web`.
 */
export function apply(ctx: Context): void {
  ctx.web.registerSearchProvider(new TavilySearchProvider())
}

export default apply
