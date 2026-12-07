import { describe, expect, it } from 'vitest'
import { Context } from 'cordis'
import { LlmRuntime } from '@search-agent/core-llm'
import type { LlmAdapter, LlmRequest, LlmResponse, ToolCall } from '@search-agent/core-llm'
import { ToolRegistry } from '@search-agent/core-tools'
import { AgentLoop, DefaultHooks } from '@search-agent/core-agent-loop'
import * as intent from '@search-agent/core-intent'
import { classifyIntent } from '@search-agent/core-intent'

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

async function makeTree(adapter: LlmAdapter): Promise<Context> {
  const ctx = new Context()
  await ctx.use(LlmRuntime)
  await ctx.use(ToolRegistry)
  await ctx.use(DefaultHooks)
  await ctx.use(AgentLoop)
  ctx.llm.register(adapter)
  await ctx.use({ name: intent.name, inject: ['hooks'], apply: intent.apply })
  ctx.tools.register({
    name: 'web_search',
    description: 'search',
    parameters: { type: 'object', properties: { query: { type: 'string' } } },
    handler: async () => ({ content: 'results', metadata: { kind: 'search', sourceCount: 1, failures: [], citations: [{ url: 'https://r.example/1' }] } }),
  })
  return ctx
}

const searchCall: ToolCall = { id: 's1', name: 'web_search', arguments: { query: 'q' } }

describe('classifyIntent', () => {
  it('marks greetings casual (required=false)', () => {
    expect(classifyIntent('你好').required).toBe(false)
    expect(classifyIntent('谢谢！').required).toBe(false)
  })
  it('marks freshness/release/origin/artifact as required', () => {
    expect(classifyIntent('最近的 APEC 峰会有什么新闻').required).toBe(true)
    expect(classifyIntent('这个库最新版本发布了什么').required).toBe(true)
    expect(classifyIntent('这个热梗的出处是什么').required).toBe(true)
    expect(classifyIntent('给我找张相关图片').required).toBe(true)
  })
  it('marks an explicit URL as required + preferFetch', () => {
    const verdict = classifyIntent('总结 https://example.com/a 的内容')
    expect(verdict.required).toBe(true)
    expect(verdict.preferFetch).toBe(true)
  })
})

describe('intent gate: forces retrieval on time-sensitive questions', () => {
  it('intercepts a no-tool answer once and demands a tool call, then accepts the retrieved answer', async () => {
    const adapter = new FakeAdapter([
      // First answer: no tools (should be intercepted)
      () => ({ message: { role: 'assistant', content: '凭记忆回答' }, stopReason: 'stop' }),
      // After interception: call the tool
      () => ({ message: { role: 'assistant', content: '', toolCalls: [searchCall] }, stopReason: 'tool_calls' }),
      // Final answer with a tool already used
      () => ({ message: { role: 'assistant', content: '检索后回答 https://r.example/1' }, stopReason: 'stop' }),
    ])
    const ctx = await makeTree(adapter)
    const result = await ctx.agentLoop.run('最近有什么新闻')
    await ctx.fiber.dispose()

    // The gate demanded a tool call via a revision message.
    const demanded = adapter.requests[1]!.messages.some(
      (m) => m.role === 'user' && m.content.includes('web_search'),
    )
    expect(demanded).toBe(true)
    // A tool was actually called thereafter.
    expect(adapter.requests[2]!.messages.some((m) => m.role === 'tool')).toBe(true)
    expect(result.answer).toContain('https://r.example/1')
  })

  it('lets a greeting answer without retrieval', async () => {
    const adapter = new FakeAdapter([
      () => ({ message: { role: 'assistant', content: '你好！有什么可以帮你？' }, stopReason: 'stop' }),
    ])
    const ctx = await makeTree(adapter)
    const result = await ctx.agentLoop.run('你好')
    await ctx.fiber.dispose()
    expect(result.answer).toContain('你好')
    expect(result.iterations).toBe(1)
  })

  it('adds the freshness caveat when the model still refuses to search', async () => {
    const adapter = new FakeAdapter([
      () => ({ message: { role: 'assistant', content: '不检索直接答' }, stopReason: 'stop' }),
      // after the allowTools revision, the model STILL answers with no tools
      () => ({ message: { role: 'assistant', content: '仍然不检索' }, stopReason: 'stop' }),
    ])
    const ctx = await makeTree(adapter)
    const result = await ctx.agentLoop.run('最近有什么新闻')
    await ctx.fiber.dispose()
    expect(result.answer).toContain('可能不含最新信息')
  })
})
