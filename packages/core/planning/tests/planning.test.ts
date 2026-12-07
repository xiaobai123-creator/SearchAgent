import { describe, expect, it } from 'vitest'
import { Context } from 'cordis'
import { LlmRuntime } from '@search-agent/core-llm'
import type { LlmAdapter, LlmRequest, LlmResponse } from '@search-agent/core-llm'
import { ToolRegistry } from '@search-agent/core-tools'
import { AgentLoop, DefaultHooks } from '@search-agent/core-agent-loop'
import * as planning from '@search-agent/core-planning'
import { buildPlanningDirective } from '@search-agent/core-planning'

class FakeAdapter implements LlmAdapter {
  readonly id = 'fake'
  readonly requests: LlmRequest[] = []
  private i = 0
  constructor(private readonly responses: ((r: LlmRequest) => LlmResponse)[]) {}
  async complete(request: LlmRequest): Promise<LlmResponse> {
    this.requests.push(request)
    const step = this.responses[this.i]
    this.i += 1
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
  await ctx.use({ name: planning.name, inject: ['hooks'], apply: planning.apply })
  return ctx
}

describe('buildPlanningDirective', () => {
  it('contains the required semantic points and a year/month qualifier', () => {
    const text = buildPlanningDirective(new Date('2026-12-15T00:00:00Z'))
    expect(text).toContain('热梗')
    expect(text).toContain('候选理解')
    expect(text).toContain('互补')
    expect(text).toContain('2026年12月')
  })
})

describe('planning strategy', () => {
  it('injects a planning systemAppend for an origin/meme question on the first round', async () => {
    const adapter = new FakeAdapter([() => ({ message: { role: 'assistant', content: 'ok' }, stopReason: 'stop' })])
    const ctx = await makeTree(adapter)
    const result = await ctx.agentLoop.run('这个热梗的出处是什么', { system: 'BASE' })
    await ctx.fiber.dispose()
    expect(result.answer).toBe('ok')
    const system = adapter.requests[0]!.messages.find((m) => m.role === 'system')
    expect(system?.role === 'system' ? system.content : '').toContain('热梗')
  })

  it('does not inject for a non-origin question', async () => {
    const adapter = new FakeAdapter([() => ({ message: { role: 'assistant', content: 'ok' }, stopReason: 'stop' })])
    const ctx = await makeTree(adapter)
    await ctx.agentLoop.run('帮我写一段自我介绍', { system: 'BASE' })
    await ctx.fiber.dispose()
    const system = adapter.requests[0]!.messages.find((m) => m.role === 'system')
    expect(system?.role === 'system' ? system.content : '').not.toContain('热梗')
  })
})
