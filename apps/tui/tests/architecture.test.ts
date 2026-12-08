import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Architectural red line: strategy packages may import only core-contracts and
 * core-hooks — never the loop implementation or any provider package.
 */
const STRATEGY_DIRS = [
  'packages/core/intent/src',
  'packages/core/research/src',
  'packages/core/grounding/src',
  'packages/core/planning/src',
]
const FORBIDDEN = [
  '@search-agent/core-agent-loop',
  '@search-agent/llm-deepseek',
  '@search-agent/web-search',
  '@search-agent/web-fetch',
  '@search-agent/core-llm',
  '@search-agent/core-tools',
]

describe('strategy package architecture red line', () => {
  it('strategy sources never import the loop or providers', () => {
    for (const dir of STRATEGY_DIRS) {
      for (const file of readdirSync(dir).filter((f) => f.endsWith('.ts'))) {
        const source = readFileSync(join(dir, file), 'utf8')
        for (const forbidden of FORBIDDEN) {
          expect(source.includes(`from '${forbidden}'`), `${dir}/${file} imports ${forbidden}`).toBe(false)
        }
      }
    }
  })
})

/** Consumer red line: tool-web must not import any concrete provider package. */
const PROVIDER_FORBIDDEN = [
  '@search-agent/llm-deepseek',
  '@search-agent/web-search',
  '@search-agent/web-search-deepseek',
  '@search-agent/web-search-bing-rss',
  '@search-agent/web-fetch',
]

describe('consumer architecture red line', () => {
  it('tool-web sources never import a provider package', () => {
    const dir = 'packages/web/tool-web/src'
    for (const file of readdirSync(dir).filter((f) => f.endsWith('.ts'))) {
      const source = readFileSync(join(dir, file), 'utf8')
      for (const forbidden of PROVIDER_FORBIDDEN) {
        expect(source.includes(`from '${forbidden}'`), `${dir}/${file} imports ${forbidden}`).toBe(false)
      }
    }
  })
})
