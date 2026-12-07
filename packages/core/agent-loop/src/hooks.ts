/**
 * Concrete `HooksService` implementation owned by the agent-loop package.
 *
 * Keeps four ordered hook lists and implements the run semantics: beforeRound
 * accumulates injections in registration order, toolGate and postAnswer
 * short-circuit on the first decisive result, afterTool runs every observer.
 * Strategy plugins never import this class; they use `ctx.hooks`.
 *
 * @module @search-agent/core-agent-loop/hooks
 */

import type { Context } from 'cordis'
import {
  HooksService,
} from '@search-agent/core-hooks'
import type {
  RunState,
  HookToolCall,
  HookToolOutcome,
  BeforeRoundHook,
  BeforeRoundResult,
  ToolGateHook,
  ToolGateDecision,
  AfterToolHook,
  PostAnswerHook,
  FinalContext,
  PostAnswerResult,
} from '@search-agent/core-hooks'

/** The default hook registry the loop drives. */
export class DefaultHooks extends HooksService {
  private readonly beforeRoundHooks: BeforeRoundHook[] = []
  private readonly toolGateHooks: ToolGateHook[] = []
  private readonly afterToolHooks: AfterToolHook[] = []
  private readonly postAnswerHooks: PostAnswerHook[] = []

  constructor(ctx: Context) {
    super(ctx, 'hooks')
  }

  registerBeforeRound(hook: BeforeRoundHook): () => void {
    this.beforeRoundHooks.push(hook)
    return () => {
      const index = this.beforeRoundHooks.indexOf(hook)
      if (index >= 0) this.beforeRoundHooks.splice(index, 1)
    }
  }

  registerToolGate(hook: ToolGateHook): () => void {
    this.toolGateHooks.push(hook)
    return () => {
      const index = this.toolGateHooks.indexOf(hook)
      if (index >= 0) this.toolGateHooks.splice(index, 1)
    }
  }

  registerAfterTool(hook: AfterToolHook): () => void {
    this.afterToolHooks.push(hook)
    return () => {
      const index = this.afterToolHooks.indexOf(hook)
      if (index >= 0) this.afterToolHooks.splice(index, 1)
    }
  }

  registerPostAnswer(hook: PostAnswerHook): () => void {
    this.postAnswerHooks.push(hook)
    return () => {
      const index = this.postAnswerHooks.indexOf(hook)
      if (index >= 0) this.postAnswerHooks.splice(index, 1)
    }
  }

  async runBeforeRound(state: RunState): Promise<BeforeRoundResult> {
    const systemParts: string[] = []
    const userMessages: string[] = []
    let forceAnswer = false
    for (const hook of [...this.beforeRoundHooks]) {
      const result = await hook(state)
      if (!result) continue
      if (result.systemAppend) systemParts.push(result.systemAppend)
      if (result.appendUserMessages) userMessages.push(...result.appendUserMessages)
      if (result.forceAnswer) {
        forceAnswer = true
        // First forceAnswer wins; do not consult later hooks for further injection.
        break
      }
    }
    return {
      ...(systemParts.length > 0 ? { systemAppend: systemParts.join('\n\n') } : {}),
      ...(userMessages.length > 0 ? { appendUserMessages: userMessages } : {}),
      ...(forceAnswer ? { forceAnswer } : {}),
    }
  }

  async checkToolGate(call: HookToolCall, state: RunState): Promise<ToolGateDecision> {
    for (const hook of [...this.toolGateHooks]) {
      const decision = await hook(call, state)
      if (decision && !decision.allow) {
        return { allow: false, reason: decision.reason ?? '工具调用被策略拒绝。' }
      }
    }
    return { allow: true }
  }

  async runAfterTool(call: HookToolCall, outcome: HookToolOutcome, state: RunState): Promise<void> {
    for (const hook of [...this.afterToolHooks]) {
      try {
        hook(call, outcome, state)
      } catch {
        // Observers must never break the loop; swallow and continue.
      }
    }
  }

  async runPostAnswer(final: FinalContext): Promise<PostAnswerResult | undefined> {
    for (const hook of [...this.postAnswerHooks]) {
      const result = await hook(final)
      if (result?.requestRevision) {
        return { requestRevision: result.requestRevision }
      }
    }
    return undefined
  }
}

export default DefaultHooks
