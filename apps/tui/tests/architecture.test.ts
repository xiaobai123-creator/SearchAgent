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
