/**
 * Static HTTP(S) fetch provider for the `ctx.web` seam.
 *
 * SSRF-guarded fetch (structure + DNS per hop, manual redirects) plus article
 * text and media extraction. See `provider.ts` for the fetch pipeline.
 *
 * @module @search-agent/web-fetch
 */

import type { Context } from 'cordis'
import type {} from '@search-agent/web'
import { HttpFetchProvider } from './provider.ts'

export {
  DEFAULT_TIMEOUT_MS,
  HEAD_TIMEOUT_MS,
  MAX_REDIRECTS,
  MAX_TEXT_CHARS,
  HttpFetchProvider,
  detectSpaShell,
} from './provider.ts'
export { extractArticle } from './extract.ts'
export type { ExtractedArticle } from './extract.ts'
export { extractMediaAssets, mediaTypeFor, MAX_ASSETS, MAX_AUTO_VERIFIED_ASSETS } from './media.ts'
export { isPublicAddress, assertSafeUrl, assertUrlStructure, SsrfError, defaultResolver } from './ssrf.ts'
export type { Resolver } from './ssrf.ts'

/** Cordis plugin name. */
export const name = 'web-fetch'
/** The seam this provider registers into. */
export const inject = ['web']

/**
 * Register the static fetch provider on `ctx.web`.
 *
 * @param ctx - The plugin context; must have `ctx.web`.
 */
export function apply(ctx: Context): void {
  ctx.web.registerFetchProvider(new HttpFetchProvider())
}

export default apply
