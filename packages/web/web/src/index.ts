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
import { AgentError, normalizeUrl } from '@search-agent/core-contracts'

/** One search hit, normalized across providers. */
export interface WebSearchSource {
  readonly url: string
  readonly title?: string
  /** Short excerpt suited to display/prompt. */
  readonly snippet?: string
  /** Provider id that first returned this source. */
  readonly provider: string
  /** All provider ids that returned this (normalized) URL. */
  readonly brands?: readonly string[]
  /** Publication date as a provider-supplied string, when available. */
  readonly published?: string
}

/** One search request (shared across providers). */
export interface WebSearchRequest {
  readonly query: string
  /** Upper bound on merged sources; each provider is asked for at most this many. */
  readonly maxResults?: number
  /** Cooperative cancellation. */
  readonly signal?: AbortSignal
}

/** A search provider's readiness: ready, or not with a machine-readable reason. */
export type ProviderAvailability =
  | { readonly ready: true }
  | { readonly ready: false; readonly reason: 'missing_api_key' | 'disabled_by_config' }

/** Structured result of one provider's search attempt (this provider only). */
export interface ProviderSearchOutcome {
  readonly status: 'success' | 'empty' | 'error'
  readonly sources: readonly WebSearchSource[]
  /** Present when status is 'error'. */
  readonly error?: string
  /** Machine-routable error class when status is 'error'. */
  readonly error_type?: string
}

/** Per-provider status reported after a fan-out. */
export interface ProviderStatus {
  readonly id: string
  readonly state: 'success' | 'empty' | 'error' | 'disabled'
  /** Sources contributed (0 for empty/error/disabled). */
  readonly count: number
  /** Present when state is 'error'. */
  readonly error?: string
  /** Present when state is 'error'. */
  readonly error_type?: string
  /** Present when state is 'disabled'. */
  readonly reason?: 'missing_api_key' | 'disabled_by_config'
}

/** Merged, normalized search result. */
export interface WebSearchResult {
  /** The query that produced these sources. */
  readonly query: string
  /** De-duplicated, possibly merged sources from all providers that answered. */
  readonly sources: readonly WebSearchSource[]
  /** Per-provider four-state status (success/empty/error/disabled). */
  readonly providers: readonly ProviderStatus[]
}

/** One search backend. Registered with `registerSearchProvider`. */
export interface WebSearchProvider {
  /** Stable id, unique within search providers (for example `tavily`). */
  readonly id: string
  /**
   * Cheap local readiness check that must not make network calls. Reports
   * whether the provider is ready and, if not, why (missing key or disabled).
   */
  availability(): ProviderAvailability
  /**
   * Run one search; honor `signal` for cancellation. Returns a structured
   * outcome so the seam can distinguish success-with-results, success-empty,
   * and error (with an error class).
   */
  search(request: WebSearchRequest, signal?: AbortSignal): Promise<ProviderSearchOutcome>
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
  /** Extracted media assets (DOM + JSON-LD), de-duplicated and capped. */
  readonly assets?: readonly MediaAsset[]
  /** True when the page looks like an empty SPA shell (little text, script-heavy, app container). */
  readonly spaShell?: boolean
}

/** One extracted media asset and (optionally) its HEAD verification. */
export interface MediaAsset {
  readonly url: string
  readonly media_type: string
  /** Where it was found: 'img' | 'video' | 'meta' | 'jsonld' | 'direct'. */
  readonly source: string
  readonly title?: string
  readonly verified: boolean
  /** Final URL after HEAD redirects, when verified. */
  readonly final_url?: string
  /** HTTP status from the HEAD check. */
  readonly http_status?: number
  /** Content-Length reported by the HEAD check, when present. */
  readonly content_length?: number
  /** Why verification failed: HTTP status + actual content-type. */
  readonly verification_error?: string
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

/**
 * Retry a request-producing function once after `delayMs` when `shouldRetry`
 * says the failure is retryable. Non-retryable failures rethrow immediately.
 *
 * @param run - Produces a promise (the request).
 * @param shouldRetry - Classifies an error as retryable.
 * @param delayMs - Wait between attempts (default 500ms).
 */
export async function retryOnce<T>(
  run: () => Promise<T>,
  shouldRetry: (error: unknown) => boolean,
  delayMs = 500,
): Promise<T> {
  try {
    return await run()
  } catch (error) {
    if (!shouldRetry(error)) throw error
    await new Promise((resolve) => setTimeout(resolve, delayMs))
    return await run()
  }
}

declare module 'cordis' {
  interface Context {
    web: WebRuntime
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

