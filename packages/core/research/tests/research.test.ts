import { describe, expect, it } from 'vitest'
import { Context } from 'cordis'
import { LlmRuntime } from '@search-agent/core-llm'
import type { LlmAdapter, LlmRequest, LlmResponse, ToolCall } from '@search-agent/core-llm'
import { ToolRegistry } from '@search-agent/core-tools'
import { AgentLoop, DefaultHooks } from '@search-agent/core-agent-loop'
import * as research from '@search-agent/core-research'
import { BUDGET } from '@search-agent/core-research'
import type { JsonObject } from '@search-agent/core-contracts'

class FakeAdapter implements LlmAdapter {
  readonly id = 'fake'
  readonly requests: LlmRequest[] = []
  private index = 0
  constructor(private readonly responses: ((request: LlmRequest) => LlmResponse)[]) {}
  async complete(request: LlmRequest): Promise<LlmResponse> {
    this.requests.push(request)
    const step = this.responses[this.index]
    this.index += 1
    if (!step) throw new Error('no more responses')
    return step(request)
  }
}

async function makeTree(adapter: LlmAdapter, searchHandler: () => Promise<{ content: string; metadata: JsonObject }>): Promise<Context> {
  const ctx = new Context()
  await ctx.use(LlmRuntime)
  await ctx.use(ToolRegistry)
  await ctx.use(DefaultHooks)
  await ctx.use(AgentLoop)
  ctx.llm.register(adapter)
  await ctx.use({ name: research.name, inject: ['hooks'], apply: research.apply })
  ctx.tools.register({
    name: 'web_search',
    description: 'search',
    parameters: { type: 'object', properties: { query: { type: 'string' } } },
    handler: searchHandler,
  })
  return ctx
}

describe('research budget: duplicate rejection', () => {
  it('rejects a duplicate web_search query; handler runs only once', async () => {
    let calls = 0
    const adapter = new FakeAdapter([
      () => ({ message: { role: 'assistant', content: '', toolCalls: [{ id: 'a', name: 'web_search', arguments: { query: 'same' } } as ToolCall] }, stopReason: 'tool_calls' }),
      // try the SAME query again
      () => ({ message: { role: 'assistant', content: '', toolCalls: [{ id: 'b', name: 'web_search', arguments: { query: 'same' } } as ToolCall] }, stopReason: 'tool_calls' }),
      () => ({ message: { role: 'assistant', content: 'done' }, stopReason: 'stop' }),
    ])
    const ctx = await makeTree(adapter, async () => {
      calls += 1
      return { content: 'r', metadata: { kind: 'search', sourceCount: 1, failures: [], citations: [{ url: 'https://r.example/1' }] } }
    })
    const result = await ctx.agentLoop.run('q')
    await ctx.fiber.dispose()

    expect(calls).toBe(1) // second (duplicate) call never reached the handler
    expect(result.answer).toBe('done')
    // second round's tool message carries the rejection reason
    const secondTool = adapter.requests[2]!.messages.filter((m) => m.role === 'tool').at(-1)
    expect(secondTool && secondTool.role === 'tool' ? secondTool.content : '').toContain('重复搜索已拒绝')
  })
})

describe('research budget: hard stop on no new evidence', () => {
  it('force-finishes after 2 consecutive no-new-evidence rounds', async () => {
    let counter = 0
    const adapter = new FakeAdapter([
      // each search returns zero new unique URLs
      () => ({ message: { role: 'assistant', content: '', toolCalls: [{ id: `c${++counter}`, name: 'web_search', arguments: { query: `q${counter}` } } as ToolCall] }, stopReason: 'tool_calls' }),
      () => ({ message: { role: 'assistant', content: '', toolCalls: [{ id: `c${++counter}`, name: 'web_search', arguments: { query: `q${counter}` } } as ToolCall] }, stopReason: 'tool_calls' }),
      // force-finish answer
      () => ({ message: { role: 'assistant', content: '最终作答' }, stopReason: 'stop' }),
    ])
    const ctx = await makeTree(adapter, async () => ({
      content: 'r',
      metadata: { kind: 'search', sourceCount: 0, failures: [], citations: [] },
    }))
    const result = await ctx.agentLoop.run('q', { maxIterations: 12 })
    await ctx.fiber.dispose()

    expect(result.answer).toBe('最终作答')
    // Forced finish injected the "基于已有信息作答" directive somewhere.
    const forced = adapter.requests.some((r) =>
      r.messages.some((m) => m.role === 'user' && m.content.includes('请基于已有信息作答')),
    )
    expect(forced).toBe(true)
  })
})

describe('research budget constants', () => {
  it('are the pinned measured values', () => {
    expect(BUDGET).toMatchObject({
      searchCap: 6,
      fetchCap: 6,
      totalMs: 90_000,
      softFromCall: 2,
      effectiveBodyChars: 80,
      noNewEvidenceLimit: 2,
    })
  })
})
