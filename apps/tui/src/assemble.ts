/**
 * Assemble the Cordis plugin tree for one SearchAgent run.
 *
 * Mount order is service plugins first (they register the ctx services), then
 * providers, then consumers. Cordis `inject` additionally gates each
 * provider/consumer on the services it names, so this order is a convenience,
 * not a correctness requirement.
 *
 * @module @search-agent/tui/assemble
 */

import { Context } from 'cordis'
import { LlmRuntime } from '@search-agent/core-llm'
import { ToolRegistry } from '@search-agent/core-tools'
import { WebRuntime } from '@search-agent/web'
import { AgentLoop } from '@search-agent/core-agent-loop'
import * as deepseek from '@search-agent/llm-deepseek'
import * as tavily from '@search-agent/web-search'
import * as webFetch from '@search-agent/web-fetch'
import * as toolWeb from '@search-agent/tool-web'

/** Turn an apply/inject/name module into a Cordis plugin object. */
function asPlugin(mod: { name: string; inject: readonly string[]; apply: (ctx: Context) => void }) {
  return { name: mod.name, inject: [...mod.inject], apply: mod.apply }
}

/**
 * Build and mount the full plugin tree.
 *
 * @returns The mounted root Context.
 */
export async function assemble(): Promise<Context> {
  const ctx = new Context()
  await ctx.use(LlmRuntime)
  await ctx.use(ToolRegistry)
  await ctx.use(WebRuntime)
  await ctx.use(AgentLoop)
  await ctx.use(asPlugin(deepseek))
  await ctx.use(asPlugin(tavily))
  await ctx.use(asPlugin(webFetch))
  await ctx.use(asPlugin(toolWeb))
  return ctx
}
