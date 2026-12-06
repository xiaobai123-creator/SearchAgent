import { describe, expect, it } from 'vitest'
import { Context } from 'cordis'
import { WebRuntime } from '@search-agent/web'
import type { WebSearchProvider, WebSearchSource } from '@search-agent/web'

async function makeWeb(): Promise<Context> {
  const ctx = new Context()
  await ctx.use(WebRuntime)
  return ctx
}

describe('WebRuntime.search (multi-provider fan-out)', () => {
  it('merges sources from all providers and de-duplicates by URL', async () => {
    const ctx = await makeWeb()
    const a: WebSearchProvider = {
      id: 'a',
      available: () => true,
      search: async () => [
        { url: 'https://example.com/x', title: 'X from A', provider: 'a' },
        { url: 'https://example.com/y', title: 'Y from A', provider: 'a' },
      ],
    }
    const b: WebSearchProvider = {
      id: 'b',
      available: () => true,
      // Same canonical URL as a's /x (trailing slash + scheme差异) must dedupe.
      search: async () => [
        { url: 'http://example.com/x/', title: 'X from B', provider: 'b' },
        { url: 'https://other.test/z', title: 'Z from B', provider: 'b' },
      ],
    }
    ctx.web.registerSearchProvider(a)
    ctx.web.registerSearchProvider(b)

    const result = await ctx.web.search({ query: 'q' })
    await ctx.fiber.dispose()

    const urls = result.sources.map((s: WebSearchSource) => s.url).sort()
    expect(urls).toEqual(['https://example.com/x', 'https://example.com/y', 'https://other.test/z'])
    // First provider to return a canonical URL wins its title.
    const x = result.sources.find((s) => s.url.includes('example.com/x'))
    expect(x?.title).toBe('X from A')
  })

  it('skips unavailable providers and isolates a throwing provider', async () => {
    const ctx = await makeWeb()
    const unavailable: WebSearchProvider = {
      id: 'no-key',
      available: () => false,
      search: async () => {
        throw new Error('should never be called')
      },
    }
    const failing: WebSearchProvider = {
      id: 'failing',
      available: () => true,
      search: async () => {
        throw new Error('provider exploded')
      },
    }
    const good: WebSearchProvider = {
      id: 'good',
      available: () => true,
      search: async () => [{ url: 'https://good.test/1', provider: 'good' }],
    }
    ctx.web.registerSearchProvider(unavailable)
    ctx.web.registerSearchProvider(failing)
    ctx.web.registerSearchProvider(good)

    const result = await ctx.web.search({ query: 'q' })
    await ctx.fiber.dispose()

    expect(result.sources).toHaveLength(1)
    expect(result.sources[0]?.url).toBe('https://good.test/1')
    // The failing provider is recorded; the unavailable one is skipped silently.
    expect(result.failures.map((f) => f.provider)).toEqual(['failing'])
  })

  it('throws when no provider is available', async () => {
    const ctx = await makeWeb()
    ctx.web.registerSearchProvider({ id: 'x', available: () => false, search: async () => [] })
    await expect(ctx.web.search({ query: 'q' })).rejects.toThrow(/没有可用的搜索 Provider/)
    await ctx.fiber.dispose()
  })
})
