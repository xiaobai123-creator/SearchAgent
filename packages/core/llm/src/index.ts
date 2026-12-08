/**
 * LLM capability seam (`ctx.llm`): a provider-neutral message vocabulary, the
 * adapter interface a provider implements, and the service that selects and
 * calls an adapter. Nothing here names a concrete vendor; `llm-deepseek`
 * provides the DeepSeek adapter.
 *
 * The non-streaming `complete()` path is the M1 implementation. `stream()` is
 * declared on the adapter interface so a streaming implementation can land in
 * M2 without breaking the contract; it is optional and not exercised in M1.
 *
 * @module @search-agent/core-llm
 */

import { Context, Service } from 'cordis'
import { AgentError } from '@search-agent/core-contracts'
import type { JsonObject } from '@search-agent/core-contracts'

/** A tool call the model asked for, with arguments already parsed. */
export interface ToolCall {
  /** Provider-assigned call id; a tool result must echo it back. */
  readonly id: string
  /** Tool name the model invoked. */
  readonly name: string
  /** Parsed arguments object. */
  readonly arguments: JsonObject
}

/** System prompt message. */
export interface SystemMessage {
  readonly role: 'system'
  readonly content: string
}

/** End-user turn. */
export interface UserMessage {
  readonly role: 'user'
  readonly content: string
}

/** Assistant turn; may carry zero or more tool calls instead of / alongside text. */
export interface AssistantMessage {
  readonly role: 'assistant'
  readonly content: string
  readonly toolCalls?: readonly ToolCall[]
}

/** Result of one tool call, addressed back to the model by `toolCallId`. */
export interface ToolMessage {
  readonly role: 'tool'
  /** Id of the assistant tool call this message answers. */
  readonly toolCallId: string
  /** Tool name (some providers require it on the tool message). */
  readonly name?: string
  /** Text result; on failure, a readable error description. */
  readonly content: string
  /**
   * Source URLs backing this tool result (for web search/fetch). Carried so a
   * later turn can treat previously-fetched URLs as grounded; providers ignore
   * it on the wire.
   */
  readonly citations?: readonly string[]
}

/** Every message kind the seam exchanges with an adapter. */
export type LlmMessage = SystemMessage | UserMessage | AssistantMessage | ToolMessage

/** Tool declaration handed to the model (JSON Schema parameters). */
export interface LlmToolSchema {
  readonly name: string
  readonly description: string
  readonly parameters: JsonObject
}

/** One non-streaming model request. */
export interface LlmRequest {
  readonly messages: readonly LlmMessage[]
  readonly tools?: readonly LlmToolSchema[]
  /** Override the adapter's default model. */
  readonly model?: string
  /** Cooperative cancellation. */
  readonly signal?: AbortSignal
}

/** Why the model stopped. */
export type LlmStopReason = 'stop' | 'tool_calls' | 'length' | 'content_filter' | 'error'

/** One non-streaming model response. */
export interface LlmResponse {
  readonly message: AssistantMessage
  readonly stopReason: LlmStopReason
  /** Adapter/model actually used, for logging. */
  readonly model?: string
}

/**
 * Reserved streaming vocabulary (M2). A streaming adapter yields these chunks;
 * M1 declares the shape only and never calls `stream()`.
 */
export type LlmStreamChunk =
  | { readonly type: 'text-delta'; readonly text: string }
  | { readonly type: 'tool-call'; readonly call: ToolCall }
  | { readonly type: 'done'; readonly response: LlmResponse }

/** Typed model-call failure. */
export class LlmError extends AgentError {}

/**
 * A 400 invalid_request_error from the provider — typically a request the model
 * API refuses to parse (for example malformed unicode escapes inside a tool
 * message). The agent loop may self-heal by replacing the last tool message
 * body and retrying once.
 */
export class LlmInvalidRequestError extends LlmError {
  /** HTTP status (400). */
  readonly status: number

