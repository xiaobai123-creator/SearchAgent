/**
 * Provider-neutral primitives shared by every SearchAgent package.
 *
 * This package deliberately carries no capability-specific vocabulary: it has
 * no notion of a chat model, a search provider, or a web page. Each capability
 * seam (llm, tools, web) defines its own service definition in its own package.
 *
 * @module @search-agent/core-contracts
 */

/** JSON-serializable value; the wire vocabulary for tool arguments and results. */
export type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue }

/** A JSON object (the common case for tool arguments and structured metadata). */
export type JsonObject = { [key: string]: JsonValue }

/**
 * Nominal brand over a primitive so opaque cross-boundary ids never degrade to
 * bare `string`. Zero runtime cost.
 *
 * @example type SessionId = Brand<string, 'SessionId'>
 */
export type Brand<T, B extends string> = T & { readonly __brand: B }

/**
 * Base class for structured, user-actionable agent failures. Concrete packages
 * extend it (for example `WebError`, `LlmError`) so callers can branch on a
 * machine-routable `code` while the message stays safe to display.
 */
export class AgentError extends Error {
  /** Machine-routable, open-string code for callers to branch on. */
  readonly code: string

  constructor(code: string, message: string, options?: { cause?: unknown }) {
    super(message)
    this.name = 'AgentError'
    this.code = code
    if (options && 'cause' in options) {
      // `cause` is a standard Error option but is not set when spreading, so set it explicitly.
      ;(this as { cause?: unknown }).cause = options.cause
    }
  }
}

/**
 * Read a required environment variable, failing loudly when it is absent so a
 * misconfigured run reports what to fix instead of making an unauthenticated
 * request. The message names the `.env` file and the variable.
 *
 * @param name - Environment variable to read (for example `TAVILY_API_KEY`).
 * @returns The non-empty value.
 * @throws AgentError with code `ENV_MISSING` when the variable is unset or blank.
 */
export function requireEnv(name: string): string {
  const value = process.env[name]
  if (value === undefined || value.trim() === '') {
    throw new AgentError(
      'ENV_MISSING',
      `环境变量 ${name} 未设置。请在项目根目录的 .env 中配置（可参考 .env.example）。`,
    )
  }
  return value
}

/**
 * Read an optional environment variable, returning `undefined` when unset or
 * blank so callers can apply their own defaults.
 *
 * @param name - Environment variable to read.
 * @returns The value, or `undefined`.
 */
export function optionalEnv(name: string): string | undefined {
  const value = process.env[name]
  return value === undefined || value.trim() === '' ? undefined : value
}