  /**
   * Read-only readiness of every registered search provider (no network calls).
   * For the TUI status view; each entry reports the provider's `availability()`.
   *
   * @returns One `{ id, availability }` per registered search provider, in registration order.
   */
  searchAvailability(): readonly { id: string; availability: ProviderAvailability }[] {
    return [...this.searchProviders.values()].map((provider) => ({
      id: provider.id,
      availability: provider.availability(),
    }))
  }

  /** Registered fetch provider ids, in registration order. */
  listFetchProviders(): readonly string[] {
    return [...this.fetchProviders.keys()]
  }

  /**
   * Run a search across every registered provider concurrently, then merge into
   * per-provider four-state status plus a normalized union of sources.
   *
   * - Disabled providers (availability not ready) contribute a `disabled`
   *   status, never a call.
   * - Each real call becomes success / empty / error.
   * - Sources merge by `normalizeUrl`: first occurrence keeps title/snippet,
   *   later hits append their provider id to `brands`.
   * - When every provider is disabled/errored/empty, sources is empty but the
   *   statuses remain visible and a summary error is returned — never silent.
   *
   * @param request - Query, optional cap, and cancellation.
   * @returns Merged sources plus every provider's status.
   * @throws WebError `NO_SEARCH_PROVIDER` only when zero providers are registered.
   */
  async search(request: WebSearchRequest): Promise<WebSearchResult> {
    const providers = [...this.searchProviders.values()]
    if (providers.length === 0) {
      throw new WebError('NO_SEARCH_PROVIDER', '没有已注册的搜索 Provider。')
    }

    const statuses: ProviderStatus[] = []
    const perProvider: WebSearchSource[][] = []

    await Promise.all(
      providers.map(async (provider, index) => {
        const availability = provider.availability()
        if (!availability.ready) {
          statuses[index] = { id: provider.id, state: 'disabled', count: 0, reason: availability.reason }
          perProvider[index] = []
          return
        }
        try {
          const outcome = await provider.search(request, request.signal)
          perProvider[index] = [...outcome.sources]
          statuses[index] =
            outcome.status === 'error'
              ? {
                  id: provider.id,
                  state: 'error',
                  count: 0,
                  ...(outcome.error ? { error: outcome.error } : {}),
                  ...(outcome.error_type ? { error_type: outcome.error_type } : {}),
                }
              : {
                  id: provider.id,
                  state: outcome.status === 'empty' || outcome.sources.length === 0 ? 'empty' : 'success',
                  count: outcome.sources.length,
                }
        } catch (error) {
          perProvider[index] = []
          statuses[index] = {
            id: provider.id,
            state: 'error',
            count: 0,
            error: error instanceof Error ? error.message : String(error),
            error_type: 'exception',
          }
        }
      }),
    )

    // Merge by normalized URL in registration order; first occurrence wins.
    const merged = new Map<string, { source: WebSearchSource; brands: string[] }>()
    for (let i = 0; i < providers.length; i += 1) {
      const providerId = providers[i]!.id
      for (const source of perProvider[i] ?? []) {
        const key = normalizeUrl(source.url)
        const existing = merged.get(key)
        if (!existing) {
          merged.set(key, { source, brands: [providerId] })
        } else if (!existing.brands.includes(providerId)) {
          existing.brands.push(providerId)
        }
      }
    }

    let sources: WebSearchSource[] = [...merged.values()].map(({ source, brands }) =>
      brands.length > 1 ? { ...source, brands } : source,
    )
    if (request.maxResults !== undefined) {
      sources = sources.slice(0, request.maxResults)
    }

    return { query: request.query, sources, providers: statuses }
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
