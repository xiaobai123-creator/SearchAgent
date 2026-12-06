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
  LlmToolSchema,
  ToolCall,
} from '@search-agent/core-llm'
import type { ToolRegistry } from '@search-agent/core-tools'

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
  /** Required services: the loop reads `ctx.llm` and `ctx.tools`. */
  static inject = ['llm', 'tools']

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

    const messages: LlmMessage[] = []
    if (options.system !== undefined) {
      messages.push({ role: 'system', content: options.system })
    }
    messages.push({ role: 'user', content: question })

    const citations: Citation[] = []
    let iterations = 0

    while (iterations < maxIterations) {
      iterations += 1
      const tools = toSchemas(this.ctx.tools)
      const response = await this.ctx.llm.complete(
        {
          messages,
          ...(tools.length > 0 ? { tools } : {}),
          ...(options.signal ? { signal: options.signal } : {}),
        },
        options.adapterId,
      )

      const assistant = response.message
      messages.push(assistant)

      const toolCalls = assistant.toolCalls ?? []
      if (toolCalls.length === 0) {
        return { answer: assistant.content, citations: dedupeCitations(citations), iterations }
      }

      // Execute every requested call concurrently, then append one tool
      // message per call id *in the original tool-call order*. Concurrency
      // is safe because each call is independent; the ordered write-back keeps
      // the message group valid (each assistant tool_call immediately followed
      // in order by its tool message), including when a call fails.
      const outcomes = await Promise.all(
        toolCalls.map((call) => this.ctx.tools.execute(call.name, call.arguments, options.signal)),
      )
      toolCalls.forEach((call, index) => {
        const outcome = outcomes[index]!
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
    messages.push({ role: 'user', content: FORCE_ANSWER_DIRECTIVE })
    const finalResponse = await this.ctx.llm.complete(
      {
        messages,
        ...(options.signal ? { signal: options.signal } : {}),
      },
      options.adapterId,
    )
    return {
      answer: finalResponse.message.content,
      citations: dedupeCitations(citations),
      iterations,
    }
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

export default AgentLoop