  constructor(message: string, status = 400, options?: { cause?: unknown }) {
    super('DEEPSEEK_INVALID_REQUEST', message, options)
    this.name = 'LlmInvalidRequestError'
    this.status = status
  }
}

/** An adapter id (for example `deepseek`). Kept as a named alias for call sites. */
export type LlmAdapterId = string

/**
 * A provider backend. Registered on `ctx.llm`; the adapter translates between
 * this seam's vocabulary and one provider's wire format.
 */
export interface LlmAdapter {
  /** Stable adapter id, unique within `ctx.llm` (for example `deepseek`). */
  readonly id: string
  /** Run one non-streaming completion. */
  complete(request: LlmRequest): Promise<LlmResponse>
  /**
   * Reserved (M2): run one streaming completion. Not implemented in M1; the
   * service never calls it, but the slot lets a streaming adapter arrive later
   * without changing this interface's consumers.
   */
  stream?(request: LlmRequest): AsyncIterable<LlmStreamChunk>
  /** Optional read-only self-description (id + current model/baseUrl) for diagnostics. */
  describe?(): { id: string; model?: string; baseUrl?: string }
}

declare module 'cordis' {
  interface Context {
    llm: LlmRuntime
  }
}

/**
 * The LLM service: an adapter registry plus a `complete()` entry point. With a
 * single adapter it selects that one; a caller may name an adapter explicitly.
 */
export class LlmRuntime extends Service {
  private readonly adapters = new Map<string, LlmAdapter>()

  constructor(ctx: Context) {
    super(ctx, 'llm')
  }

  /**
   * Register a provider adapter.
   *
   * @param adapter - The adapter implementation.
   * @returns A disposer that removes the adapter.
   * @throws LlmError `DUPLICATE_ADAPTER` when the id is already registered.
   */
  register(adapter: LlmAdapter): () => void {
    if (this.adapters.has(adapter.id)) {
      throw new LlmError('DUPLICATE_ADAPTER', `LLM adapter "${adapter.id}" 已注册。`)
    }
    this.adapters.set(adapter.id, adapter)
    return () => {
      this.adapters.delete(adapter.id)
    }
  }

  /** The adapter ids currently registered, in registration order. */
  list(): readonly string[] {
    return [...this.adapters.keys()]
  }

  private resolve(adapterId?: string): LlmAdapter {
    if (adapterId !== undefined) {
      const adapter = this.adapters.get(adapterId)
      if (!adapter) {
        throw new LlmError('ADAPTER_NOT_FOUND', `未找到 LLM adapter "${adapterId}"。`)
      }
      return adapter
    }
    if (this.adapters.size === 1) {
      return [...this.adapters.values()][0]!
    }
    if (this.adapters.size === 0) {
      throw new LlmError('NO_ADAPTER', '没有已注册的 LLM adapter，无法调用模型。')
    }
    throw new LlmError('AMBIGUOUS_ADAPTER', '存在多个 LLM adapter，请显式指定 adapterId。')
  }

  /**
   * Run one non-streaming completion through the selected adapter.
   *
   * @param request - The messages, optional tools, and controls.
   * @param adapterId - Optional adapter id; defaults to the sole adapter.
   * @returns The model response.
   */
  async complete(request: LlmRequest, adapterId?: string): Promise<LlmResponse> {
    return this.resolve(adapterId).complete(request)
  }

  /**
   * Read-only description of the selected adapter (for the TUI status view).
   * Reuses the same selection rules as `complete()`. Never calls the network.
   *
   * @param adapterId - Optional adapter id; defaults to the sole adapter.
   * @returns `{ id, model?, baseUrl? }`, or `undefined` when no adapter is registered.
   * @throws LlmError when selection fails (multiple adapters without an id, or an unknown id).
   */
  describe(adapterId?: string): { id: string; model?: string; baseUrl?: string } | undefined {
    if (this.adapters.size === 0) return undefined
    const adapter = this.resolve(adapterId)
    const described = adapter.describe?.()
    return described ?? { id: adapter.id }
  }
}

export default LlmRuntime
