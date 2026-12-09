import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { BANNER_ART, BANNER_SUBTITLE, BANNER_TIP, bannerWidth, readPackageVersion } from '@search-agent/tui'

describe('banner', () => {
  it('has 3–5 art lines', () => {
    expect(BANNER_ART.length).toBeGreaterThanOrEqual(3)
    expect(BANNER_ART.length).toBeLessThanOrEqual(5)
  })
  it('widest art line is <= 80 columns', () => {
    expect(bannerWidth()).toBeLessThanOrEqual(80)
  })
  it('subtitle and tagline carry the required copy', () => {
    expect(BANNER_SUBTITLE).toContain('检索代理')
    expect(BANNER_TIP).toContain('web search')
  })
  it('art contains no colour literals', () => {
    for (const line of BANNER_ART) {
      expect(line).not.toMatch(/\x1b\[/)
    }
  })
  it('version is read from the root package.json (not a literal)', () => {
    const here = dirname(fileURLToPath(import.meta.url))
    const rootPkg = JSON.parse(readFileSync(resolve(here, '..', '..', '..', 'package.json'), 'utf8')) as {
      version: string
    }
    expect(readPackageVersion()).toBe(rootPkg.version)
  })
})
