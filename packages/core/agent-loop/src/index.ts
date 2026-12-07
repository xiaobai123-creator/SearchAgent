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

/** Per-provider summary carried on a search step. */
export interface StepProviderStatus {
  readonly id: string
  readonly state: 'success' | 'empty' | 'error' | 'disabled'
  readonly count: number
  readonly error_type?: string
  readonly reason?: string
}

/** One disclosure step for the TUI (search / fetch / other tool / stop). */
export interface AgentStep {
  /** 1-based position. */
  readonly index: number
  readonly type: 'search' | 'fetch' | 'tool' | 'stop'
  readonly toolName: string
  readonly query?: string
  readonly url?: string
  /** Search only: per-provider four-state summary. */
  readonly providers?: readonly StepProviderStatus[]
  readonly sourceCount?: number
  readonly title?: string
  /** Fetch only: final URL after redirects. */
  readonly finalUrl?: string
  readonly statusCode?: number
  readonly bodyChars?: number
  /** Fetch only: total / verified media asset counts. */
  readonly assetCount?: number
  readonly verifiedCount?: number
  /** Wall-clock duration of the tool call, ms. */
  readonly elapsedMs: number
  readonly ok: boolean
  /** Failure/rejection reason when `ok` is false. */
  readonly error?: string
}

/** Why the run stopped. */
export type AgentStopReason = 'answered' | 'forced' | 'maxIterations'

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
  /** Why the run stopped. */
  readonly stopReason: AgentStopReason
  /** Per-step disclosure data for the TUI. */
  readonly steps: readonly AgentStep[]
  /** Updated conversation history (for multi-turn continuation). */
  readonly messages: readonly LlmMessage[]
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
  /** Prior conversation history to continue from (multi-turn). */
  readonly history?: readonly LlmMessage[]
  /** Called once per completed step (including gate-rejected calls) for live UI. */
  readonly onStep?: (step: AgentStep) => void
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
        return {
          role: 'tool',
          content: message.content,
          toolCallId: message.toolCallId,
          ...(message.name ? { name: message.name } : {}),
          ...(message.citations ? { citations: message.citations } : {}),
        }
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

/** Extract the flat citation URL list from a tool result's metadata. */
function citationsFromMetadata(metadata: JsonObject | undefined): string[] {
  const raw = metadata?.['citations']
  if (!Array.isArray(raw)) return []
  const urls: string[] = []
  for (const entry of raw) {
    if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
      const url = entry['url']
      if (typeof url === 'string' && url.length > 0) urls.push(url)
    }
  }
  return urls
}

/** Outcome shape produced for one tool call inside the loop (executed or gated). */
interface CallOutcome {
  ok: boolean
  error?: string | undefined
  elapsedMs: number
  metadata?: JsonObject | undefined
  gated: boolean
  result?: { content: string; metadata?: JsonObject } | undefined
}

/**
 * Build a disclosure step from one tool call and its outcome. Search/fetch get
 * fields projected from the tool result metadata; a gate rejection is a
 * distinct `ok:false` step.
 */
