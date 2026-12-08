/**
 * Reusable CLI entry shared by `main.ts` (dev/tsx) and `bin/searchagent.js`
 * (global launch). Handles .env loading (CWD first, then package root),
 * one-shot vs interactive dispatch, and status data for the TUI.
 *
 * @module @search-agent/tui/cli
 */

import { config as loadEnv } from 'dotenv'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { createApp } from './app.ts'
import type { AgentStep, AgentRunResult } from '@search-agent/core-agent-loop'
import type { LlmMessage } from '@search-agent/core-llm'

/** System prompt guiding the retrieval agent. */
export const SYSTEM_PROMPT = [
  '你是一个专精的数据搜索抓取 Agent，擅长在公网上检索并抓取权威来源。',
  '回答问题时：必要时先用 web_search 搜索，再用 web_fetch 抓取关键页面的正文；',
  '基于抓取到的真实内容作答，并在回答中引用来源 URL。不要编造未获取到的事实。',
].join('')

/** Status snapshot rendered by `/status` and `/model` (no secrets). */
export interface StatusInfo {
  readonly model?: string
  readonly baseUrl?: string
  readonly sources: readonly { id: string; state: string; detail?: string }[]
  /** Key env vars: only「已设置/未设置」, never values. */
  readonly env: readonly { name: string; set: boolean }[]
}

/** Resolve the repo/package root relative to this module. */
function packageRoot(): string {
  const here = dirname(fileURLToPath(import.meta.url))
  return resolve(here, '..', '..', '..')
}

/**
 * Load .env with CWD priority, falling back to the package root. Values already
 * present in process.env are never overridden (dotenv default).
 */
export function loadEnvFiles(): void {
  const cwdEnv = resolve(process.cwd(), '.env')
  if (existsSync(cwdEnv)) loadEnv({ path: cwdEnv })
  const rootEnv = resolve(packageRoot(), '.env')
  if (rootEnv !== cwdEnv && existsSync(rootEnv)) loadEnv({ path: rootEnv })
}

/** Read the question from positional args (preferred) or stdin. */
export async function readQuestion(args: readonly string[]): Promise<string> {
  const fromArgs = args.join(' ').trim()
  if (fromArgs !== '') return fromArgs
  if (process.stdin.isTTY) {
    throw new Error('未提供问题。用法：pnpm dev -- "你的问题"')
  }
  const chunks: Buffer[] = []
  for await (const chunk of process.stdin) chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk)
  const text = Buffer.concat(chunks).toString('utf8').trim()
  if (text === '') throw new Error('未从标准输入读到问题。用法：pnpm dev -- "你的问题"')
  return text
}

/** Strip a forwarded `--` and the `--once` flag from argv. */
export function splitArgs(argv: readonly string[]): { args: string[]; once: boolean } {
  const rest = argv.slice(2).filter((a) => a !== '--')
  const once = rest.includes('--once')
  return { args: rest.filter((a) => a !== '--once'), once }
}

/** Run one question in the frozen one-shot mode (output format unchanged). */
export async function runOnce(question: string): Promise<void> {
  const ctx = await createApp()
  try {
    const result = await ctx.agentLoop.run(question, { system: SYSTEM_PROMPT })
    console.log('\n=== 回答 ===\n')
    console.log(result.answer)
    if (result.citations.length > 0) {
      console.log('\n=== 引用 ===\n')
      result.citations.forEach((citation, index) => {
        const title = citation.title ? `${citation.title} — ` : ''
        console.log(`${index + 1}. ${title}${citation.url}`)
      })
    }
    console.log(`\n(共 ${result.iterations} 轮模型调用)`)
  } finally {
    await ctx.fiber.dispose()
  }
}

/** Build the status snapshot from the whitelisted read-only accessors. */
export function buildStatus(ctx: Awaited<ReturnType<typeof createApp>>): StatusInfo {
  const described = ctx.llm.describe()
  const sources = ctx.web.searchAvailability().map(({ id, availability }) => ({
    id,
    state: availability.ready ? 'ready' : availability.reason,
  }))
  const env = ['DEEPSEEK_API_KEY', 'TAVILY_API_KEY', 'DEEPSEEK_BASE_URL', 'DEEPSEEK_MODEL'].map((name) => ({
    name,
    set: typeof process.env[name] === 'string' && process.env[name]!.trim() !== '',
  }))
  return {
    ...(described?.model ? { model: described.model } : {}),
    ...(described?.baseUrl ? { baseUrl: described.baseUrl } : {}),
    sources,
    env,
  }
}

/** Launch the interactive ink TUI (banner + App). */
export async function runInteractive(): Promise<void> {
  const { render } = await import('ink')
  const React = (await import('react')).default
  const { App } = await import('./ui/App.tsx')
  const { printBanner } = await import('./ui/banner-view.tsx')
  const ctx = await createApp()
  // Banner prints before ink takes over so it is not cleared by re-render.
  printBanner()
  const runner = {
    run: (
      question: string,
      opts: { system: string; history?: readonly LlmMessage[]; onStep?: (s: AgentStep) => void },
    ): Promise<AgentRunResult> =>
      ctx.agentLoop.run(question, {
        system: opts.system,
        ...(opts.history ? { history: opts.history } : {}),
        ...(opts.onStep ? { onStep: opts.onStep } : {}),
      }),
  }
  const getStatus = (): StatusInfo => buildStatus(ctx)
  const instance = render(React.createElement(App, { runner, system: SYSTEM_PROMPT, getStatus }))
  await instance.waitUntilExit()
  await ctx.fiber.dispose()
}

/**
 * CLI entry. Loads env, then dispatches one-shot vs interactive.
 *
 * @param argv - The full argv (usually process.argv).
 */
export async function runCli(argv: readonly string[] = process.argv): Promise<void> {
  loadEnvFiles()
  const { args, once } = splitArgs(argv)
  const hasArgs = args.length > 0 || !process.stdin.isTTY
  if (once || hasArgs) {
    await runOnce(await readQuestion(args))
  } else {
    await runInteractive()
  }
}
