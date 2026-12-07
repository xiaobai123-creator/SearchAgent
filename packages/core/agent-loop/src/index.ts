/**
 * Minimal agent loop (`ctx.agentLoop`).
 *
 * One run is: assemble the message list, ask the LLM, and while the assistant
 * requests tool calls, execute each tool and append the assistant message plus
 * one tool message per call id (a complete message group) before asking again.
 * The loop stops when the assistant answers without tool calls, or when
 * `maxIterations` is exhausted, in which case it injects a directive to answer
 * from what is already known and makes one final, tool-free request.
 *
 * Correctness of message history is the point: every assistant message that
 * carries `toolCalls` is immediately followed by a `tool` message for every one
 * of those ids — including failed tools, which get a readable error string —
 * so a provider never sees a dangling tool call (an HTTP 400 cause).
 *
 * @module @search-agent/core-agent-loop
 */

import { Context, Service } from 'cordis'
import type { JsonObject } from '@search-agent/core-contracts'
import type {
  AssistantMessage,
  LlmAdapterId,
  LlmMessage,
  LlmRequest,
  LlmResponse,
  LlmToolSchema,
  ToolCall,
} from '@search-agent/core-llm'
import { LlmInvalidRequestError } from '@search-agent/core-llm'
import type { ToolRegistry } from '@search-agent/core-tools'
import type {
  RunState,
  HookMessage,
  HookToolCall,
  HookToolOutcome,
  FinalContext,
  PostAnswerResult,
} from '@search-agent/core-hooks'

export type { LlmAdapterId }

/** Default hard cap on LLM round-trips in a single run. */
export const DEFAULT_MAX_ITERATIONS = 12

/** A citation surfaced from tool results, for the final answer. */
export interface Citation {
  readonly url: string
  readonly title?: string
}

/** One agent run's result. */
export interface AgentRunResult {
  /** The assistant's final answer text. */
  readonly answer: string
  /** De-duplicated citations collected from tool results. */
  readonly citations: readonly Citation[]
  /** Number of LLM round-trips used. */
  readonly iterations: number
  /** Structured diagnostics surfaced by strategy hooks (for example groundingViolations). */
  readonly diagnostics?: JsonObject
}

/** Options for one run. */
export interface AgentRunOptions {
  /** System prompt prepended to the conversation. */
  readonly system?: string
  /** Hard cap on LLM round-trips; defaults to {@link DEFAULT_MAX_ITERATIONS}. */
  readonly maxIterations?: number
  /** Optional adapter id; defaults to the sole LLM adapter. */
  readonly adapterId?: LlmAdapterId
  /** Cooperative cancellation. */
  readonly signal?: AbortSignal
}

/** The directive injected when the iteration cap is hit. */
const FORCE_ANSWER_DIRECTIVE =
  '已达到最大工具调用轮数上限。请不要再调用任何工具，直接基于以上已获得的信息给出最终回答。'

/** Replacement body when a tool message trips a 400 invalid_request_error. */
const OVERSIZED_TOOL_BODY = '正文过长或含不可解析字符，已省略'

/** Project the llm message list to the structural view hooks receive. */
function toHookMessages(messages: readonly LlmMessage[]): HookMessage[] {
  return messages.map((message) => {
    switch (message.role) {
      case 'system':
      case 'user':
        return { role: message.role, content: message.content }
      case 'assistant':
        return {
          role: 'assistant',
          content: message.content,
          ...(message.toolCalls
            ? { toolCalls: message.toolCalls.map((call) => ({ id: call.id, name: call.name, arguments: call.arguments })) }
            : {}),
        }
      case 'tool':
        return { role: 'tool', content: message.content, toolCallId: message.toolCallId, ...(message.name ? { name: message.name } : {}) }
    }
  })
}

/** Project one llm ToolCall to the hook view. */
function toHookCall(call: ToolCall): HookToolCall {
  return { id: call.id, name: call.name, arguments: call.arguments }
}

declare module 'cordis' {
  interface Context {
    agentLoop: AgentLoop
  }
}

/** Convert registered tool definitions into the schema list the model expects. */
function toSchemas(tools: ToolRegistry): LlmToolSchema[] {
  return tools.definitionsList().map((definition) => ({
    name: definition.name,
    description: definition.description,
    parameters: definition.parameters,
  }))
}

/** Collect citations from a tool result's `citations` metadata, if present. */
function collectCitations(metadata: JsonObject | undefined, into: Citation[]): void {
  const raw = metadata?.['citations']
  if (!Array.isArray(raw)) return
  for (const entry of raw) {
    if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
      const url = entry['url']
      if (typeof url === 'string' && url.length > 0) {
        const title = entry['title']
        into.push(typeof title === 'string' ? { url, title } : { url })
      }
    }
  }
}

