/**
 * DeepSeek provider adapter for the `core-llm` seam.
 *
 * Implements `LlmAdapter.complete()` against the OpenAI-compatible DeepSeek
 * `chat/completions` API (non-streaming), translating this seam's message
 * vocabulary to the wire format and the wire `tool_calls` back to `ToolCall`s.
 * Streaming (`stream`) is left for M2. The adapter is registered on `ctx.llm`
 * by `apply()` and never imported by consumers.
 *
 * @module @search-agent/llm-deepseek
 */

import type { Context } from 'cordis'
import type {} from '@search-agent/core-llm'
import type {
  LlmAdapter,
  LlmMessage,
  LlmRequest,
  LlmResponse,
  AssistantMessage,
  ToolCall,
  LlmStopReason,
} from '@search-agent/core-llm'
import { LlmError } from '@search-agent/core-llm'
import { LlmInvalidRequestError } from '@search-agent/core-llm'
import { optionalEnv, requireEnv } from '@search-agent/core-contracts'
import type { JsonObject } from '@search-agent/core-contracts'

/** Default DeepSeek chat model. */
export const DEFAULT_MODEL = 'deepseek-chat'
/** Default DeepSeek API root (overridable via `DEEPSEEK_BASE_URL`). */
export const DEFAULT_BASE_URL = 'https://api.deepseek.com'

/** Wire message the API accepts. */
interface WireMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string | null
  tool_calls?: Array<{
    id: string
    type: 'function'
    function: { name: string; arguments: string }
  }>
  tool_call_id?: string
}

/** Translate one seam message to the wire. */
function toWireMessage(message: LlmMessage): WireMessage {
  switch (message.role) {
    case 'system':
      return { role: 'system', content: message.content }
    case 'user':
      return { role: 'user', content: message.content }
    case 'tool':
      return { role: 'tool', content: message.content, tool_call_id: message.toolCallId }
    case 'assistant': {
      const wire: WireMessage = { role: 'assistant', content: message.content }
      if (message.toolCalls && message.toolCalls.length > 0) {
        wire.tool_calls = message.toolCalls.map((call) => ({
          id: call.id,
          type: 'function',
          function: { name: call.name, arguments: JSON.stringify(call.arguments) },
        }))
      }
      return wire
    }
  }
}

/** Parse the wire `arguments` string into an object, tolerating malformed JSON. */
function parseArguments(raw: string): JsonObject {
  if (raw.trim() === '') return {}
  try {
    const value = JSON.parse(raw) as unknown
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonObject) : {}
  } catch {
    return {}
  }
}

/**
 * Extract `error.type` (or top-level `type`) from a JSON error body.
 * Returns undefined when the body is not JSON or carries no type.
 */
function extractErrorType(bodyText: string): string | undefined {
  try {
    const parsed = JSON.parse(bodyText) as unknown
    if (parsed && typeof parsed === 'object') {
      const obj = parsed as Record<string, unknown>
      const inner = obj['error']
      if (inner && typeof inner === 'object' && typeof (inner as Record<string, unknown>)['type'] === 'string') {
        return (inner as Record<string, unknown>)['type'] as string
      }
      if (typeof obj['type'] === 'string') return obj['type'] as string
    }
  } catch {
    // Not JSON; no type.
  }
  return undefined
}

/** Map a wire `finish_reason` to the seam's stop reason. */
function toStopReason(finish: string | null | undefined): LlmStopReason {
  switch (finish) {
    case 'tool_calls':
    case 'function_call':
      return 'tool_calls'
    case 'length':
      return 'length'
    case 'content_filter':
      return 'content_filter'
    case 'stop':
      return 'stop'
    default:
      return finish ? 'stop' : 'stop'
  }
}

/** DeepSeek adapter. */
export class DeepSeekAdapter implements LlmAdapter {
  readonly id = 'deepseek'
  private readonly apiKey: string
  private readonly baseUrl: string
  private readonly model: string

  constructor(config?: { apiKey?: string; baseUrl?: string; model?: string }) {
    // Read the key lazily-but-clearly: a missing key throws a readable error
    // here, at adapter construction, before any request is attempted.
    this.apiKey = config?.apiKey ?? requireEnv('DEEPSEEK_API_KEY')
    this.baseUrl = (config?.baseUrl ?? optionalEnv('DEEPSEEK_BASE_URL') ?? DEFAULT_BASE_URL).replace(/\/+$/, '')
    this.model = config?.model ?? optionalEnv('DEEPSEEK_MODEL') ?? DEFAULT_MODEL
  }

  /** Read-only self-description for the TUI status view (no network). */
  describe(): { id: string; model: string; baseUrl: string } {
    return { id: this.id, model: this.model, baseUrl: this.baseUrl }
  }

  async complete(request: LlmRequest): Promise<LlmResponse> {
    const body: Record<string, unknown> = {
      model: request.model ?? this.model,
      messages: request.messages.map(toWireMessage),
      stream: false,
    }
    if (request.tools && request.tools.length > 0) {
      body.tools = request.tools.map((tool) => ({
        type: 'function',
        function: {
          name: tool.name,
          description: tool.description,
          parameters: tool.parameters,
        },
      }))
      body.tool_choice = 'auto'
    }

    let response: Response
    try {
      response = await fetch(`${this.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify(body),
        ...(request.signal ? { signal: request.signal } : {}),
      })
    } catch (error) {
      throw new LlmError(
        'DEEPSEEK_REQUEST_FAILED',
        `调用 DeepSeek API 失败：${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      )
    }

    if (!response.ok) {
      const detail = await response.text().catch(() => '')
      // 400 invalid_request_error: signal a self-healable failure. Recognize only
      // by status 400 + JSON `type === 'invalid_request_error'` (message text is
      // unstable and must not be matched).
      if (response.status === 400) {
        const errorType = extractErrorType(detail)
        if (errorType === 'invalid_request_error') {
          throw new LlmInvalidRequestError(`DeepSeek 400 invalid_request_error：${detail.slice(0, 300)}`, 400)
        }
      }
      throw new LlmError(
        'DEEPSEEK_HTTP_ERROR',
        `DeepSeek API 返回 ${response.status}：${detail.slice(0, 500)}`,
      )
    }

    const json = (await response.json()) as {
      model?: string
      choices?: Array<{
        finish_reason?: string | null
        message?: {
          content?: string | null
          tool_calls?: Array<{
            id: string
            type: string
            function: { name: string; arguments: string }
          }>
        }
      }>
    }

    const choice = json.choices?.[0]
    if (!choice || !choice.message) {
      throw new LlmError('DEEPSEEK_EMPTY_RESPONSE', 'DeepSeek API 返回了空响应。')
    }

    const toolCalls: ToolCall[] = (choice.message.tool_calls ?? []).map((call) => ({
      id: call.id,
      name: call.function.name,
      arguments: parseArguments(call.function.arguments),
    }))

    const message: AssistantMessage = {
      role: 'assistant',
      content: choice.message.content ?? '',
      ...(toolCalls.length > 0 ? { toolCalls } : {}),
    }

    return {
      message,
      stopReason: toStopReason(choice.finish_reason),
      ...(json.model ? { model: json.model } : {}),
    }
  }
}

/** Cordis plugin name for loader diagnostics. */
export const name = 'llm-deepseek'
/** The seam this provider registers into. */
export const inject = ['llm']

/**
 * Register the DeepSeek adapter on `ctx.llm`.
 *
 * @param ctx - The plugin context; must have `ctx.llm`.
 */
export function apply(ctx: Context): void {
  ctx.llm.register(new DeepSeekAdapter())
}

export default apply
