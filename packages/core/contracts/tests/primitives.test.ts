import { afterEach, describe, expect, it } from 'vitest'
import { AgentError, optionalEnv, requireEnv } from '@search-agent/core-contracts'

describe('requireEnv', () => {
  const KEY = 'SEARCH_AGENT_TEST_REQUIRED_KEY'

  afterEach(() => {
    delete process.env[KEY]
  })

  it('returns the value when set', () => {
    process.env[KEY] = 'abc'
    expect(requireEnv(KEY)).toBe('abc')
  })

  it('throws a readable AgentError when missing', () => {
    expect(() => requireEnv(KEY)).toThrowError(AgentError)
    try {
      requireEnv(KEY)
    } catch (error) {
      expect(error).toBeInstanceOf(AgentError)
      expect((error as AgentError).code).toBe('ENV_MISSING')
      expect((error as Error).message).toContain(KEY)
    }
  })

  it('treats a blank value as missing', () => {
    process.env[KEY] = '   '
    expect(() => requireEnv(KEY)).toThrowError(AgentError)
  })
})

describe('optionalEnv', () => {
  const KEY = 'SEARCH_AGENT_TEST_OPTIONAL_KEY'

  afterEach(() => {
    delete process.env[KEY]
  })

  it('returns undefined when unset or blank', () => {
    expect(optionalEnv(KEY)).toBeUndefined()
    process.env[KEY] = ''
    expect(optionalEnv(KEY)).toBeUndefined()
  })

  it('returns the value when set', () => {
    process.env[KEY] = 'value'
    expect(optionalEnv(KEY)).toBe('value')
  })
})
