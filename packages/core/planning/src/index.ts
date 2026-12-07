/**
 * Fuzzy query planning strategy.
 *
 * For origin / meme / homophone / nickname questions, inject a planning
 * directive via `beforeRound` systemAppend on the first round so the model
 * rewrites the vague question into 2-3 complementary searches with time
 * qualifiers before retrieving. No extra LLM call.
 *
 * Depends only on core-contracts and core-hooks.
 *
 * @module @search-agent/core-planning
 */

import type { Context } from 'cordis'
import type {} from '@search-agent/core-hooks'
import type { RunState } from '@search-agent/core-hooks'
import { classifyQuestion } from '@search-agent/core-contracts'

/** Cordis plugin name. */
export const name = 'planning'
/** The seam this strategy registers into. */
export const inject = ['hooks']

/** Current year + month as `YYYY年M月`, for freshness qualifiers. */
function currentYearMonth(now = new Date()): string {
  return `${now.getFullYear()}年${now.getMonth() + 1}月`
}

/**
 * Build the planning systemAppend for a question (exported for tests).
 *
 * @param now - Reference date (defaults to today) for the year/month qualifier.
 */
export function buildPlanningDirective(now = new Date()): string {
  const ym = currentYearMonth(now)
  return (
    '该问题涉及网络热梗/出处类模糊表述。首次检索前先在可见回答中用一两句说明：' +
    '任务类型、1~3 个候选理解、2~3 个拟搜索词、想要的产物（图片/视频/链接/解释）。' +
    '搜索词应互补组合：精确短语、人物+梗、出处/原视频/最早/梗解释、可能的同音字或正确实体名，' +
    `并加上当前时间限定词（如 ${ym}）提升新鲜度。` +
    '候选理解只用于构造搜索，不得直接当作事实回答；根据第一轮结果决定是否继续，不机械执行全部查询。' +
    '多个说法时用「常见说法是…」「可能指…」「尚未找到可核验的一手出处…」等措辞，并附真实来源，不把不确定内容写成确定事实。'
  )
}

function firstUserMessage(state: RunState): string {
  return state.messages.find((message) => message.role === 'user')?.content ?? ''
}

/**
 * Register the planning directive hook (first round only, origin questions only).
 *
 * @param ctx - The plugin context (needs `ctx.hooks`).
 */
export function apply(ctx: Context): void {
  ctx.effect(() =>
    ctx.hooks.registerBeforeRound((state: RunState) => {
      // Only the very first round, before any tool call.
      if (state.iteration !== 0 || state.toolCallCount !== 0) return undefined
      const question = firstUserMessage(state)
      const classification = classifyQuestion(question)
      if (!classification.required || !classification.categories.origin) return undefined
      return { systemAppend: buildPlanningDirective() }
    }),
  )
}

export default apply
