import { describe, expect, it } from 'vitest'
import { Context } from 'cordis'
import { LlmRuntime } from '@search-agent/core-llm'
import type { LlmAdapter, LlmRequest, LlmResponse } from '@search-agent/core-llm'
import { ToolRegistry } from '@search-agent/core-tools'
import { AgentLoop, DefaultHooks } from '@search-agent/core-agent-loop'
import * as grounding from '@search-agent/core-grounding'
import { extractUrls, findFabricatedUrls } from '@search-agent/core-grounding'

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
  await ctx.use({ name: grounding.name, inject: ['hooks'], apply: grounding.apply })
  // Register a tool whose citations are the only allowed URLs.
  ctx.tools.register({
    name: 'web_search',
    description: 'search',
    parameters: { type: 'object', properties: { query: { type: 'string' } } },
    handler: async () => ({
      content: 'results',
      metadata: { kind: 'search', sourceCount: 1, failures: [], citations: [{ url: 'https://real.example/a' }] },
    }),
  })
  return ctx
}

const call = { id: 'c1', name: 'web_search', arguments: { query: 'q' } }

describe('grounding: URL extraction and fabricated-link detection', () => {
  it('extracts markdown, angle, and bare URLs', () => {
    const text = 'see [a](https://a.com/x) and <https://b.com/y> and https://c.com/z.'
    expect(extractUrls(text).sort()).toEqual(['https://a.com/x', 'https://b.com/y', 'https://c.com/z'])
  })

  it('flags fabricated URLs outside citations + question', () => {
    const fabricated = findFabricatedUrls(
      'Answer cites https://real.example/a but invents https://fake.example/b.',
      ['https://real.example/a'],
      'find something',
    )
    expect(fabricated).toEqual(['https://fake.example/b'])
  })

  it('allows a URL that appears in the user question', () => {
    const fabricated = findFabricatedUrls(
      'Compare https://given.example/p with the source.',
      [],
      'look at https://given.example/p please',
    )
    expect(fabricated).toEqual([])
  })
})

describe('grounding: revision on fabricated links', () => {
  it('triggers one revision with a fabricated URL, then returns the revised clean answer', async () => {
    const adapter = new FakeAdapter([
      () => ({ message: { role: 'assistant', content: '', toolCalls: [call] }, stopReason: 'tool_calls' }),
      // draft with a fabricated link
      () => ({ message: { role: 'assistant', content: 'See https://fake.example/zzz for details.' }, stopReason: 'stop' }),
      // revised, clean
      () => ({ message: { role: 'assistant', content: 'See https://real.example/a for details.' }, stopReason: 'stop' }),
    ])
    const ctx = await makeTree(adapter)
    const result = await ctx.agentLoop.run('q')
    await ctx.fiber.dispose()

    expect(result.answer).toContain('https://real.example/a')
    expect(result.answer).not.toContain('fake.example')
    // The revision request listed the fabricated link.
    const revisionMsg = adapter.requests[2]!.messages.find((m) => m.role === 'user' && m.content.includes('fake.example'))
    expect(revisionMsg).toBeTruthy()
  })

  it('records groundingViolations when the revised answer still fabricates', async () => {
    const adapter = new FakeAdapter([
      () => ({ message: { role: 'assistant', content: '', toolCalls: [call] }, stopReason: 'tool_calls' }),
      () => ({ message: { role: 'assistant', content: 'bad https://fake.example/1' }, stopReason: 'stop' }),
      () => ({ message: { role: 'assistant', content: 'still bad https://fake.example/2' }, stopReason: 'stop' }),
    ])
    const ctx = await makeTree(adapter)
    const result = await ctx.agentLoop.run('q')
    await ctx.fiber.dispose()

    const violations = result.diagnostics?.['groundingViolations']
    expect(Array.isArray(violations)).toBe(true)
    expect(violations).toContain('https://fake.example/2')
  })
})
