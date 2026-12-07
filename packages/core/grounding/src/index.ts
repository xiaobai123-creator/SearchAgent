/**
 * Grounding strategy: full fabricated-link detection.
 *
 * Extract every URL from the final answer (markdown links, angle-bracket
 * autolinks, bare URLs), normalize with the shared `normalizeUrl`, and compare
 * against the allowed set (all citation URLs + URLs in the user's question).
 * Any URL outside the allowed set is a violation. On first pass, request one
 * revision listing the fabricated links; if the revised answer still violates,
 * return it unchanged and record `diagnostics.groundingViolations`.
 *
 * Depends only on core-contracts and core-hooks.
 *
 * @module @search-agent/core-grounding
 */

import type { Context } from 'cordis'
import type {} from '@search-agent/core-hooks'
import type { FinalContext } from '@search-agent/core-hooks'
import { normalizeUrl } from '@search-agent/core-contracts'

/** Cordis plugin name. */
export const name = 'grounding'
/** The seam this strategy registers into. */
export const inject = ['hooks']

/** Markdown inline links `[text](url)`. */
const MD_LINK = /\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/gi
/** Angle-bracket autolinks `<https://...>`. */
const ANGLE_LINK = /<(https?:\/\/[^>\s]+)>/gi
/** Bare URLs not already consumed by the above. */
const BARE_URL = /https?:\/\/[^\s<>)\]]+/gi

/**
 * Extract all URLs from a body of text (deduplicated, raw forms preserved).
 *
 * @param text - The answer / question text.
 * @returns The raw URL strings found.
 */
export function extractUrls(text: string): string[] {
  const found = new Set<string>()
  for (const pattern of [MD_LINK, ANGLE_LINK, BARE_URL]) {
    pattern.lastIndex = 0
    let match: RegExpExecArray | null
    while ((match = pattern.exec(text)) !== null) {
      const url = match[1] ?? match[0]
      if (url) found.add(url.replace(/[.,;:!?]+$/, ''))
    }
  }
  return [...found]
}

/** First user message content, for the question-side allowed URLs. */
function firstUserMessage(final: FinalContext): string {
  const user = final.messages.find((message) => message.role === 'user')
  return user?.content ?? ''
}

/**
 * Compute the fabricated URLs in an answer against the allowed set.
 *
 * @param answer - The answer text.
 * @param citations - Citation URLs allowed.
 * @param question - The user's question (its URLs are also allowed).
 * @returns Raw URLs in the answer whose normalized form is not allowed.
 */
export function findFabricatedUrls(
  answer: string,
  citations: readonly string[],
  question: string,
  historyCitations: readonly string[] = [],
): string[] {
  const allowed = new Set<string>()
  for (const url of citations) allowed.add(normalizeUrl(url))
  for (const url of historyCitations) allowed.add(normalizeUrl(url))
  for (const url of extractUrls(question)) allowed.add(normalizeUrl(url))
  return extractUrls(answer).filter((url) => !allowed.has(normalizeUrl(url)))
}

/** Historic source URLs from earlier turns' tool messages (multi-turn allowed set). */
function historyCitationUrls(final: FinalContext): string[] {
  const urls: string[] = []
  for (const message of final.messages) {
    if (message.role === 'tool' && message.citations) urls.push(...message.citations)
  }
  return urls
}

/**
 * Register the grounding hook.
 *
 * @param ctx - The plugin context (needs `ctx.hooks`).
 */
export function apply(ctx: Context): void {
  // Track per-run revision passes so we only block once.
  const passes = new Map<number, number>()

  ctx.effect(() =>
    ctx.hooks.registerPostAnswer((final: FinalContext) => {
      const citations = final.citations.map((citation) => citation.url)
      // Allowed set spans this turn's citations, URLs previously fetched in
      // earlier turns (grounded), and URLs in the question.
      const fabricated = findFabricatedUrls(final.answer, citations, firstUserMessage(final), historyCitationUrls(final))
      if (fabricated.length === 0) return undefined

      const pass = passes.get(final.startedAt) ?? 0
      if (pass === 0) {
        passes.set(final.startedAt, 1)
        const list = fabricated.map((url) => `- ${url}`).join('\n')
        return {
          requestRevision:
            `你的答案包含以下无法核实的链接（不在检索到的来源或问题给定链接中）：\n${list}\n` +
            `请删除这些链接，或替换为真实检索到的来源 URL（可用：${citations.join(', ') || '无'}）后重新作答。`,
        }
      }

      // Second pass still violates: return as-is, record violations for diagnostics.
      return { diagnostics: { groundingViolations: fabricated } }
    }),
  )
}

export default apply
