/**
 * Lightweight configuration assembly for SearchAgent.
 *
 * `createApp(profile)` mounts the fixed core services (llm/tools/web/hooks/
 * agent-loop) plus the providers and strategy plugins named by string id in the
 * profile. This replaces a hand-written ctx.use sequence; it is deliberately
 * not a cordis.yml / bundle / file loader.
 *
 * @module @search-agent/tui/app
 */

import { Context } from 'cordis'
import { LlmRuntime } from '@search-agent/core-llm'
import { ToolRegistry } from '@search-agent/core-tools'
import { WebRuntime } from '@search-agent/web'
import { AgentLoop, DefaultHooks } from '@search-agent/core-agent-loop'
import * as deepseek from '@search-agent/llm-deepseek'
import * as tavily from '@search-agent/web-search'
import * as deepseekSearch from '@search-agent/web-search-deepseek'
import * as bingRss from '@search-agent/web-search-bing-rss'
import * as webFetch from '@search-agent/web-fetch'
import * as toolWeb from '@search-agent/tool-web'
import * as intentStrategy from '@search-agent/core-intent'
import * as researchStrategy from '@search-agent/core-research'
import * as groundingStrategy from '@search-agent/core-grounding'
import * as planningStrategy from '@search-agent/core-planning'

/** A Cordis plugin module exporting name/inject/apply. */
interface PluginModule {
  readonly name: string
  readonly inject: readonly string[]
  readonly apply: (ctx: Context) => void
}

/** Turn a plugin module into a Cordis plugin object. */
function asPlugin(mod: PluginModule): { name: string; inject: string[]; apply: (ctx: Context) => void } {
  return { name: mod.name, inject: [...mod.inject], apply: mod.apply }
}

/** Typed profile: which adapter, providers, and strategies to enable. */
export interface AppProfile {
  /** LLM adapter id (defaults to `'deepseek'`). */
  readonly llmAdapter?: string
  /** Search provider ids to mount (defaults to `['tavily']`). */
  readonly searchProviders?: readonly string[]
  /** Fetch provider ids to mount (defaults to `['http-static']`). */
  readonly fetchProviders?: readonly string[]
  /** Strategy plugin ids to mount (empty until M2 strategies land). */
  readonly strategies?: readonly string[]
}

/** Static id to plugin table for LLM adapters. */
const LLM_ADAPTERS: Record<string, PluginModule> = {
  deepseek: deepseek as unknown as PluginModule,
}
/** Static id to plugin table for search providers. */
const SEARCH_PROVIDERS: Record<string, PluginModule> = {
  tavily: tavily as unknown as PluginModule,
  'deepseek-search': deepseekSearch as unknown as PluginModule,
  'bing-rss': bingRss as unknown as PluginModule,
}
/** Static id to plugin table for fetch providers. */
const FETCH_PROVIDERS: Record<string, PluginModule> = {
  'http-static': webFetch as unknown as PluginModule,
}
/** Static id to plugin table for strategy plugins. */
const STRATEGIES: Record<string, PluginModule> = {
  intent: intentStrategy as unknown as PluginModule,
  research: researchStrategy as unknown as PluginModule,
  grounding: groundingStrategy as unknown as PluginModule,
  planning: planningStrategy as unknown as PluginModule,
}

/** The default profile: DeepSeek + Tavily/DeepSeek-Search/Bing RSS, static fetch, all strategies. */
export const DEFAULT_PROFILE: AppProfile = {
  llmAdapter: 'deepseek',
  searchProviders: ['tavily', 'deepseek-search', 'bing-rss'],
  fetchProviders: ['http-static'],
  strategies: ['intent', 'research', 'grounding', 'planning'],
}

/**
 * Build and mount the app tree from a profile.
 *
 * @param profile - Which adapter/providers/strategies to mount.
 * @returns The mounted root Context.
 * @throws Error naming an unknown id when the profile references one.
 */
export async function createApp(profile: AppProfile = DEFAULT_PROFILE): Promise<Context> {
  const ctx = new Context()
  await ctx.use(LlmRuntime)
  await ctx.use(ToolRegistry)
  await ctx.use(WebRuntime)
  await ctx.use(DefaultHooks)
  await ctx.use(AgentLoop)

  const resolve = (table: Record<string, PluginModule>, id: string, kind: string): PluginModule => {
    const mod = table[id]
    if (!mod) throw new Error(`未知的 ${kind} id："${id}"`)
    return mod
  }

  await ctx.use(asPlugin(resolve(LLM_ADAPTERS, profile.llmAdapter ?? 'deepseek', 'LLM adapter')))
  for (const id of profile.searchProviders ?? []) {
    await ctx.use(asPlugin(resolve(SEARCH_PROVIDERS, id, '搜索 provider')))
  }
  for (const id of profile.fetchProviders ?? []) {
    await ctx.use(asPlugin(resolve(FETCH_PROVIDERS, id, '抓取 provider')))
  }
  for (const id of profile.strategies ?? []) {
    await ctx.use(asPlugin(resolve(STRATEGIES, id, '策略')))
  }

  await ctx.use(asPlugin(toolWeb as unknown as PluginModule))
  return ctx
}
