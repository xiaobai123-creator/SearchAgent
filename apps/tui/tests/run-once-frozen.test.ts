import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

/**
 * Guard: the `--once` skeleton is frozen. The evaluator depends on the exact
 * markers; this test asserts the shipped source still emits them verbatim.
 */
describe('--once output skeleton is frozen', () => {
  const here = dirname(fileURLToPath(import.meta.url))
  const source = readFileSync(resolve(here, '..', 'src', 'cli.ts'), 'utf8')

  it('keeps the exact section markers', () => {
    expect(source).toContain("console.log('\\n=== 回答 ===\\n')")
    expect(source).toContain("console.log('\\n=== 引用 ===\\n')")
    expect(source).toContain('console.log(`\\n(共 ${result.iterations} 轮模型调用)`)')
  })

  it('prints the answer verbatim before citations', () => {
    expect(source).toContain('console.log(result.answer)')
  })
})
