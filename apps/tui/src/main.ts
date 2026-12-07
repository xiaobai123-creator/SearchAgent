/**
 * Minimal SearchAgent command-line entry.
 *
 * Loads .env, assembles the plugin tree, reads one question (from argv or
 * stdin), runs the agent loop, and prints the answer plus a citation list. This
 * is a plain console.log harness: no TUI framework, no collapsing UI.
 *
 * @module @search-agent/tui/main
 */

import { config as loadEnv } from 'dotenv'
import { createApp } from './app.ts'
import type { AgentStep, AgentRunResult } from '@search-agent/core-agent-loop'
import type { LlmMessage } from '@search-agent/core-llm'

/** System prompt guiding the retrieval agent. */
const SYSTEM_PROMPT = [
  '你是一个专精的数据搜索抓取 Agent，擅长在公网上检索并抓取权威来源。',
  '回答问题时：必要时先用 web_search 搜索，再用 web_fetch 抓取关键页面的正文；',
  '基于抓取到的真实内容作答，并在回答中引用来源 URL。不要编造未获取到的事实。',
].join('')

/** Read the question from positional args (preferred) or stdin. */
async function readQuestion(args: readonly string[]): Promise<string> {
  const fromArgs = args.join(' ').trim()
  if (fromArgs !== '') return fromArgs

  if (process.stdin.isTTY) {
    throw new Error('未提供问题。用法：pnpm dev -- "你的问题"')
  }
  const chunks: Buffer[] = []
  for await (const chunk of process.stdin) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk)
  }
  const text = Buffer.concat(chunks).toString('utf8').trim()
  if (text === '') {
    throw new Error('未从标准输入读到问题。用法：pnpm dev -- "你的问题"')
  }
  return text
}

/** Strip the `--once` flag from argv, returning remaining positional args. */
function splitArgs(argv: string[]): { args: string[]; once: boolean } {
  // `pnpm dev -- <args>` forwards a leading `--` separator into argv; drop it.
  const rest = argv.slice(2).filter((a) => a !== '--')
  const once = rest.includes('--once')
  return { args: rest.filter((a) => a !== '--once'), once }
}

/** Run one question in the legacy one-shot mode (output format unchanged). */
async function runOnce(question: string): Promise<void> {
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

/** Launch the interactive ink TUI. */
async function runInteractive(): Promise<void> {
  const { render } = await import('ink')
  const React = (await import('react')).default
  const { App } = await import('./ui/App.tsx')
  const ctx = await createApp()
  // Adapt the loop to the Runner interface the App consumes.
  const runner = {
    run: (question: string, opts: { system: string; history?: readonly LlmMessage[]; onStep?: (s: AgentStep) => void }): Promise<AgentRunResult> =>
      ctx.agentLoop.run(question, {
        system: opts.system,
        ...(opts.history ? { history: opts.history } : {}),
        ...(opts.onStep ? { onStep: opts.onStep } : {}),
      }),
  }
  const instance = render(React.createElement(App, { runner, system: SYSTEM_PROMPT }))
  await instance.waitUntilExit()
  await ctx.fiber.dispose()
}

async function main(): Promise<void> {
  loadEnv()
  const { args, once } = splitArgs(process.argv)
  // Interactive only when no positional args, not --once, and a TTY is present.
  const hasArgs = args.length > 0 || !process.stdin.isTTY
  if (once || hasArgs) {
    await runOnce(await readQuestion(args))
  } else {
    await runInteractive()
  }
}

main().catch((error: unknown) => {
  console.error(`\n运行失败：${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
})