/**
 * The agent loop service. Depends on `llm` and `tools` services being present.
 */
export class AgentLoop extends Service {
  /** Required services: the loop reads `ctx.llm`, `ctx.tools`, and `ctx.hooks`. */
  static inject = ['llm', 'tools', 'hooks']

  constructor(ctx: Context) {
    super(ctx, 'agentLoop')
  }

  /**
   * Run one question to a final answer.
   *
   * @param question - The user's question.
   * @param options - System prompt, iteration cap, adapter id, cancellation.
   * @returns The answer, collected citations, and iterations used.
   */
  async run(question: string, options: AgentRunOptions = {}): Promise<AgentRunResult> {
    const maxIterations = options.maxIterations ?? DEFAULT_MAX_ITERATIONS
    if (!Number.isInteger(maxIterations) || maxIterations <= 0) {
      throw new Error(`maxIterations 必须是正整数，收到 ${maxIterations}`)
    }

    const startedAt = Date.now()
    const messages: LlmMessage[] = []
    if (options.system !== undefined) {
      messages.push({ role: 'system', content: options.system })
    }
    messages.push({ role: 'user', content: question })

    const citations: Citation[] = []
    let iterations = 0
    let toolCallCount = 0
    let revisionCount = 0
    let allowToolsRevisionUsed = false
    let toolfreeRevisionUsed = false
    const answerNotes: string[] = []
    const diagnostics: JsonObject = {}

    /** Current run state snapshot for hook calls. */
    const snapshot = (): RunState => ({
      iteration: iterations,
      messages: toHookMessages(messages),
      toolCallCount,
      startedAt,
    })

    /**
     * Call the model. If it rejects with a 400 invalid_request_error and the
     * last message is a tool result (the typical malformed-content case),
     * replace that tool body with a placeholder and retry once. Any other
     * failure, or a non-tool tail, propagates unchanged.
     */
    const completeWithSelfHeal = async (
      build: () => LlmRequest,
    ): Promise<LlmResponse> => {
      try {
        return await this.ctx.llm.complete(build(), options.adapterId)
      } catch (error) {
        const last = messages[messages.length - 1]
        if (error instanceof LlmInvalidRequestError && last && last.role === 'tool') {
          // Replace the trailing tool body in the base history, then rebuild the
          // request (so any per-round system overlay is reapplied) and retry.
          messages[messages.length - 1] = { ...last, content: OVERSIZED_TOOL_BODY }
          return this.ctx.llm.complete(build(), options.adapterId)
        }
        throw error
      }
    }

    /** Run postAnswer hooks, recording any answer-note/diagnostic they return. */
    const runPost = async (answer: string): Promise<PostAnswerResult | undefined> => {
      const finalContext: FinalContext = {
        ...snapshot(),
        answer,
        citations: dedupeCitations(citations),
        revisionCount,
      }
      const result = await this.ctx.hooks.runPostAnswer(finalContext)
      if (result?.appendToAnswer) answerNotes.push(result.appendToAnswer)
      if (result?.diagnostics) Object.assign(diagnostics, result.diagnostics)
      return result
    }

    /** Build the final result, applying any accumulated answer notes. */
    const finish = (answer: string): AgentRunResult => ({
      answer: answerNotes.length > 0 ? `${answer}\n\n${answerNotes.join('\n')}` : answer,
      citations: dedupeCitations(citations),
      iterations,
      ...(Object.keys(diagnostics).length > 0 ? { diagnostics } : {}),
    })

    /**
     * Process a produced answer exactly once against postAnswer hooks.
     * - `allowTools` revision + unused: signal the caller to re-enter the loop.
     * - tool-free revision + unused: run one completion, observe it once, result.
     * - otherwise: result.
     */
    const processAnswer = async (
      answer: string,
    ): Promise<{ kind: 'result'; result: AgentRunResult } | { kind: 'reenter' }> => {
      const revision = await runPost(answer)
      if (revision?.requestRevision && revision.allowTools && !allowToolsRevisionUsed) {
        allowToolsRevisionUsed = true
        revisionCount += 1
        messages.push({ role: 'user', content: revision.requestRevision })
        return { kind: 'reenter' }
      }
      if (revision?.requestRevision && !revision.allowTools && !toolfreeRevisionUsed) {
        toolfreeRevisionUsed = true
        revisionCount += 1
        messages.push({ role: 'user', content: revision.requestRevision })
        const revised = await completeWithSelfHeal(
          () => ({
            messages,
            ...(options.signal ? { signal: options.signal } : {}),
          }),
        )
        const revisedAnswer = revised.message.content
        await runPost(revisedAnswer) // observe the revised answer once
        return { kind: 'result', result: finish(revisedAnswer) }
      }
      return { kind: 'result', result: finish(answer) }
    }

    /** Force a final tool-free answer with an optional custom directive (once). */
    const forceFinish = async (directive: string): Promise<AgentRunResult> => {
      messages.push({ role: 'user', content: directive })
      const forced = await completeWithSelfHeal(
        () => ({
          messages,
          ...(options.signal ? { signal: options.signal } : {}),
        }),
      )
      // In a forced (tool-free) turn there are no tools to re-enter with, so a
      // reenter request degrades to a plain result.
      const settled = await processAnswer(forced.message.content)
      return settled.kind === 'result' ? settled.result : finish(forced.message.content)
    }

    while (iterations < maxIterations) {
      // beforeRound: accumulate injections across all hooks for this round.
      const round = await this.ctx.hooks.runBeforeRound(snapshot())
      if (round.forceAnswer) {
        return forceFinish(round.forceAnswerDirective ?? FORCE_ANSWER_DIRECTIVE)
      }
      if (round.appendUserMessages) {
        for (const text of round.appendUserMessages) {
          messages.push({ role: 'user', content: text })
        }
      }

      iterations += 1
      const tools = toSchemas(this.ctx.tools)
      // A per-round system overlay (does not mutate history; avoids ballooning).
      // Computed inside the builder so a self-heal retry reapplies it to the
      // updated base history.
      const outbound = (): LlmMessage[] =>
        round.systemAppend
          ? messages.map((message) =>
              message.role === 'system'
                ? { ...message, content: `${message.content}\n\n${round.systemAppend}` }
                : message,
            )
          : messages
      const response = await completeWithSelfHeal(
        () => ({
          messages: outbound(),
          ...(tools.length > 0 ? { tools } : {}),
          ...(options.signal ? { signal: options.signal } : {}),
        }),
      )

      const assistant = response.message
      messages.push(assistant)

      const toolCalls = assistant.toolCalls ?? []
      if (toolCalls.length === 0) {
        const settled = await processAnswer(assistant.content)
        if (settled.kind === 'reenter') continue
        return settled.result
      }

      // toolGate: reject before execution; afterTool: observe after. Both keep
      // the message group complete and in original call order.
      const outcomes = await Promise.all(
        toolCalls.map(async (call) => {
          const gate = await this.ctx.hooks.checkToolGate(toHookCall(call), snapshot())
          if (!gate.allow) {
            return { ok: false as const, error: gate.reason ?? '工具调用被策略拒绝。' }
          }
          const outcome = await this.ctx.tools.execute(call.name, call.arguments, options.signal)
          const hookOutcome: HookToolOutcome = outcome.ok
            ? { ok: true, content: outcome.result.content, ...(outcome.result.metadata ? { metadata: outcome.result.metadata } : {}) }
            : { ok: false, content: `工具执行失败: ${outcome.error}` }
          await this.ctx.hooks.runAfterTool(toHookCall(call), hookOutcome, snapshot())
          return outcome
        }),
      )
      toolCalls.forEach((call, index) => {
        const outcome = outcomes[index]!
        toolCallCount += 1
        if (outcome.ok) {
          collectCitations(outcome.result.metadata, citations)
          messages.push({
            role: 'tool',
            toolCallId: call.id,
            name: call.name,
            content: outcome.result.content,
          })
        } else {
          messages.push({
            role: 'tool',
            toolCallId: call.id,
            name: call.name,
            content: `工具执行失败: ${outcome.error}`,
          })
        }
      })
    }

    // Cap reached: force a final, tool-free answer so we always terminate.
    return forceFinish(FORCE_ANSWER_DIRECTIVE)

  }
}

/** De-duplicate citations by URL, keeping the first title seen. */
function dedupeCitations(citations: readonly Citation[]): Citation[] {
  const seen = new Map<string, Citation>()
  for (const citation of citations) {
    if (!seen.has(citation.url)) {
      seen.set(citation.url, citation)
    }
  }
  return [...seen.values()]
}

/** Re-export the tool-call type for adapters and tests. */
export type { ToolCall, AssistantMessage }

export { DefaultHooks } from './hooks.ts'

export default AgentLoop
