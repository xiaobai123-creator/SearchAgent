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

/** Cordis plugin name. */
export const name = 'intent'
/** The seam this strategy registers into. */
export const inject = ['hooks']

/** Result of the deterministic classifier. */
export interface IntentVerdict {
  /** True when the question should be answered without retrieval (e.g. a greeting). */
  readonly casual: boolean
  /** True when retrieval is required. */
  readonly required: boolean
  /** True when the question contains an explicit URL worth fetching first. */
  readonly preferFetch: boolean
}

/** Greeting / small-talk patterns (English + Chinese), matched case-insensitively. */
const CASUAL_PATTERNS: readonly RegExp[] = [
  /^\s*(你好|您好|嗨|哈喽|哈啰|在吗|谢谢|多谢|感谢|再见|拜拜|晚安|早上好|中午好|下午好|晚上好)[!！。.\s]*$/i,
  /^\s*(hi|hello|hey|thanks|thank you|bye|good morning|good night)[!. ]*$/i,
]

/** Time-sensitivity markers. */
const FRESHNESS = /最新|近期|最近|今天|昨天|今日|当前|实时|新闻|刚刚|峰会|APEC|now|latest|today|yesterday|current|breaking|recent/i
/** Release / announcement markers. */
const RELEASE = /发布|更新|公告|版本|release|released|announce|changelog|version/i
/** Provenance / origin markers. */
const ORIGIN = /出处|溯源|最早|原视频|源头|梗|热梗|origin|source of|earliest|meme/i
/** Media-artifact markers. */
const ARTIFACT = /图片|动图|gif|图|表情包|视频|链接|网址|网页版|image|picture|video|link|url|web version/i
/** Explicit http(s) URL. */
const EXPLICIT_URL = /https?:\/\/[^\s]+/i

/**
 * Classify a question deterministically.
 *
 * @param question - The user's question.
 * @returns The verdict: casual vs required, and whether it carries an explicit URL.
 */
export function classifyIntent(question: string): IntentVerdict {
  const text = question.trim()
  const casual = CASUAL_PATTERNS.some((pattern) => pattern.test(text))
  const preferFetch = EXPLICIT_URL.test(text)
  const required =
    preferFetch || FRESHNESS.test(text) || RELEASE.test(text) || ORIGIN.test(text) || ARTIFACT.test(text)
  return { casual, required: required && !casual, preferFetch }
}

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
