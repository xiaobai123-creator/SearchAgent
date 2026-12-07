import { describe, expect, it } from 'vitest'
import { Context } from 'cordis'
import { LlmRuntime } from '@search-agent/core-llm'
import type { LlmAdapter, LlmRequest, LlmResponse, ToolCall } from '@search-agent/core-llm'
import { ToolRegistry } from '@search-agent/core-tools'
import { AgentLoop, DefaultHooks } from '@search-agent/core-agent-loop'
import type { AgentStep } from '@search-agent/core-agent-loop'

class FakeAdapter implements LlmAdapter {
  readonly id = 'fake'
  private i = 0
  readonly requests: LlmRequest[] = []
  constructor(private readonly r: ((q: LlmRequest) => LlmResponse)[]) {}
  async complete(q: LlmRequest): Promise<LlmResponse> {
    this.requests.push({ ...q, messages: q.messages.map((m) => ({ ...m })) })
    const s = this.r[this.i]
    this.i += 1
    if (!s) throw new Error('exhausted')
    return s(q)
  }
}

async function makeTree(adapter: LlmAdapter): Promise<Context> {
  const ctx = new Context()
  await ctx.use(LlmRuntime)
  await ctx.use(ToolRegistry)
  await ctx.use(DefaultHooks)
  await ctx.use(AgentLoop)
  ctx.llm.register(adapter)
  return ctx
}

describe('agent-loop steps + stopReason + onStep + history', () => {
  it('records search and fetch steps with projected metadata, and fires onStep in order', async () => {
    const searchCall: ToolCall = { id: 's1', name: 'web_search', arguments: { query: 'q' } }
    const fetchCall: ToolCall = { id: 'f1', name: 'web_fetch', arguments: { url: 'https://x/a' } }
    const adapter = new FakeAdapter([
      () => ({ message: { role: 'assistant', content: '', toolCalls: [searchCall] }, stopReason: 'tool_calls' }),
      () => ({ message: { role: 'assistant', content: '', toolCalls: [fetchCall] }, stopReason: 'tool_calls' }),
      () => ({ message: { role: 'assistant', content: 'done' }, stopReason: 'stop' }),
    ])
    const ctx = await makeTree(adapter)
    ctx.tools.register({
      name: 'web_search',
      description: '',
      parameters: { type: 'object', properties: {} },
      handler: async () => ({
        content: 'r',
        metadata: {
          kind: 'search',
          sourceCount: 12,
          providers: [
            { id: 'tavily', state: 'success', count: 5 },
            { id: 'bing-rss', state: 'error', count: 0, error_type: 'timeout' },
          ],
          citations: [{ url: 'https://s/1' }],
        },
      }),
    })
    ctx.tools.register({
      name: 'web_fetch',
      description: '',
      parameters: { type: 'object', properties: {} },
      handler: async () => ({
        content: 'body',
        metadata: { kind: 'fetch', url: 'https://x/a', statusCode: 200, bodyChars: 8200, assets: [{ verified: true }, { verified: false }], citations: [{ url: 'https://x/a' }] },
      }),
    })

    const live: AgentStep[] = []
    const result = await ctx.agentLoop.run('q', { system: 'S', onStep: (s) => live.push(s) })
    await ctx.fiber.dispose()

    expect(result.stopReason).toBe('answered')
    expect(result.steps).toHaveLength(2)
    expect(result.steps[0]).toMatchObject({ index: 1, type: 'search', query: 'q', sourceCount: 12 })
    expect(result.steps[0]!.providers?.[1]).toMatchObject({ id: 'bing-rss', state: 'error', error_type: 'timeout' })
    expect(result.steps[1]).toMatchObject({ index: 2, type: 'fetch', bodyChars: 8200, assetCount: 2, verifiedCount: 1 })
    expect(result.steps.every((s) => s.elapsedMs >= 0)).toBe(true)
    expect(live.map((s) => s.index)).toEqual([1, 2])
    // messages returned includes tool messages carrying citations.
    const toolMsgs = result.messages.filter((m) => m.role === 'tool')
    expect(toolMsgs.some((m) => m.role === 'tool' && m.citations?.includes('https://s/1'))).toBe(true)
  })

  it('records a gate-rejected call as an ok:false step with the reason', async () => {
    const call: ToolCall = { id: 'c1', name: 'web_search', arguments: { query: 'same' } }
    const adapter = new FakeAdapter([
      () => ({ message: { role: 'assistant', content: '', toolCalls: [call] }, stopReason: 'tool_calls' }),
      () => ({ message: { role: 'assistant', content: 'done' }, stopReason: 'stop' }),
    ])
    const ctx = await makeTree(adapter)
    ctx.tools.register({ name: 'web_search', description: '', parameters: { type: 'object', properties: {} }, handler: async () => ({ content: 'r' }) })
    await ctx.use({
      name: 'gate',
      inject: ['hooks'],
      apply(inner: Context) {
        inner.effect(() => inner.hooks.registerToolGate(() => ({ allow: false, reason: '重复查询，已拒绝' })))
      },
    })
    const result = await ctx.agentLoop.run('q')
    await ctx.fiber.dispose()
    const gated = result.steps[0]!
    expect(gated.ok).toBe(false)
    expect(gated.error).toContain('重复查询')
    expect(gated.type).toBe('search')
  })

  it('stopReason=maxIterations when the cap forces a finish', async () => {
    let n = 0
    const adapter: LlmAdapter = {
      id: 'fake',
      async complete(): Promise<LlmResponse> {
        n += 1
        if (n <= 1) return { message: { role: 'assistant', content: '', toolCalls: [{ id: 'c', name: 'noop', arguments: {} }] }, stopReason: 'tool_calls' }
        return { message: { role: 'assistant', content: 'forced' }, stopReason: 'stop' }
      },
    }
    const ctx = await makeTree(adapter)
    ctx.tools.register({ name: 'noop', description: '', parameters: { type: 'object', properties: {} }, handler: async () => ({ content: 'x' }) })
    const result = await ctx.agentLoop.run('q', { maxIterations: 1 })
    await ctx.fiber.dispose()
    expect(result.stopReason).toBe('maxIterations')
  })

  it('continues from history passed in', async () => {
    const adapter = new FakeAdapter([() => ({ message: { role: 'assistant', content: 'a2' }, stopReason: 'stop' })])
    const ctx = await makeTree(adapter)
    const result = await ctx.agentLoop.run('second', {
      history: [
        { role: 'user', content: 'first' },
        { role: 'assistant', content: 'a1' },
      ],
    })
    await ctx.fiber.dispose()
    const roles = adapter.requests[0]!.messages.map((m) => m.role)
    expect(roles).toEqual(['user', 'assistant', 'user'])
    expect(result.messages.length).toBeGreaterThan(3)
  })
})