function stepFromCall(call: ToolCall, outcome: CallOutcome): Omit<AgentStep, 'index'> {
  const meta = outcome.metadata
  const kind = meta?.['kind']
  // Fall back to the tool name when metadata is absent (e.g. a gate rejection
  // or a failed call), so a rejected web_search still reads as a "search" step.
  const type: AgentStep['type'] =
    kind === 'search'
      ? 'search'
      : kind === 'fetch'
        ? 'fetch'
        : call.name === 'web_search'
          ? 'search'
          : call.name === 'web_fetch'
            ? 'fetch'
            : 'tool'
  const base: Omit<AgentStep, 'index'> = {
    type,
    toolName: call.name,
    elapsedMs: outcome.elapsedMs,
    ok: outcome.ok,
    ...(outcome.error ? { error: outcome.error } : {}),
  }
  if (outcome.gated) return base
  if (type === 'search') {
    const query = typeof call.arguments['query'] === 'string' ? (call.arguments['query'] as string) : undefined
    const providers = Array.isArray(meta?.['providers'])
      ? (meta!['providers'] as unknown[])
          .filter((p): p is Record<string, unknown> => !!p && typeof p === 'object' && !Array.isArray(p))
          .map((p) => ({
            id: String(p['id'] ?? ''),
            state: (p['state'] as StepProviderStatus['state']) ?? 'error',
            count: typeof p['count'] === 'number' ? (p['count'] as number) : 0,
            ...(typeof p['error_type'] === 'string' ? { error_type: p['error_type'] as string } : {}),
            ...(typeof p['reason'] === 'string' ? { reason: p['reason'] as string } : {}),
          }))
      : undefined
    const sourceCount = typeof meta?.['sourceCount'] === 'number' ? (meta['sourceCount'] as number) : undefined
    return { ...base, ...(query ? { query } : {}), ...(providers ? { providers } : {}), ...(sourceCount !== undefined ? { sourceCount } : {}) }
  }
  if (type === 'fetch') {
    const url = typeof call.arguments['url'] === 'string' ? (call.arguments['url'] as string) : undefined
    const assets = Array.isArray(meta?.['assets']) ? (meta!['assets'] as unknown[]) : []
    const assetCount = assets.length
    const verifiedCount = assets.filter((a) => a && typeof a === 'object' && (a as Record<string, unknown>)['verified'] === true).length
    return {
      ...base,
      ...(url ? { url } : {}),
      ...(typeof meta?.['url'] === 'string' ? { finalUrl: meta['url'] as string } : {}),
      ...(typeof meta?.['title'] === 'string' ? { title: meta['title'] as string } : {}),
      ...(typeof meta?.['statusCode'] === 'number' ? { statusCode: meta['statusCode'] as number } : {}),
      ...(typeof meta?.['bodyChars'] === 'number' ? { bodyChars: meta['bodyChars'] as number } : {}),
      ...(assetCount > 0 ? { assetCount, verifiedCount } : {}),
    }
  }
  return base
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
    const messages: LlmMessage[] = [...(options.history ?? [])]
    if (options.system !== undefined && !messages.some((m) => m.role === 'system')) {
      messages.unshift({ role: 'system', content: options.system })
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
    const steps: AgentStep[] = []
    let stopReason: AgentStopReason = 'answered'

    /** Record one disclosure step and notify a live listener. */
    const recordStep = (step: Omit<AgentStep, 'index'>): void => {
      const full: AgentStep = { index: steps.length + 1, ...step }
      steps.push(full)
      options.onStep?.(full)
    }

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
      stopReason,
      steps,
      messages,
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
    const forceFinish = async (directive: string, reason: AgentStopReason = 'forced'): Promise<AgentRunResult> => {
      stopReason = reason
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
            return {
              ok: false as const,
              error: gate.reason ?? '工具调用被策略拒绝。',
              elapsedMs: 0,
              metadata: undefined,
              gated: true,
            }
          }
          const t0 = Date.now()
          const outcome = await this.ctx.tools.execute(call.name, call.arguments, options.signal)
          const elapsedMs = Date.now() - t0
          const hookOutcome: HookToolOutcome = outcome.ok
            ? { ok: true, content: outcome.result.content, ...(outcome.result.metadata ? { metadata: outcome.result.metadata } : {}) }
            : { ok: false, content: `工具执行失败: ${outcome.error}` }
          await this.ctx.hooks.runAfterTool(toHookCall(call), hookOutcome, snapshot())
          return {
            ok: outcome.ok,
            error: outcome.ok ? undefined : outcome.error,
            elapsedMs,
            metadata: outcome.ok ? outcome.result.metadata : undefined,
            gated: false,
            result: outcome.ok ? outcome.result : undefined,
          }
        }),
      )
      toolCalls.forEach((call, index) => {
        const o = outcomes[index]!
        toolCallCount += 1
        const citationsForCall = o.metadata ? citationsFromMetadata(o.metadata) : []
        if (o.ok) {
          collectCitations(o.metadata, citations)
          messages.push({
            role: 'tool',
            toolCallId: call.id,
            name: call.name,
            content: o.result!.content,
            ...(citationsForCall.length > 0 ? { citations: citationsForCall } : {}),
          })
        } else {
          messages.push({
            role: 'tool',
            toolCallId: call.id,
            name: call.name,
            content: `工具执行失败: ${o.error}`,
          })
        }
        recordStep(stepFromCall(call, o))
      })
    }

    // Cap reached: force a final, tool-free answer so we always terminate.
    return forceFinish(FORCE_ANSWER_DIRECTIVE, 'maxIterations')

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
