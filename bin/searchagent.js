#!/usr/bin/env node
/**
 * Thin global launcher for SearchAgent (dev-link scope: pnpm link --global).
 *
 * Resolves the package root from this file, then runs the TS CLI through the
 * repo-local tsx (resolved from the package-root node_modules, never PATH),
 * forwarding argv and inheriting stdio (the interactive TUI needs a real TTY),
 * and passing the child exit code through.
 */

import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { spawn } from 'node:child_process'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..') // bin/ → package root
const entry = resolve(root, 'apps/tui/src/main.ts')

// Resolve tsx from the package root's node_modules (do not assume PATH).
const requireFromRoot = createRequire(resolve(root, 'package.json'))
let tsxCli
try {
  tsxCli = requireFromRoot.resolve('tsx/cli')
} catch {
  console.error('searchagent: 未找到 tsx。请在仓库根执行 pnpm install。')
  process.exit(1)
}

const child = spawn(process.execPath, [tsxCli, entry, ...process.argv.slice(2)], {
  stdio: 'inherit',
})
child.on('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal)
  else process.exit(code ?? 1)
})
child.on('error', (error) => {
  console.error(`searchagent: 启动失败：${error.message}`)
  process.exit(1)
})
