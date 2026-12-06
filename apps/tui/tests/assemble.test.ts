import { describe, expect, it } from 'vitest'
import { assemble } from '@search-agent/tui'

/**
 * Smoke test: the full plugin tree mounts and the model-facing tools register.
 * Adapter construction reads DEEPSEEK_API_KEY; set a dummy value so the
 * assembly can complete without a real key (no request is made here).
 */
describe('assemble', () => {
  it('mounts the plugin tree and registers web tools', async () => {
    process.env['DEEPSEEK_API_KEY'] = 'test-dummy-key'
    const ctx = await assemble()
    try {
      expect(ctx.llm.list()).toContain('deepseek')
      expect(ctx.web.listSearchProviders()).toContain('tavily')
      expect(ctx.web.listFetchProviders()).toContain('http-static')
      expect(ctx.tools.list()).toEqual(expect.arrayContaining(['web_search', 'web_fetch']))
    } finally {
      delete process.env['DEEPSEEK_API_KEY']
      await ctx.fiber.dispose()
    }
  })
})
