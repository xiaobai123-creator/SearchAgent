/**
 * Intent gate strategy (deterministic vocabulary gate).
 *
 * A no-LLM classifier looks at the first user message and decides whether the
 * question *requires* retrieval. For time-sensitive / release / origin /
 * media-artifact questions and explicit URLs it is `required`; pleasantries are
 * not. When a required question is answered with no tool call, the gate blocks
 * once by requesting a tool-requiring revision (`allowTools: true`). If the
 * corrected answer still used no tools, the answer proceeds with a caveat note.
 *
 * Depends only on core-contracts and core-hooks.
 *
 * @module @search-agent/core-intent
 */

import type { Context } from 'cordis'
import type {} from '@search-agent/core-hooks'
import type { FinalContext, RunState } from '@search-agent/core-hooks'
import { classifyQuestion } from '@search-agent/core-contracts'
import type { QuestionClassification } from '@search-agent/core-contracts'

/** Cordis plugin name. */
export const name = 'intent'
/** The seam this strategy registers into. */
export const inject = ['hooks']

/** Re-export the shared classifier as the intent verdict for backward compatibility. */
export type IntentVerdict = QuestionClassification
/** Deterministic classifier (delegates to the shared core-contracts implementation). */
export const classifyIntent = classifyQuestion

/** First user message content in a run, if any. */
function firstUserMessage(state: RunState): string {
  const user = state.messages.find((message) => message.role === 'user')
  return user?.content ?? ''
}

/** Per-run tracked state, keyed by startedAt (one run per loop call). */
interface RunTrack {
  verdict: IntentVerdict
  intercepted: boolean
}

/**
 * Register the intent gate: track each run's verdict and block once when a
 * required question is answered without any tool call.
 *
 * @param ctx - The plugin context (needs `ctx.hooks`).
 */
export function apply(ctx: Context): void {
  const tracks = new Map<number, RunTrack>()

  ctx.effect(() => {
    const disposePost = ctx.hooks.registerPostAnswer((final: FinalContext) => {
      const track = tracks.get(final.startedAt) ?? {
        verdict: classifyIntent(firstUserMessage(final)),
        intercepted: false,
      }
      tracks.set(final.startedAt, track)

      if (!track.verdict.required) return undefined

      // "No tool call" is visible as zero assistant tool_calls and zero tool
      // messages in the history at finalize time.
      const usedTools = final.messages.some((message) => message.role === 'tool')
      if (usedTools) return undefined

      if (!track.intercepted) {
        track.intercepted = true
        return {
          requestRevision: '该问题具有时效性/需要最新信息，请先使用 web_search 检索（必要时用 web_fetch 抓取正文）后再作答。',
          allowTools: true,
        }
      }
      // Already intercepted once and still no tools: allow, but note the caveat.
      return { appendToAnswer: '（可能不含最新信息）' }
    })

    return disposePost
  })
}

export default apply
