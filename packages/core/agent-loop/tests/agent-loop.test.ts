import { describe, expect, it } from 'vitest'
import { Context } from 'cordis'
import { LlmRuntime } from '@search-agent/core-llm'
import type { LlmAdapter, LlmRequest, LlmResponse, ToolCall } from '@search-agent/core-llm'
import { ToolRegistry } from '@search-agent/core-tools'
import type { JsonObject } from '@search-agent/core-contracts'
import { AgentLoop, DefaultHooks } from '@search-agent/core-agent-loop'

/**
 * A scripted fake LLM adapter: returns queued responses in order and records
 * every request so tests can assert the message history the loop built.
 */
class FakeAdapter implements LlmAdapter {
  readonly id = 'fake'
  readonly requests: LlmRequest[] = []
  private index = 0
  constructor(private readonly responses: ((request: LlmRequest) => LlmResponse)[]) {}
  async complete(request: LlmRequest): Promise<LlmResponse> {
    this.requests.push(request)
    const step = this.responses[this.index]
    this.index += 1
    if (!step) throw new Error('FakeAdapter: no more scripted responses')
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
  return ctx
}

describe('AgentLoop', () => {
  it('executes a tool call, feeds the result back, and returns the answer', async () => {
    const call: ToolCall = { id: 'c1', name: 'echo', arguments: { text: 'hi' } }
    const adapter = new FakeAdapter([
      () => ({ message: { role: 'assistant', content: '', toolCalls: [call] }, stopReason: 'tool_calls' }),
      () => ({ message: { role: 'assistant', content: 'final answer' }, stopReason: 'stop' }),
    ])
    const ctx = await makeTree(adapter)
    const calls: JsonObject[] = []
    ctx.tools.register({
      name: 'echo',
      description: 'echo back',
      parameters: { type: 'object', properties: { text: { type: 'string' } } },
      handler: async (args) => {
        calls.push(args)
        return { content: `echo:${String(args['text'])}`, metadata: { citations: [{ url: 'https://x.test/a' }] } }
      },
    })

    const result = await ctx.agentLoop.run('question')
    await ctx.fiber.dispose()

    expect(result.answer).toBe('final answer')
    expect(result.iterations).toBe(2)
    expect(calls).toEqual([{ text: 'hi' }])
    expect(result.citations).toEqual([{ url: 'https://x.test/a' }])

    // The second request must carry a complete message group: the assistant
    // tool_calls message immediately followed by a tool message for c1.
    const second = adapter.requests[1]!.messages
    const assistantIndex = second.findIndex((m) => m.role === 'assistant')
    expect(assistantIndex).toBeGreaterThanOrEqual(0)
    const assistant = second[assistantIndex]!
    expect(assistant.role).toBe('assistant')
    if (assistant.role === 'assistant') {
      expect(assistant.toolCalls?.[0]?.id).toBe('c1')
    }
    const toolMsg = second[assistantIndex + 1]!
    expect(toolMsg).toMatchObject({ role: 'tool', toolCallId: 'c1', content: 'echo:hi' })
  })

  it('appends an error tool message even when a tool throws, keeping the group complete', async () => {
    const call: ToolCall = { id: 'c2', name: 'boom', arguments: {} }
    const adapter = new FakeAdapter([
      () => ({ message: { role: 'assistant', content: '', toolCalls: [call] }, stopReason: 'tool_calls' }),
      () => ({ message: { role: 'assistant', content: 'recovered' }, stopReason: 'stop' }),
    ])
    const ctx = await makeTree(adapter)
    ctx.tools.register({
      name: 'boom',
      description: 'always fails',
      parameters: { type: 'object', properties: {} },
      handler: async () => {
        throw new Error('kaboom')
      },
    })

    const result = await ctx.agentLoop.run('q')
    await ctx.fiber.dispose()

    expect(result.answer).toBe('recovered')
    const second = adapter.requests[1]!.messages
    const toolMsg = second.find((m) => m.role === 'tool')
    expect(toolMsg).toMatchObject({ role: 'tool', toolCallId: 'c2' })
    if (toolMsg?.role === 'tool') {
      expect(toolMsg.content).toContain('kaboom')
    }
  })

  it('forces a final tool-free answer when maxIterations is reached', async () => {
    let counter = 0
    const adapter: LlmAdapter = {
      id: 'fake',
      async complete(request: LlmRequest): Promise<LlmResponse> {
        counter += 1
        // Always ask for a tool until the loop injects the force-answer turn,
        // detected by the absence of any tool schema in the request.
        if (request.tools && request.tools.length > 0) {
          const call: ToolCall = { id: `c${counter}`, name: 'loop', arguments: {} }
          return { message: { role: 'assistant', content: '', toolCalls: [call] }, stopReason: 'tool_calls' }
        }
        return { message: { role: 'assistant', content: 'forced' }, stopReason: 'stop' }
      },
    }
    const ctx = await makeTree(adapter)
    ctx.tools.register({
      name: 'loop',
      description: 'noop',
      parameters: { type: 'object', properties: {} },
      handler: async () => ({ content: 'ok' }),
    })

    const result = await ctx.agentLoop.run('q', { maxIterations: 3 })
    await ctx.fiber.dispose()

    expect(result.answer).toBe('forced')
    expect(result.iterations).toBe(3)
  })

  it('executes parallel tool calls concurrently but writes tool messages in original order', async () => {
    const calls: ToolCall[] = [
      { id: 'a', name: 'slow', arguments: {} },
      { id: 'b', name: 'fast', arguments: {} },
    ]
    const adapter = new FakeAdapter([
      () => ({ message: { role: 'assistant', content: '', toolCalls: calls }, stopReason: 'tool_calls' }),
      () => ({ message: { role: 'assistant', content: 'done' }, stopReason: 'stop' }),
    ])
    const ctx = await makeTree(adapter)

    const events: string[] = []
    const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
    // "slow" would finish last if run serially; concurrency means it starts
    // before "fast" ends AND both overlap.
    ctx.tools.register({
      name: 'slow',
      description: 'slow tool',
      parameters: { type: 'object', properties: {} },
      handler: async () => {
        events.push('slow:start')
        await sleep(50)
        events.push('slow:end')
        return { content: 'slow-result' }
      },
    })
    ctx.tools.register({
      name: 'fast',
      description: 'fast tool',
      parameters: { type: 'object', properties: {} },
      handler: async () => {
        events.push('fast:start')
        await sleep(5)
        events.push('fast:end')
        return { content: 'fast-result' }
      },
    })

    const result = await ctx.agentLoop.run('q')
    await ctx.fiber.dispose()

    expect(result.answer).toBe('done')
    // Concurrency: both start before either finishes.
    expect(events.slice(0, 2).sort()).toEqual(['fast:start', 'slow:start'])
    // The second request's tool messages follow the original call order (a then b),
    // regardless of completion order.
    const second = adapter.requests[1]!.messages
    const toolMessages = second.filter((m) => m.role === 'tool')
    expect(toolMessages.map((m) => (m.role === 'tool' ? m.toolCallId : ''))).toEqual(['a', 'b'])
    expect(toolMessages[0]).toMatchObject({ toolCallId: 'a', content: 'slow-result' })
    expect(toolMessages[1]).toMatchObject({ toolCallId: 'b', content: 'fast-result' })
  })

  it('passes the AbortSignal to the forced final completion', async () => {
    const controller = new AbortController()
    const seenSignals: Array<AbortSignal | undefined> = []
    let counter = 0
    const adapter: LlmAdapter = {
      id: 'fake',
      async complete(request: LlmRequest): Promise<LlmResponse> {
        counter += 1
        seenSignals.push(request.signal)
        if (request.tools && request.tools.length > 0) {
          const call: ToolCall = { id: `c${counter}`, name: 'loop', arguments: {} }
          return { message: { role: 'assistant', content: '', toolCalls: [call] }, stopReason: 'tool_calls' }
        }
        return { message: { role: 'assistant', content: 'forced' }, stopReason: 'stop' }
      },
    }
    const ctx = await makeTree(adapter)
    ctx.tools.register({
      name: 'loop',
      description: 'noop',
      parameters: { type: 'object', properties: {} },
      handler: async () => ({ content: 'ok' }),
    })

    const result = await ctx.agentLoop.run('q', { maxIterations: 2, signal: controller.signal })
    await ctx.fiber.dispose()

    expect(result.answer).toBe('forced')
    // Every request (including the forced final one) carries the same signal.
    expect(seenSignals.length).toBeGreaterThan(0)
    expect(seenSignals.every((signal) => signal === controller.signal)).toBe(true)
  })
})
