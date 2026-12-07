/**
 * Model-facing web tools over `ctx.web`.
 *
 * Registers `web_search(query)` and `web_fetch(url)` on `ctx.tools`. This
 * package owns the tool schemas and the text/metadata they return; it depends
 * only on `ctx.web` (the seam) and `ctx.tools`, never on a concrete provider.
 * Search results expose their sources as `citations` metadata so the agent loop
 * can surface a reference list.
 *
 * @module @search-agent/tool-web
 */

import type { Context } from 'cordis'
import type {} from '@search-agent/core-tools'
import type {} from '@search-agent/web'
import type { JsonObject } from '@search-agent/core-contracts'

/** Default cap on merged sources returned by one `web_search`. */
const DEFAULT_SEARCH_MAX_RESULTS = 8

/** Render search results as compact numbered lines for the model. */
function formatSearchSources(query: string, sources: readonly { url: string; title?: string; snippet?: string }[]): string {
  if (sources.length === 0) {
    return `搜索「${query}」没有返回结果。`
  }
  const lines = sources.map((source, index) => {
    const title = source.title ? ` ${source.title}` : ''
    const snippet = source.snippet ? `\n   ${source.snippet}` : ''
    return `${index + 1}.${title}\n   ${source.url}${snippet}`
  })
  return `搜索「${query}」的结果：\n${lines.join('\n')}`
}

/** Cordis plugin name. */
export const name = 'tool-web'
/** Services this plugin needs before it activates. */
export const inject = ['tools', 'web']

/**
 * Register the two web tools.
 *
 * @param ctx - The plugin context; must have `ctx.tools` and `ctx.web`.
 */
export function apply(ctx: Context): void {
  ctx.tools.register({
    name: 'web_search',
    description:
      '在公网上搜索一个查询，返回一组候选来源（标题、URL、摘要）。用于发现相关页面，之后可用 web_fetch 抓取正文。',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '要搜索的查询词。' },
      },
      required: ['query'],
      additionalProperties: false,
    },
    async handler(args: JsonObject, signal?: AbortSignal): Promise<{ content: string; metadata: JsonObject }> {
      const query = typeof args['query'] === 'string' ? args['query'].trim() : ''
      if (query === '') {
        throw new Error('web_search 需要非空的 query 参数。')
      }
      const result = await ctx.web.search({
        query,
        maxResults: DEFAULT_SEARCH_MAX_RESULTS,
        ...(signal ? { signal } : {}),
      })
      const citations = result.sources.map((source) => ({
        url: source.url,
        ...(source.title ? { title: source.title } : {}),
      }))
      let content = formatSearchSources(query, result.sources)
      if (result.failures.length > 0) {
        const skipped = result.failures.map((failure) => `${failure.provider}: ${failure.reason}`).join('; ')
        content += `\n（部分来源不可用：${skipped}）`
      }
      return {
        content,
        metadata: {
          kind: 'search',
          query,
          sourceCount: result.sources.length,
          failures: result.failures.map((failure) => ({ provider: failure.provider, reason: failure.reason })),
          citations,
        },
      }
    },
  })

  ctx.tools.register({
    name: 'web_fetch',
    description:
      '抓取一个网页 URL，提取其正文文本（去除导航/广告）。返回正文内容与标题，用于深入阅读 web_search 找到的页面。',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: '要抓取的网页 URL（http/https）。' },
      },
      required: ['url'],
      additionalProperties: false,
    },
    async handler(args: JsonObject, signal?: AbortSignal): Promise<{ content: string; metadata: JsonObject }> {
      const url = typeof args['url'] === 'string' ? args['url'].trim() : ''
      if (url === '') {
        throw new Error('web_fetch 需要非空的 url 参数。')
      }
      const result = await ctx.web.fetch({ url, ...(signal ? { signal } : {}) })
      const title = result.title ? `# ${result.title}\n\n` : ''
      const notice = result.statusCode >= 400 ? `（HTTP ${result.statusCode}）\n` : ''
      const truncNote = result.truncated ? '\n\n（正文已截断）' : ''
      const content = `${title}${notice}${result.body.content}${truncNote}`
      const citations = [{ url: result.url, ...(result.title ? { title: result.title } : {}) }]
      return {
        content,
        metadata: {
          kind: 'fetch',
          url: result.url,
          statusCode: result.statusCode,
          truncated: result.truncated,
          bodyChars: result.body.content.length,
          citations,
        },
      }
    },
  })
}

export default apply
