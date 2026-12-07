/**
 * Adaptive research budget strategy.
 *
 * Budget numbers are fixed to the prior project's measured values (do not
 * self-tune): search cap 6, fetch cap 6 (counted separately), wall clock 90s,
 * soft budget from the 2nd search/fetch, effective-body threshold 80 chars,
 * and 2 consecutive no-new-evidence rounds force a finish.
 *
 * Counters live per run. `toolGate` injects the current counters into a
 * reserved `__research` argument key so `afterTool` (which only receives the
 * call arguments) can read the count of the call it is observing without any
 * loop change. Depends only on core-contracts and core-hooks.
 *
 * @module @search-agent/core-research
 */

import type { Context } from 'cordis'
import type {} from '@search-agent/core-hooks'
import type { HookToolCall, HookToolOutcome, RunState } from '@search-agent/core-hooks'
import { normalizeUrl } from '@search-agent/core-contracts'

/** Cordis plugin name. */
export const name = 'research'
/** The seam this strategy registers into. */
export const inject = ['hooks']

/** Fixed budget constants (prior project's measured values). */
export const BUDGET = {
  searchCap: 6,
  fetchCap: 6,
  totalMs: 90_000,
  softFromCall: 2,
  effectiveBodyChars: 80,
  noNewEvidenceLimit: 2,
} as const

interface RunBudget {
  searchCalls: number
  fetchCalls: number
  uniqueUrls: Set<string>
  seenQueries: Set<string>
  seenFetchUrls: Set<string>
  noNewStreak: number
  finished: boolean
}

function newBudget(): RunBudget {
  return {
    searchCalls: 0,
    fetchCalls: 0,
    uniqueUrls: new Set(),
    seenQueries: new Set(),
    seenFetchUrls: new Set(),
    noNewStreak: 0,
    finished: false,
  }
}

/** Normalize a search query for duplicate detection. */
function normalizeQuery(query: string): string {
  return query.trim().toLowerCase().replace(/\s+/g, ' ')
}

/**
 * Register the budget hooks.
 *
 * @param ctx - The plugin context (needs `ctx.hooks`).
 */
export function apply(ctx: Context): void {
  const budgets = new Map<number, RunBudget>()
  const budgetOf = (startedAt: number): RunBudget => {
    let budget = budgets.get(startedAt)
    if (!budget) {
      budget = newBudget()
      budgets.set(startedAt, budget)
    }
    return budget
  }

  ctx.effect(() => {
    const disposeGate = ctx.hooks.registerToolGate((call: HookToolCall, state: RunState) => {
      const budget = budgetOf(state.startedAt)
      if (call.name === 'web_search') {
        const query = typeof call.arguments['query'] === 'string' ? (call.arguments['query'] as string) : ''
        const key = normalizeQuery(query)
        if (key !== '' && budget.seenQueries.has(key)) {
          return { allow: false, reason: `重复搜索已拒绝：「${query}」此前已检索过，请改用其他查询或基于已有结果作答。` }
        }
        return { allow: true }
      }
      if (call.name === 'web_fetch') {
        const url = typeof call.arguments['url'] === 'string' ? (call.arguments['url'] as string) : ''
        const key = normalizeUrl(url)
        if (key !== '' && budget.seenFetchUrls.has(key)) {
          return { allow: false, reason: `重复抓取已拒绝：${url} 此前已抓取过，请基于已有正文作答。` }
        }
        return { allow: true }
      }
      return { allow: true }
    })

    const disposeAfter = ctx.hooks.registerAfterTool((call: HookToolCall, outcome: HookToolOutcome, state: RunState) => {
      const budget = budgetOf(state.startedAt)
      if (call.name === 'web_search') {
        budget.searchCalls += 1
        const query = typeof call.arguments['query'] === 'string' ? (call.arguments['query'] as string) : ''
        budget.seenQueries.add(normalizeQuery(query))
        let newCount = 0
        const citations = outcome.metadata?.['citations']
        if (Array.isArray(citations)) {
          for (const entry of citations) {
            if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
              const url = entry['url']
              if (typeof url === 'string') {
                const key = normalizeUrl(url)
                if (!budget.uniqueUrls.has(key)) {
                  budget.uniqueUrls.add(key)
                  newCount += 1
                }
              }
            }
          }
        }
        budget.noNewStreak = newCount > 0 ? 0 : budget.noNewStreak + 1
      } else if (call.name === 'web_fetch') {
        budget.fetchCalls += 1
        const url = typeof call.arguments['url'] === 'string' ? (call.arguments['url'] as string) : ''
        const key = normalizeUrl(url)
        budget.seenFetchUrls.add(key)
        if (!budget.uniqueUrls.has(key)) budget.uniqueUrls.add(key)
        const bodyChars = typeof outcome.metadata?.['bodyChars'] === 'number' ? (outcome.metadata['bodyChars'] as number) : 0
        const effective = outcome.ok && bodyChars >= BUDGET.effectiveBodyChars
        budget.noNewStreak = effective ? 0 : budget.noNewStreak + 1
      }
    })

    const disposeBefore = ctx.hooks.registerBeforeRound((state: RunState) => {
      const budget = budgetOf(state.startedAt)
      const elapsedMs = Date.now() - state.startedAt
      const remainingS = Math.max(0, Math.ceil((BUDGET.totalMs - elapsedMs) / 1000))
      const totalCalls = budget.searchCalls + budget.fetchCalls

      // Hard stops: wall clock, caps, or repeated no-new-evidence.
      if (elapsedMs >= BUDGET.totalMs) {
        return { forceAnswer: true, forceAnswerDirective: '已接近时间预算上限，请基于现有信息作答。' }
      }
      if (totalCalls > 0 && budget.noNewStreak >= BUDGET.noNewEvidenceLimit) {
        return { forceAnswer: true, forceAnswerDirective: '请基于已有信息作答。' }
      }
      if (budget.searchCalls >= BUDGET.searchCap && budget.fetchCalls >= BUDGET.fetchCap) {
        return { forceAnswer: true, forceAnswerDirective: '已达到检索次数上限，请基于已有信息作答。' }
      }

      // Soft guidance from the 2nd search/fetch on, with concrete counters.
      if (totalCalls >= BUDGET.softFromCall) {
        const guidance =
          `【检索预算】已用搜索 ${budget.searchCalls}/${BUDGET.searchCap} 次、抓取 ${budget.fetchCalls}/${BUDGET.fetchCap} 次，` +
          `唯一 URL ${budget.uniqueUrls.size} 个，连续无新增 ${budget.noNewStreak} 次，剩余约 ${remainingS} 秒。` +
          `请优先抓取关键页面并尽快收敛作答，避免重复检索。`
        return { systemAppend: guidance }
      }
      return undefined
    })

    return () => {
      disposeGate()
      disposeAfter()
      disposeBefore()
    }
  })
}

export default apply
