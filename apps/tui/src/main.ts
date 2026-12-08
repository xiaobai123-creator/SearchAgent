/**
 * Dev/tsx entry: thin shell delegating to the reusable CLI.
 *
 * @module @search-agent/tui/main
 */

import { runCli } from './cli.ts'

runCli(process.argv).catch((error: unknown) => {
  console.error(`\n运行失败：${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
})
