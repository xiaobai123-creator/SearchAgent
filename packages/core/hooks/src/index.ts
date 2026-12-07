/**
 * Strategy hook seam (`ctx.hooks`).
 *
 * This package owns the typed hook vocabulary and the `HooksService` contract
 * only. The agent loop *implements* and drives it; strategy plugins (intent
 * gate, budget, grounding, ...) register hooks and depend on this package
 * alone — never on the loop implementation package.
 *
 * @module @search-agent/core-hooks
 */

import { Service } from 'cordis'
import type { JsonObject } from '@search-agent/core-contracts'

/** A tool call requested by the model (mirrors the llm seam's ToolCall). */
export interface HookToolCall {
  readonly id: string
  readonly name: string
  readonly arguments: JsonObject
}

/**
 * Structural view of one conversation message, compatible with the llm seam's
 * message union. Kept structural (not imported) so `core/tools` can depend on
 * this package without pulling a `core/llm` dependency.
 */
export interface HookMessage {
  readonly role: 'system' | 'user' | 'assistant' | 'tool'
  readonly content?: string
  readonly toolCalls?: readonly HookToolCall[]
  readonly toolCallId?: string
  readonly name?: string
  /** Source URLs backing a tool message (projected from the tool result). */
  readonly citations?: readonly string[]
}

/** A citation surfaced from a tool result. */
export interface HookCitation {
  readonly url: string
  readonly title?: string
}

/**
 * Read-only snapshot of a run, passed to every hook. Recreated per hook
 * invocation so hooks always see current values.
 */
export interface RunState {
  /** 0-based index of the current LLM round (0 before the first request). */
  readonly iteration: number
  /** The conversation messages as of this moment (do not mutate). */
  readonly messages: readonly HookMessage[]
  /** Number of tool calls executed so far in this run. */
  readonly toolCallCount: number
  /** Epoch milliseconds when the run started (for wall-clock budget checks). */
  readonly startedAt: number
}

/** What a beforeRound hook may contribute this round. */
export interface BeforeRoundResult {
  /** Extra system text appended (temporarily) to this round's system prompt. */
  readonly systemAppend?: string
  /** Extra user messages appended to the conversation history. */
  readonly appendUserMessages?: readonly string[]
  /** When true, skip further tool use and force a final answer. */
  readonly forceAnswer?: boolean
  /** Directive used when `forceAnswer` is set; falls back to the loop default. */
  readonly forceAnswerDirective?: string
}

/** A beforeRound hook: inspect state, optionally inject or force an answer. */
export type BeforeRoundHook = (state: RunState) => BeforeRoundResult | undefined | void

/** Outcome of one tool execution. */
export interface HookToolOutcome {
  readonly ok: boolean
  /** Text given to the model (result content, or error description on failure). */
  readonly content: string
  /** Structured metadata on success. */
  readonly metadata?: JsonObject
}

/** Decision returned by a toolGate hook. */
export interface ToolGateDecision {
  readonly allow: boolean
  /** Human-readable reason, required when `allow` is false. */
  readonly reason?: string
}

/** A toolGate hook: allow or reject one tool call before it runs. */
export type ToolGateHook = (call: HookToolCall, state: RunState) => ToolGateDecision | undefined | void

/** A pure observer invoked after each tool execution. Cannot veto. */
export type AfterToolHook = (call: HookToolCall, outcome: HookToolOutcome, state: RunState) => void

/** Final context passed to postAnswer hooks. */
export interface FinalContext extends RunState {
  readonly answer: string
  readonly citations: readonly HookCitation[]
  /** How many postAnswer-driven revisions have already run in this run (0 on first finalize). */
  readonly revisionCount: number
}

/** What a postAnswer hook may request. */
export interface PostAnswerResult {
  /** When set, the loop runs one extra completion with this directive appended. */
  readonly requestRevision?: string
  /**
   * Whether the revision may call tools. Default false (tool-free revision).
   * When true, the loop appends the directive and re-enters the main loop,
   * still bounded by `maxIterations`.
   */
  readonly allowTools?: boolean
  /** Text appended to the final answer (for example a caveat note). */
  readonly appendToAnswer?: string
  /** Structured diagnostics merged into the run result (for example violations). */
  readonly diagnostics?: JsonObject
}

/** A postAnswer hook: optionally request one revision of the final answer. */
export type PostAnswerHook = (final: FinalContext) => PostAnswerResult | undefined | void

declare module 'cordis' {
  interface Context {
    hooks: HooksService
  }
}

/**
 * The hook service contract. Each `register*` returns a disposer; callers
 * should wrap registration in `ctx.effect(() => ctx.hooks.registerX(...))` so
 * the hook unwinds with the owning plugin.
 *
 * The `run*` methods are driven by the agent loop (the only caller); strategy
 * plugins use only the `register*` methods.
 */
export abstract class HooksService extends Service {
  /** Register a beforeRound hook (run in registration order). */
  abstract registerBeforeRound(hook: BeforeRoundHook): () => void
  /** Register a toolGate hook (first `allow:false` short-circuits). */
  abstract registerToolGate(hook: ToolGateHook): () => void
  /** Register an afterTool observer (all run, no veto). */
  abstract registerAfterTool(hook: AfterToolHook): () => void
  /** Register a postAnswer hook (first `requestRevision` short-circuits). */
  abstract registerPostAnswer(hook: PostAnswerHook): () => void

  /** Accumulate beforeRound results across all hooks, in registration order. */
  abstract runBeforeRound(state: RunState): Promise<BeforeRoundResult>
  /** Evaluate toolGate hooks; first `allow:false` wins, otherwise allow. */
  abstract checkToolGate(call: HookToolCall, state: RunState): Promise<ToolGateDecision>
  /** Run every afterTool observer in order; never vetoes or throws. */
  abstract runAfterTool(call: HookToolCall, outcome: HookToolOutcome, state: RunState): Promise<void>
  /** Evaluate postAnswer hooks; first `requestRevision` wins. */
  abstract runPostAnswer(final: FinalContext): Promise<PostAnswerResult | undefined>
}

export default HooksService
