import { describe, expect, it } from 'vitest'
import { Context } from 'cordis'
import { WebRuntime } from '@search-agent/web'
import type { WebSearchProvider } from '@search-agent/web'

async function make(): Promise<WebRuntime> {
  const ctx = new Context()
  await ctx.use(WebRuntime)
  return ctx.web
}

function provider(id: string, ready: boolean, reason?: 'missing_api_key' | 'disabled_by_config'): WebSearchProvider {
  return {
    id,
    availability: () => (ready ? { ready: true } : { ready: false, reason: reason ?? 'missing_api_key' }),
    search: async () => ({ status: 'empty', sources: [] }),
  }
}

describe('WebRuntime.searchAvailability', () => {
  it('reports each registered provider readiness without network', async () => {
    const web = await make()
    web.registerSearchProvider(provider('a', true))
    web.registerSearchProvider(provider('b', false, 'missing_api_key'))
    const list = web.searchAvailability()
    expect(list).toEqual([
      { id: 'a', availability: { ready: true } },
      { id: 'b', availability: { ready: false, reason: 'missing_api_key' } },
    ])
  })
})
