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
import type { WebSearchProvider, WebSearchRequest, WebSearchSource } from '@search-agent/web'
import { WebError } from '@search-agent/web'
import { optionalEnv, requireEnv } from '@search-agent/core-contracts'

/** Tavily REST endpoint. */
export const TAVILY_ENDPOINT = 'https://api.tavily.com/search'

/** Wire response shape we rely on. */
interface TavilyResponse {
  results?: Array<{
    title?: string
    url?: string
    content?: string
    score?: number
  }>
}

/** Default number of results requested per query. */
const DEFAULT_MAX_RESULTS = 8

/** Tavily search provider. */
export class TavilySearchProvider implements WebSearchProvider {
  readonly id = 'tavily'
  private readonly apiKey: string | undefined

  constructor(options?: { apiKey?: string }) {
    this.apiKey = options?.apiKey ?? optionalEnv('TAVILY_API_KEY')
  }

  /** Local readiness: true iff a key is configured. No network call. */
  available(): boolean {
    return this.apiKey !== undefined && this.apiKey !== ''
  }

  async search(request: WebSearchRequest): Promise<readonly WebSearchSource[]> {
    const apiKey = this.apiKey ?? requireEnv('TAVILY_API_KEY')
    const maxResults = request.maxResults ?? DEFAULT_MAX_RESULTS

    let response: Response
    try {
      response = await fetch(TAVILY_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          query: request.query,
          max_results: maxResults,
          search_depth: 'basic',
        }),
        ...(request.signal ? { signal: request.signal } : {}),
      })
    } catch (error) {
      throw new WebError(
        'TAVILY_REQUEST_FAILED',
        `调用 Tavily 搜索失败：${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      )
    }

    if (!response.ok) {
      const detail = await response.text().catch(() => '')
      throw new WebError('TAVILY_HTTP_ERROR', `Tavily 返回 ${response.status}：${detail.slice(0, 300)}`)
    }

    const json = (await response.json()) as TavilyResponse
    const results = json.results ?? []
    return results
      .filter((item): item is { title?: string; url: string; content?: string } => typeof item.url === 'string')
      .map((item) => ({
        url: item.url,
        provider: this.id,
        ...(item.title ? { title: item.title } : {}),
        ...(item.content ? { snippet: item.content } : {}),
      }))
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
