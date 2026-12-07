import { describe, expect, it } from 'vitest'
import { Context } from 'cordis'
import { LlmRuntime } from '@search-agent/core-llm'
import type { LlmAdapter, LlmRequest, LlmResponse, ToolCall } from '@search-agent/core-llm'
import { LlmInvalidRequestError } from '@search-agent/core-llm'
import { ToolRegistry } from '@search-agent/core-tools'
import { AgentLoop, DefaultHooks } from '@search-agent/core-agent-loop'

/** Adapter that throws a 400 invalid_request_error on the first tool-tailed call, then succeeds. */
class FlakyAdapter implements LlmAdapter {
  readonly id = 'flaky'
  readonly requests: LlmRequest[] = []
  private threw = false
  constructor(private readonly scriptEnding: 'tool' | 'stop') {}
  async complete(request: LlmRequest): Promise<LlmResponse> {
    // Snapshot messages: the loop passes its live array by reference and may
    // mutate it after this call, so record a copy for stable assertions.
    this.requests.push({ ...request, messages: request.messages.map((m) => ({ ...m })) })
    const last = request.messages[request.messages.length - 1]
    if (!this.threw && last?.role === 'tool') {
      this.threw = true
      throw new LlmInvalidRequestError('unexpected end of hex escape', 400)
    }
    // Answer based on script.
    if (this.scriptEnding === 'tool' && this.requests.length === 1) {
      const call: ToolCall = { id: 'c1', name: 'echo', arguments: {} }
      return { message: { role: 'assistant', content: '', toolCalls: [call] }, stopReason: 'tool_calls' }
    }
    return { message: { role: 'assistant', content: 'done' }, stopReason: 'stop' }
  }
}

async function makeTree(adapter: LlmAdapter): Promise<Context> {
  const ctx = new Context()
  await ctx.use(LlmRuntime)
  await ctx.use(ToolRegistry)
  await ctx.use(DefaultHooks)
  await ctx.use(AgentLoop)
  ctx.llm.register(adapter)
  ctx.tools.register({
    name: 'echo',
    description: 'echo',
    parameters: { type: 'object', properties: {} },
    handler: async () => ({ content: 'BODY with bad \\u12 escape' }),
  })
  return ctx
}

describe('agent-loop 400 self-heal', () => {
  it('replaces the trailing tool body with a placeholder and retries once', async () => {
    const adapter = new FlakyAdapter('tool')
    const ctx = await makeTree(adapter)
    const result = await ctx.agentLoop.run('q')
    await ctx.fiber.dispose()

    expect(result.answer).toBe('done')
    // The retry request ends with the placeholder tool message.
    expect(adapter.requests.length).toBe(3)
    const retriedLast = adapter.requests[2]!.messages.at(-1)
    expect(retriedLast?.role).toBe('tool')
    expect(retriedLast?.role === 'tool' ? retriedLast.content : '').toContain('已省略')
  })

  it('does not swallow a 400 when the last message is not a tool message', async () => {
    const adapter: LlmAdapter = {
      id: 'flaky',
      async complete(): Promise<LlmResponse> {
        throw new LlmInvalidRequestError('bad', 400)
      },
    }
    const ctx = await makeTree(adapter)
    // First request ends with a user message (no tool) -> propagate.
    await expect(ctx.agentLoop.run('q')).rejects.toBeInstanceOf(LlmInvalidRequestError)
    await ctx.fiber.dispose()
  })
})
