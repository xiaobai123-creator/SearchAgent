import { describe, expect, it } from 'vitest'
import { Context } from 'cordis'
import { WebRuntime } from '@search-agent/web'
import type { ProviderSearchOutcome, WebSearchProvider, WebSearchSource } from '@search-agent/web'

async function makeWeb(): Promise<Context> {
  const ctx = new Context()
  await ctx.use(WebRuntime)
  return ctx
}

/** A provider whose outcome is scripted once. */
function provider(id: string, outcome: ProviderSearchOutcome): WebSearchProvider {
  return { id, availability: () => ({ ready: true }), search: async () => outcome }
}

const ok = (sources: WebSearchSource[]): ProviderSearchOutcome => ({
  status: sources.length > 0 ? 'success' : 'empty',
  sources,
})

describe('WebRuntime.search (multi-provider fan-out)', () => {
  it('merges sources, dedupes by normalized URL, and appends brands', async () => {
    const ctx = await makeWeb()
    ctx.web.registerSearchProvider(provider('a', ok([{ url: 'https://example.com/x', title: 'X from A', provider: 'a' }, { url: 'https://example.com/y', title: 'Y from A', provider: 'a' }])))
    ctx.web.registerSearchProvider(provider('b', ok([{ url: 'http://example.com/x/', title: 'X from B', provider: 'b' }, { url: 'https://other.test/z', title: 'Z from B', provider: 'b' }])))

    const result = await ctx.web.search({ query: 'q' })
    await ctx.fiber.dispose()

    const urls = result.sources.map((s) => s.url).sort()
    expect(urls).toEqual(['https://example.com/x', 'https://example.com/y', 'https://other.test/z'])
    const x = result.sources.find((s) => s.url.includes('example.com/x'))!
    expect(x.title).toBe('X from A') // first occurrence wins title
    expect([...(x.brands ?? [])].sort()).toEqual(['a', 'b']) // both providers recorded
    expect(result.providers.every((p) => p.state === 'success')).toBe(true)
  })

  it('isolates a throwing provider and records four-state status', async () => {
    const ctx = await makeWeb()
    ctx.web.registerSearchProvider({ id: 'no-key', availability: () => ({ ready: false, reason: 'missing_api_key' }), search: async () => { throw new Error('should not run') } })
    ctx.web.registerSearchProvider({ id: 'failing', availability: () => ({ ready: true }), search: async () => ({ status: 'error', sources: [], error: 'boom', error_type: 'server' }) })
    ctx.web.registerSearchProvider({ id: 'empty', availability: () => ({ ready: true }), search: async () => ({ status: 'empty', sources: [] }) })
    ctx.web.registerSearchProvider(provider('good', ok([{ url: 'https://good.test/1', provider: 'good' }])))

    const result = await ctx.web.search({ query: 'q' })
    await ctx.fiber.dispose()

    expect(result.sources.map((s) => s.url)).toEqual(['https://good.test/1'])
    const byId = Object.fromEntries(result.providers.map((p) => [p.id, p]))
    expect(byId['no-key']).toMatchObject({ state: 'disabled', reason: 'missing_api_key' })
    expect(byId['failing']).toMatchObject({ state: 'error', error_type: 'server' })
    expect(byId['empty']).toMatchObject({ state: 'empty', count: 0 })
    expect(byId['good']).toMatchObject({ state: 'success', count: 1 })
  })

  it('never silently empty: all-fail returns empty sources but full statuses', async () => {
    const ctx = await makeWeb()
    ctx.web.registerSearchProvider({ id: 'x', availability: () => ({ ready: true }), search: async () => ({ status: 'error', sources: [], error: 'down', error_type: 'network' }) })
    ctx.web.registerSearchProvider({ id: 'y', availability: () => ({ ready: false, reason: 'disabled_by_config' }), search: async () => ({ status: 'empty', sources: [] }) })
    const result = await ctx.web.search({ query: 'q' })
    await ctx.fiber.dispose()
    expect(result.sources).toEqual([])
    expect(result.providers.map((p) => p.state).sort()).toEqual(['disabled', 'error'])
  })

  it('does not compare rerank across providers: merge order is registration order', async () => {
    const ctx = await makeWeb()
    // a's source has lower "rank" than b's, but cross-provider scores are never compared.
    ctx.web.registerSearchProvider(provider('a', ok([{ url: 'https://a.test/1', provider: 'a' }])))
    ctx.web.registerSearchProvider(provider('b', ok([{ url: 'https://b.test/1', provider: 'b' }])))
    const result = await ctx.web.search({ query: 'q' })
    await ctx.fiber.dispose()
    expect(result.sources.map((s) => s.provider)).toEqual(['a', 'b'])
  })
})
