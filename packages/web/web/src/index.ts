/**
 * Web access capability seam (`ctx.web`).
 *
 * Search is multi-provider by contract: `ctx.web.search(request)` calls every
 * registered search provider concurrently, then normalizes and de-duplicates
 * the merged sources. A single registered provider degrades naturally to one
 * call. A provider that is missing a key or fails is skipped and its error is
 * isolated, so one broken source never fails the whole search. Fetch resolves
 * the single registered fetch backend by id.
 *
 * Providers register here (`registerSearchProvider` / `registerFetchProvider`)
 * and never import each other; consumers (`tool-web`) use the service and never
 * import a provider.
 *
 * @module @search-agent/web
 */

import { Context, Service } from 'cordis'
import { AgentError } from '@search-agent/core-contracts'

/** One search hit, normalized across providers. */
export interface WebSearchSource {
  readonly url: string
  readonly title?: string
  /** Short excerpt suited to display/prompt. */
  readonly snippet?: string
  /** Provider id that returned this source. */
  readonly provider: string
}

/** One search request (shared across providers). */
export interface WebSearchRequest {
  readonly query: string
  /** Upper bound on merged sources; each provider is asked for at most this many. */
  readonly maxResults?: number
  /** Cooperative cancellation. */
  readonly signal?: AbortSignal
}

/** A provider that was skipped for readiness or failed during a fan-out. */
export interface WebProviderFailure {
  readonly provider: string
  readonly reason: string
}

/** Merged, normalized search result. */
export interface WebSearchResult {
  /** The query that produced these sources. */
  readonly query: string
  /** De-duplicated, possibly merged sources from all providers that answered. */
  readonly sources: readonly WebSearchSource[]
  /** Provider-level failures that were isolated (did not fail the search). */
  readonly failures: readonly WebProviderFailure[]
}

/** One search backend. Registered with `registerSearchProvider`. */
export interface WebSearchProvider {
  /** Stable id, unique within search providers (for example `tavily`). */
  readonly id: string
  /**
   * Cheap local readiness check that must not make network calls; return false
   * when the provider's key/config is absent so the fan-out skips it.
   */
  available(): boolean
  /** Run one search; honor `signal` for cancellation. */
  search(request: WebSearchRequest): Promise<readonly WebSearchSource[]>
}

/** Allow a forward-compatible policy payload without importing a type from a provider. */
export type JsonLike = unknown

/** What one fetch backend is asked to retrieve. */
export interface WebFetchRequest {
  readonly url: string
  /**
   * Reserved for M2: per-request policy (for example SSRF allow/deny rules).
   * M1 ignores it and performs a plain static fetch.
   */
  readonly policy?: JsonLike
  /** Cooperative cancellation. */
  readonly signal?: AbortSignal
}

/** Decoded fetch body, discriminated by content kind. */
export type WebFetchBody =
  | { readonly kind: 'html'; readonly content: string }
  | { readonly kind: 'text'; readonly content: string }

/** Normalized fetch outcome. A non-2xx response is still a result, not an error. */
export interface WebFetchResult {
  /** Final URL after redirects. */
  readonly url: string
  /** HTTP status code. */
  readonly statusCode: number
  /** Decoded body. */
  readonly body: WebFetchBody
  /** Article/section title when extraction found one. */
  readonly title?: string
  /** True when the provider capped the body. */
  readonly truncated: boolean
}

/** One fetch backend. Registered with `registerFetchProvider`. */
export interface WebFetchProvider {
  /** Stable id, unique within fetch providers (for example `http-static`). */
  readonly id: string
  /** Cheap local readiness check (no network). */
  available(): boolean
  /** Retrieve one URL; honor `signal` for cancellation. */
  fetch(request: WebFetchRequest): Promise<WebFetchResult>
}

/** Typed web failure. */
export class WebError extends AgentError {}

declare module 'cordis' {
  interface Context {
    web: WebRuntime
  }
}

/** Strip a URL to a dedup key: lowercased host + path, ignoring scheme and trailing slash. */
function dedupeKey(url: string): string {
  try {
    const parsed = new URL(url)
    const path = parsed.pathname.replace(/\/+$/, '')
    return `${parsed.host.toLowerCase()}${path}`
  } catch {
    return url.trim().toLowerCase()
  }
}

