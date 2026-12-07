import { describe, expect, it } from 'vitest'
import { Context } from 'cordis'
import { LlmRuntime } from '@search-agent/core-llm'
import type { LlmAdapter, LlmRequest, LlmResponse, ToolCall } from '@search-agent/core-llm'
import { ToolRegistry } from '@search-agent/core-tools'
import { AgentLoop, DefaultHooks } from '@search-agent/core-agent-loop'

/** Scripted fake adapter that records every request. */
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

/** Build a loop tree with hooks mounted but no strategies. */
async function makeTree(adapter: LlmAdapter): Promise<Context> {
  const ctx = new Context()
  await ctx.use(LlmRuntime)
  await ctx.use(ToolRegistry)
  await ctx.use(DefaultHooks)
  await ctx.use(AgentLoop)
  ctx.llm.register(adapter)
  return ctx
}

const searchCall: ToolCall = { id: 's1', name: 'echo', arguments: { text: 'x' } }

/** Register an `echo` tool and count invocations. */
function registerEcho(ctx: Context): { count: number } {
  const counter = { count: 0 }
  ctx.tools.register({
    name: 'echo',
    description: 'echo',
    parameters: { type: 'object', properties: { text: { type: 'string' } } },
    handler: async (args) => {
      counter.count += 1
      return { content: `echo:${String(args['text'])}` }
    },
  })
  return counter
}

/**
 * Mount a strategy as a real Cordis plugin whose hook registration is wrapped
 * in `ctx.effect`, exactly as M2 strategy packages will be written.
 */
async function mountStrategy(ctx: Context, register: (inner: Context) => () => void): Promise<void> {
  await ctx.use({
    name: 'test-strategy',
    inject: ['hooks'],
    apply(inner: Context) {
      inner.effect(() => register(inner))
    },
  })
}

