import { describe, expect, it } from 'vitest'
import { Context } from 'cordis'
import { ToolRegistry } from '@search-agent/core-tools'
import { WebRuntime } from '@search-agent/web'
import type { WebFetchProvider } from '@search-agent/web'
import * as toolWeb from '@search-agent/tool-web'

/** A fetch provider that returns a page body containing a broken unicode escape. */
const provider: WebFetchProvider = {
  id: 'http-static',
  available: () => true,
  fetch: async () => ({
    url: 'https://x.test/a',
    statusCode: 200,
    body: { kind: 'text', content: 'Body with bad \\u12 escape and ok \\u4e2d' },
    truncated: false,
  }),
}

async function makeCtx(): Promise<Context> {
  const ctx = new Context()
  await ctx.use(ToolRegistry)
  await ctx.use(WebRuntime)
  ctx.web.registerFetchProvider(provider)
  await ctx.use({ name: toolWeb.name, inject: ['tools', 'web'], apply: toolWeb.apply })
  return ctx
}

describe('web_fetch sanitizes broken escapes in the tool content', () => {
  it('removes the truncated \\u from content while keeping legal escapes', async () => {
    const ctx = await makeCtx()
    const outcome = await ctx.tools.execute('web_fetch', { url: 'https://x.test/a' })
    await ctx.fiber.dispose()
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.result.content).not.toContain('\\u12')
    expect(outcome.result.content).toContain('\\u4e2d')
    expect(outcome.result.content).toContain('Body with bad')
  })
})