/**
 * The web service: search-provider fan-out and single fetch-backend selection.
 */
export class WebRuntime extends Service {
  private readonly searchProviders = new Map<string, WebSearchProvider>()
  private readonly fetchProviders = new Map<string, WebFetchProvider>()

  constructor(ctx: Context) {
    super(ctx, 'web')
  }

  /**
   * Register a search provider.
   *
   * @param provider - The provider implementation.
   * @returns A disposer that removes it.
   * @throws WebError `DUPLICATE_PROVIDER` when the id already exists.
   */
  registerSearchProvider(provider: WebSearchProvider): () => void {
    if (this.searchProviders.has(provider.id)) {
      throw new WebError('DUPLICATE_PROVIDER', `搜索 Provider "${provider.id}" 已注册。`)
    }
    this.searchProviders.set(provider.id, provider)
    return () => {
      this.searchProviders.delete(provider.id)
    }
  }

  /**
   * Register a fetch provider.
   *
   * @param provider - The provider implementation.
   * @returns A disposer that removes it.
   * @throws WebError `DUPLICATE_PROVIDER` when the id already exists.
   */
  registerFetchProvider(provider: WebFetchProvider): () => void {
    if (this.fetchProviders.has(provider.id)) {
      throw new WebError('DUPLICATE_PROVIDER', `抓取 Provider "${provider.id}" 已注册。`)
    }
    this.fetchProviders.set(provider.id, provider)
    return () => {
      this.fetchProviders.delete(provider.id)
    }
  }

  /** Registered search provider ids, in registration order. */
  listSearchProviders(): readonly string[] {
    return [...this.searchProviders.keys()]
  }

  /** Registered fetch provider ids, in registration order. */
  listFetchProviders(): readonly string[] {
    return [...this.fetchProviders.keys()]
  }

  /**
   * Run a search across every available provider concurrently, then merge.
   * Providers answering false from `available()` are skipped. A provider that
   * throws is recorded in `failures` and does not fail the whole search.
   *
   * @param request - Query, optional cap, and cancellation.
   * @returns Merged, de-duplicated sources plus isolated provider failures.
   * @throws WebError `NO_SEARCH_PROVIDER` when no provider is available.
   */
  async search(request: WebSearchRequest): Promise<WebSearchResult> {
    const usable = [...this.searchProviders.values()].filter((provider) => provider.available())
    if (usable.length === 0) {
      throw new WebError('NO_SEARCH_PROVIDER', '没有可用的搜索 Provider。请检查 TAVILY_API_KEY 等配置。')
    }

    const failures: WebProviderFailure[] = []
    const perProvider = await Promise.all(
      usable.map(async (provider) => {
        try {
          return await provider.search(request)
        } catch (error) {
          failures.push({
            provider: provider.id,
            reason: error instanceof Error ? error.message : String(error),
          })
          return [] as readonly WebSearchSource[]
        }
      }),
    )

    // Merge and de-duplicate by normalized URL. First provider to return a URL
    // wins its title/snippet; later duplicates are dropped.
    const seen = new Map<string, WebSearchSource>()
    for (const source of perProvider.flat()) {
      const key = dedupeKey(source.url)
      if (!seen.has(key)) {
        seen.set(key, source)
      }
    }

    let sources = [...seen.values()]
    if (request.maxResults !== undefined) {
      sources = sources.slice(0, request.maxResults)
    }

    return { query: request.query, sources, failures }
  }

  /**
   * Fetch one URL through the sole registered fetch provider.
   *
   * @param request - URL, reserved policy, and cancellation.
   * @returns The normalized fetch result.
   * @throws WebError `NO_FETCH_PROVIDER` when none is registered/available.
   */
  async fetch(request: WebFetchRequest): Promise<WebFetchResult> {
    const usable = [...this.fetchProviders.values()].filter((provider) => provider.available())
    if (usable.length === 0) {
      throw new WebError('NO_FETCH_PROVIDER', '没有可用的抓取 Provider。')
    }
    if (usable.length > 1) {
      throw new WebError('AMBIGUOUS_FETCH_PROVIDER', '存在多个抓取 Provider，M1 仅支持单后端。')
    }
    return usable[0]!.fetch(request)
  }
}

export default WebRuntime