describe('strategy hooks change loop behavior without touching the loop', () => {
  it('beforeRound forceAnswer skips tool execution (vs a full 2-round run without it)', async () => {
    // Without a strategy: assistant calls a tool, then answers -> 2 iterations.
    const plain = new FakeAdapter([
      () => ({ message: { role: 'assistant', content: '', toolCalls: [searchCall] }, stopReason: 'tool_calls' }),
      () => ({ message: { role: 'assistant', content: 'plain answer' }, stopReason: 'stop' }),
    ])
    const ctxPlain = await makeTree(plain)
    const plainCounter = registerEcho(ctxPlain)
    const plainResult = await ctxPlain.agentLoop.run('q')
    await ctxPlain.fiber.dispose()
    expect(plainResult.answer).toBe('plain answer')
    expect(plainResult.iterations).toBe(2)
    expect(plainCounter.count).toBe(1)

    // With a forceAnswer strategy: the first round is skipped entirely.
    const forced = new FakeAdapter([
      () => ({ message: { role: 'assistant', content: 'forced answer' }, stopReason: 'stop' }),
    ])
    const ctxForced = await makeTree(forced)
    const forcedCounter = registerEcho(ctxForced)
    await mountStrategy(ctxForced, (inner) => inner.hooks.registerBeforeRound(() => ({ forceAnswer: true })))
    const forcedResult = await ctxForced.agentLoop.run('q')
    await ctxForced.fiber.dispose()
    expect(forcedResult.answer).toBe('forced answer')
    expect(forcedCounter.count).toBe(0)
  })

  it('toolGate rejection keeps the message group complete and skips the handler', async () => {
    const adapter = new FakeAdapter([
      () => ({ message: { role: 'assistant', content: '', toolCalls: [searchCall] }, stopReason: 'tool_calls' }),
      () => ({ message: { role: 'assistant', content: 'recovered' }, stopReason: 'stop' }),
    ])
    const ctx = await makeTree(adapter)
    const counter = registerEcho(ctx)
    await mountStrategy(ctx, (inner) =>
      inner.hooks.registerToolGate((call) => (call.name === 'echo' ? { allow: false, reason: 'budget exhausted' } : { allow: true })),
    )

    const result = await ctx.agentLoop.run('q')
    await ctx.fiber.dispose()

    expect(result.answer).toBe('recovered')
    expect(counter.count).toBe(0) // handler never ran
    const second = adapter.requests[1]!.messages
    const toolMsg = second.find((m) => m.role === 'tool')
    expect(toolMsg).toMatchObject({ role: 'tool', toolCallId: 's1' })
    if (toolMsg?.role === 'tool') {
      expect(toolMsg.content).toContain('budget exhausted')
    }
  })

  it('postAnswer requestRevision triggers exactly one tool-free revision', async () => {
    let revisionSeen = 0
    const adapter: LlmAdapter = {
      id: 'fake',
      async complete(request: LlmRequest): Promise<LlmResponse> {
        if (request.tools && request.tools.length > 0) {
          return { message: { role: 'assistant', content: 'draft' }, stopReason: 'stop' }
        }
        // The revision request carries no tools.
        revisionSeen += 1
        return { message: { role: 'assistant', content: 'revised' }, stopReason: 'stop' }
      },
    }
    const ctx = await makeTree(adapter)
    await mountStrategy(ctx, (inner) =>
      inner.hooks.registerPostAnswer((final) =>
        final.answer === 'draft' ? { requestRevision: '请补充引用' } : undefined,
      ),
    )

    const result = await ctx.agentLoop.run('q')
    await ctx.fiber.dispose()

    expect(result.answer).toBe('revised')
    expect(revisionSeen).toBe(1)
  })

  it('disposing the strategy fiber rolls its hook back (ctx.effect)', async () => {
    const adapter = new FakeAdapter([
      () => ({ message: { role: 'assistant', content: 'plain' }, stopReason: 'stop' }),
    ])
    const ctx = await makeTree(adapter)
    const strategy = await ctx.use({
      name: 'noop-strategy',
      inject: ['hooks'],
      apply(inner: Context) {
        inner.effect(() => inner.hooks.registerBeforeRound(() => ({ forceAnswer: true })))
      },
    })
    await strategy.dispose()
    // After disposal the hook is gone: the loop proceeds normally.
    const result = await ctx.agentLoop.run('q')
    await ctx.fiber.dispose()
    expect(result.answer).toBe('plain')
  })

  it('accumulates systemAppend from multiple beforeRound hooks in registration order', async () => {
    let capturedSystem = ''
    const adapter: LlmAdapter = {
      id: 'fake',
      async complete(request: LlmRequest): Promise<LlmResponse> {
        const system = request.messages.find((m) => m.role === 'system')
        capturedSystem = system?.role === 'system' ? system.content : ''
        return { message: { role: 'assistant', content: 'ok' }, stopReason: 'stop' }
      },
    }
    const ctx = await makeTree(adapter)
    await mountStrategy(ctx, (inner) => inner.hooks.registerBeforeRound(() => ({ systemAppend: 'FIRST' })))
    await mountStrategy(ctx, (inner) => inner.hooks.registerBeforeRound(() => ({ systemAppend: 'SECOND' })))

    const result = await ctx.agentLoop.run('q', { system: 'BASE' })
    await ctx.fiber.dispose()

    expect(result.answer).toBe('ok')
    // BASE stays first; appends follow in registration order.
    expect(capturedSystem).toBe('BASE\n\nFIRST\n\nSECOND')
  })

  it('afterTool observers see the outcome and do not affect the message group', async () => {
    const adapter = new FakeAdapter([
      () => ({ message: { role: 'assistant', content: '', toolCalls: [searchCall] }, stopReason: 'tool_calls' }),
      () => ({ message: { role: 'assistant', content: 'done' }, stopReason: 'stop' }),
    ])
    const ctx = await makeTree(adapter)
    registerEcho(ctx)
    const observed: Array<{ name: string; ok: boolean; content: string }> = []
    await mountStrategy(ctx, (inner) =>
      inner.hooks.registerAfterTool((call, outcome) => {
        observed.push({ name: call.name, ok: outcome.ok, content: outcome.content })
      }),
    )

    const result = await ctx.agentLoop.run('q')
    await ctx.fiber.dispose()

    expect(result.answer).toBe('done')
    expect(observed).toEqual([{ name: 'echo', ok: true, content: 'echo:x' }])
    // Message group unchanged: assistant tool_calls then exactly one tool message.
    const second = adapter.requests[1]!.messages
    const toolMessages = second.filter((m) => m.role === 'tool')
    expect(toolMessages).toHaveLength(1)
    expect(toolMessages[0]).toMatchObject({ toolCallId: 's1', content: 'echo:x' })
  })

  it('afterTool throwing does not break the loop', async () => {
    const adapter = new FakeAdapter([
      () => ({ message: { role: 'assistant', content: '', toolCalls: [searchCall] }, stopReason: 'tool_calls' }),
      () => ({ message: { role: 'assistant', content: 'survived' }, stopReason: 'stop' }),
    ])
    const ctx = await makeTree(adapter)
    registerEcho(ctx)
    await mountStrategy(ctx, (inner) =>
      inner.hooks.registerAfterTool(() => {
        throw new Error('observer boom')
      }),
    )
    const result = await ctx.agentLoop.run('q')
    await ctx.fiber.dispose()
    expect(result.answer).toBe('survived')
  })
})
