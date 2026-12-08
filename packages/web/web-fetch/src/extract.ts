/**
 * HTML → readable article text using `@mozilla/readability` over `jsdom`.
 *
 * Readability was chosen over a hand-rolled DOM scrape or a full-page
 * HTML→Markdown conversion because it is purpose-built to isolate the main
 * article body (dropping nav, ads, sidebars, footer). That yields much cleaner
 * model input than converting the whole page. jsdom (vs linkedom) is the DOM
 * implementation with the broadest standards coverage, so readability's
 * heuristics behave closest to the browser case they were designed for.
 *
 * @module @search-agent/web-fetch/extract
 */

import { JSDOM, VirtualConsole } from 'jsdom'
import { Readability } from '@mozilla/readability'

/** Result of extracting one HTML document. */
export interface ExtractedArticle {
  /** Article/section title when readability found one. */
  readonly title?: string
  /** Best-effort body text (plain text), never empty for a valid document. */
  readonly text: string
  /** True when readability could not isolate an article and we fell back to body text. */
  readonly fallback: boolean
}

/**
 * Extract the main readable text from an HTML string.
 *
 * @param html - Raw HTML document.
 * @param url - The document URL (used by readability to resolve relative links).
 * @returns Extracted title and text. Falls back to `document.body.textContent`
 *   when readability returns nothing, so callers always get some text.
 */
export function extractArticle(html: string, url: string): ExtractedArticle {
  // Silence jsdom's CSS/network noise; we only parse, never execute scripts.
  const virtualConsole = new VirtualConsole()
  const dom = new JSDOM(html, { url, virtualConsole, runScripts: 'outside-only' })
  const document = dom.window.document

  const reader = new Readability(document)
  const article = reader.parse()

  // Title fallback chain: readability → og:title → document.title → URL hostname.
  const ogTitle = document.querySelector('meta[property="og:title"]')?.getAttribute('content')?.trim() ?? ''
  const docTitle = document.title?.trim() ?? ''
  let hostname = ''
  try {
    hostname = new URL(url).hostname
  } catch {
    hostname = ''
  }
  const titleOf = (readabilityTitle?: string | null): string | undefined => {
    for (const candidate of [readabilityTitle?.trim(), ogTitle, docTitle, hostname]) {
      if (candidate && candidate.length > 0) return candidate
    }
    return undefined
  }

  if (article && typeof article.textContent === 'string' && article.textContent.trim().length > 0) {
    const text = article.textContent.replace(/\n{3,}/g, '\n\n').trim()
    const title = titleOf(article.title)
    return {
      ...(title ? { title } : {}),
      text,
      fallback: false,
    }
  }

  const bodyText = (document.body?.textContent ?? '').replace(/\s+/g, ' ').trim()
  const title = titleOf()
  return {
    ...(title ? { title } : {}),
    text: bodyText,
    fallback: true,
  }
}
