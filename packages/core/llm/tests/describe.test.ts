import { describe, expect, it } from 'vitest'
import { Context } from 'cordis'
import { LlmRuntime } from '@search-agent/core-llm'
import type { LlmAdapter, LlmResponse } from '@search-agent/core-llm'

class A implements LlmAdapter {
  readonly id: string
  constructor(id: string, private readonly d?: { model?: string; baseUrl?: string }) {
    this.id = id
  }
  async complete(): Promise<LlmResponse> {
    return { message: { role: 'assistant', content: '' }, stopReason: 'stop' }
  }
  describe?(): { id: string; model?: string; baseUrl?: string } {
    return { id: this.id, ...(this.d ?? {}) }
  }
}

class B implements LlmAdapter {
  readonly id = 'plain'
  async complete(): Promise<LlmResponse> {
    return { message: { role: 'assistant', content: '' }, stopReason: 'stop' }
  }
}

async function make(): Promise<LlmRuntime> {
  const ctx = new Context()
  await ctx.use(LlmRuntime)
  return ctx.llm
}

describe('LlmRuntime.describe', () => {
  it('returns undefined when no adapter', async () => {
    const llm = await make()
    expect(llm.describe()).toBeUndefined()
  })
  it('describes the sole adapter', async () => {
    const llm = await make()
    llm.register(new A('deepseek', { model: 'deepseek-chat', baseUrl: 'https://api.deepseek.com' }))
    expect(llm.describe()).toEqual({ id: 'deepseek', model: 'deepseek-chat', baseUrl: 'https://api.deepseek.com' })
  })
  it('falls back to {id} when adapter has no describe', async () => {
    const llm = await make()
    llm.register(new B())
    expect(llm.describe()).toEqual({ id: 'plain' })
  })
  it('requires an id when multiple adapters', async () => {
    const llm = await make()
    llm.register(new A('a'))
    llm.register(new A('b'))
    expect(() => llm.describe()).toThrow()
    expect(llm.describe('b')).toEqual({ id: 'b' })
  })
})
