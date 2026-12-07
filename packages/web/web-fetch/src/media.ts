/**
 * Media asset extraction for the static fetch provider.
 *
 * Collects image/video candidates from DOM attributes (img src/data-src/
 * data-original, video/source src, og:image/twitter:image/og:video meta) and
 * from recursive JSON-LD (@type ImageObject/VideoObject preferred). URLs are
 * resolved to absolute, stripped of fragments, de-duplicated by normalized
 * form, mapped to a media_type by extension, and capped at MAX_ASSETS.
 *
 * @module @search-agent/web-fetch/media
 */

import { JSDOM, VirtualConsole } from 'jsdom'
import { normalizeUrl } from '@search-agent/core-contracts'
import type { MediaAsset } from '@search-agent/web'

/** Maximum assets kept after extraction (before HEAD verification). */
export const MAX_ASSETS = 20
/** Maximum assets whose URL is HEAD-verified. */
export const MAX_AUTO_VERIFIED_ASSETS = 3

/** Extension to media_type map. */
const EXT_TYPES: Record<string, string> = {
  '.gif': 'image/gif',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
}

/** Infer a media_type from a URL path's extension, falling back by kind. */
export function mediaTypeFor(rawUrl: string, kind: 'image' | 'video'): string {
  try {
    const path = new URL(rawUrl).pathname.toLowerCase()
    const dot = path.lastIndexOf('.')
    if (dot >= 0) {
      const ext = path.slice(dot)
      if (EXT_TYPES[ext]) return EXT_TYPES[ext]
    }
  } catch {
    // ignore; fall through to kind default
  }
  return kind === 'video' ? 'video/mp4' : 'image/jpeg'
}

/** Resolve a possibly-relative URL to absolute and strip the fragment. */
function absolutize(raw: string, base: string): string | undefined {
  const trimmed = raw.trim()
  if (trimmed === '') return undefined
  try {
    const url = new URL(trimmed, base)
    url.hash = ''
    return url.toString()
  } catch {
    return undefined
  }
}

interface Candidate {
  url: string
  kind: 'image' | 'video'
  source: string
  title?: string
}

/** Recursively walk a JSON-LD value collecting media URLs. */
function walkJsonLd(value: unknown, out: Candidate[], fallbackTitle: string): void {
  if (Array.isArray(value)) {
    for (const item of value) walkJsonLd(item, out, fallbackTitle)
    return
  }
  if (!value || typeof value !== 'object') return
  const obj = value as Record<string, unknown>
  const type = typeof obj['@type'] === 'string' ? obj['@type'] : Array.isArray(obj['@type']) ? obj['@type'].join(',') : ''
  const title =
    (typeof obj['name'] === 'string' && obj['name']) ||
    (typeof obj['headline'] === 'string' && obj['headline']) ||
    (typeof obj['caption'] === 'string' && obj['caption']) ||
    fallbackTitle
  const isImage = /ImageObject/i.test(String(type))
  const isVideo = /VideoObject/i.test(String(type))

  const push = (raw: unknown, kind: 'image' | 'video'): void => {
    if (typeof raw === 'string' && raw.trim() !== '') {
      out.push({ url: raw, kind, source: 'jsonld', ...(title ? { title: String(title) } : {}) })
    }
  }

  if (isVideo) {
    push(obj['contentUrl'], 'video')
    if (typeof obj['contentUrl'] !== 'string') push(obj['url'], 'video')
  } else if (isImage) {
    push(obj['contentUrl'], 'image')
    if (typeof obj['contentUrl'] !== 'string') push(obj['url'], 'image')
  }
  for (const key of ['image', 'thumbnailUrl', 'thumbnail', 'video', 'contentUrl', 'url']) {
    const v = obj[key]
    if (typeof v === 'string') {
      const kind = key === 'video' ? 'video' : isVideo ? 'video' : isImage ? 'image' : 'image'
      push(v, kind)
    } else if (v && typeof v === 'object') {
      walkJsonLd(v, out, title)
    }
  }
}

/**
 * Extract media asset candidates from an HTML document.
 *
 * @param html - Raw HTML.
 * @param pageUrl - The document URL (for relative resolution + og:title fallback).
 * @returns Deduplicated, capped asset list (all verified=false initially).
 */
export function extractMediaAssets(html: string, pageUrl: string): MediaAsset[] {
  const virtualConsole = new VirtualConsole()
  const dom = new JSDOM(html, { url: pageUrl, virtualConsole })
  const document = dom.window.document
  const pageTitle = document.title || ''
  const candidates: Candidate[] = []

  const add = (raw: string | null | undefined, kind: 'image' | 'video', source: string, title?: string | null): void => {
    if (!raw) return
    const abs = absolutize(raw, pageUrl)
    if (abs) candidates.push({ url: abs, kind, source, ...(title ? { title } : {}) })
  }

  // DOM: img
  for (const img of document.querySelectorAll('img')) {
    const title = img.getAttribute('alt') ?? img.getAttribute('title') ?? undefined
    add(img.getAttribute('src'), 'image', 'img', title)
    add(img.getAttribute('data-src'), 'image', 'img', title)
    add(img.getAttribute('data-original'), 'image', 'img', title)
  }
  // DOM: video / source
  for (const el of document.querySelectorAll('video, video source, source')) {
    add(el.getAttribute('src'), 'video', 'video', el.getAttribute('title'))
  }
  // DOM: meta
  const meta = (selector: string): string | null => document.querySelector(selector)?.getAttribute('content') ?? null
  const ogTitle = meta('meta[property="og:title"]') ?? pageTitle
  add(meta('meta[property="og:image"]'), 'image', 'meta', ogTitle)
  add(meta('meta[name="twitter:image"]'), 'image', 'meta', ogTitle)
  add(meta('meta[property="og:video"]'), 'video', 'meta', ogTitle)
  // JSON-LD
  for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
    const text = script.textContent ?? ''
    if (text.trim() === '') continue
    try {
      walkJsonLd(JSON.parse(text), candidates, pageTitle)
    } catch {
      // Ignore malformed JSON-LD blocks.
    }
  }

  // Resolve JSON-LD relative URLs, dedupe by normalized URL, cap.
  const seen = new Set<string>()
  const assets: MediaAsset[] = []
  for (const c of candidates) {
    const abs = absolutize(c.url, pageUrl)
    if (!abs) continue
    const key = normalizeUrl(abs)
    if (seen.has(key)) continue
    seen.add(key)
    assets.push({
      url: abs,
      media_type: mediaTypeFor(abs, c.kind),
      source: c.source,
      ...(c.title ? { title: c.title } : {}),
      verified: false,
    })
    if (assets.length >= MAX_ASSETS) break
  }
  return assets
}
