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
import { assemble } from './assemble.ts'

/** System prompt guiding the retrieval agent. */
const SYSTEM_PROMPT = [
  '你是一个专精的数据搜索抓取 Agent，擅长在公网上检索并抓取权威来源。',
  '回答问题时：必要时先用 web_search 搜索，再用 web_fetch 抓取关键页面的正文；',
  '基于抓取到的真实内容作答，并在回答中引用来源 URL。不要编造未获取到的事实。',
].join('')

/** Read the question from argv (preferred) or stdin. */
async function readQuestion(argv: string[]): Promise<string> {
  const fromArgs = argv.slice(2).join(' ').trim()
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

async function main(): Promise<void> {
  loadEnv()
  const question = await readQuestion(process.argv)

  const ctx = await assemble()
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

main().catch((error: unknown) => {
  console.error(`\n运行失败：${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
})
