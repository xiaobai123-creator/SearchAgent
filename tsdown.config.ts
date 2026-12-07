import { defineConfig } from 'tsdown'

/**
 * Build every workspace package's entry into its own `lib/` directory.
 * Runtime execution in M1 goes through tsx against source; this build is the
 * baseline artifact for downstream tooling and packaging.
 */
export default defineConfig({
  entry: [
    'packages/core/contracts/src/index.ts',
    'packages/core/hooks/src/index.ts',
    'packages/core/intent/src/index.ts',
    'packages/core/research/src/index.ts',
    'packages/core/grounding/src/index.ts',
    'packages/core/planning/src/index.ts',
    'packages/core/llm/src/index.ts',
    'packages/core/tools/src/index.ts',
    'packages/core/session/src/index.ts',
    'packages/core/agent-loop/src/index.ts',
    'packages/llm/llm-deepseek/src/index.ts',
    'packages/web/web/src/index.ts',
    'packages/web/web-search/src/index.ts',
    'packages/web/web-search-deepseek/src/index.ts',
    'packages/web/web-search-bing-rss/src/index.ts',
    'packages/web/web-fetch/src/index.ts',
    'packages/web/tool-web/src/index.ts',
    'apps/tui/src/main.ts',
  ],
  outDir: 'lib',
  format: 'esm',
  dts: true,
  clean: true,
})
