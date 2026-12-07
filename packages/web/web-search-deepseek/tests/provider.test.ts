import { afterEach, describe, expect, it, vi } from 'vitest'
import { DeepSeekSearchProvider, deepseekErrorType } from '@search-agent/web-search-deepseek'

const realFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = realFetch
  vi.restoreAllMocks()
})

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

describe('DeepSeek error mapping', () => {
  it('maps statuses per spec', () => {
    expect(deepseekErrorType(401)).toBe('auth')
    expect(deepseekErrorType(402)).toBe('quota')
    expect(deepseekErrorType(400)).toBe('request')
    expect(deepseekErrorType(408)).toBe('timeout')
    expect(deepseekErrorType(429)).toBe('rate_limited')
    expect(deepseekErrorType(503)).toBe('server')
  })
})

describe('DeepSeekSearchProvider', () => {
  it('ranks by rerank_score, truncates snippet, keeps title+url only', async () => {
    globalThis.fetch = vi.fn(async () =>
      jsonResponse({
        results: [
          { title: 'low', url: 'https://a/1', snippet: 'x'.repeat(300), rerank_score: 0.1 },
          { title: 'high', url: 'https://a/2', snippet: 'hi', rerank_score: 0.9 },
          { url: 'https://a/3' }, // missing title -> dropped
        ],
      }),
    ) as unknown as typeof fetch
    const provider = new DeepSeekSearchProvider({ apiKey: 'k' })
    const outcome = await provider.search({ query: 'q', maxResults: 5 })
    expect(outcome.status).toBe('success')
    expect(outcome.sources[0]!.url).toBe('https://a/2') // highest rerank first
    expect(outcome.sources[0]!.snippet).toBe('hi')
    expect(outcome.sources.every((s) => s.url !== 'https://a/3')).toBe(true)
    expect(outcome.sources.find((s) => s.url === 'https://a/1')!.snippet!.length).toBe(200)
  })

  it('retries once on 429 then succeeds', async () => {
    let call = 0
    globalThis.fetch = vi.fn(async () => {
      call += 1
      return call === 1 ? new Response('rate', { status: 429 }) : jsonResponse({ results: [{ title: 't', url: 'https://a/1' }] })
    }) as unknown as typeof fetch
    const provider = new DeepSeekSearchProvider({ apiKey: 'k' })
    const outcome = await provider.search({ query: 'q' })
    expect(call).toBe(2)
    expect(outcome.status).toBe('success')
  })

  it('does NOT retry on 401 (auth)', async () => {
    let call = 0
    globalThis.fetch = vi.fn(async () => {
      call += 1
      return new Response('no', { status: 401 })
    }) as unknown as typeof fetch
    const provider = new DeepSeekSearchProvider({ apiKey: 'k' })
    const outcome = await provider.search({ query: 'q' })
    expect(call).toBe(1)
    expect(outcome).toMatchObject({ status: 'error', error_type: 'auth' })
  })

  it('reports disabled when no key', () => {
    const provider = new DeepSeekSearchProvider({ apiKey: '' })
    expect(provider.availability()).toEqual({ ready: false, reason: 'missing_api_key' })
  })
})
