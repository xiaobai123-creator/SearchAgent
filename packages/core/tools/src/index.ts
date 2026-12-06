/**
 * Tool capability seam (`ctx.tools`): a registry of model-facing tool
 * definitions and a dispatcher that runs one by name. Tools are registered by
 * consumers (for example `tool-web`) and dispatched by the agent loop. The
 * registry knows nothing about what a tool does.
 *
 * @module @search-agent/core-tools
 */

import { Context, Service } from 'cordis'
import { AgentError } from '@search-agent/core-contracts'
import type { JsonObject, JsonValue } from '@search-agent/core-contracts'

/** Structured result of one tool execution. */
export interface ToolResult {
  /** Text shown to the model. */
  readonly content: string
  /** Optional structured metadata (for example citations) kept out of the text. */
  readonly metadata?: JsonObject
}

/** What invoking a tool produces, or a structured failure. */
export type ToolOutcome =
  | { readonly ok: true; readonly result: ToolResult }
  | { readonly ok: false; readonly error: string }

/** Declaration and handler for one model-facing tool. */
export interface ToolDefinition {
  /** Tool name the model calls (unique within the registry). */
  readonly name: string
  /** One-paragraph description shown to the model. */
  readonly description: string
  /** JSON Schema object describing the arguments. */
  readonly parameters: JsonObject
  /**
   * Execute the tool. Arguments arrive already parsed from JSON. Throwing is
   * allowed; the registry converts a throw into an `ok:false` outcome so the
   * agent loop can always answer the model with a tool message.
   */
  handler(args: JsonObject, signal?: AbortSignal): Promise<ToolResult>
}

/** Typed tool-registry failure. */
export class ToolError extends AgentError {}

declare module 'cordis' {
  interface Context {
    tools: ToolRegistry
  }
}

/**
 * The tool registry service. Registration is reversible; execution dispatches
 * by name and never throws to the caller (failures become `ok:false`).
 */
export class ToolRegistry extends Service {
  private readonly definitions = new Map<string, ToolDefinition>()

  constructor(ctx: Context) {
    super(ctx, 'tools')
  }

  /**
   * Register a tool definition.
   *
   * @param definition - The tool's declaration and handler.
   * @returns A disposer that removes the definition.
   * @throws ToolError `DUPLICATE_TOOL` when the name is already registered.
   */
  register(definition: ToolDefinition): () => void {
    if (this.definitions.has(definition.name)) {
      throw new ToolError('DUPLICATE_TOOL', `工具 "${definition.name}" 已注册。`)
    }
    this.definitions.set(definition.name, definition)
    return () => {
      this.definitions.delete(definition.name)
    }
  }

  /** All registered tool names, in registration order. */
  list(): readonly string[] {
    return [...this.definitions.keys()]
  }

  /** The full definitions, for handing schemas to the model. */
  definitionsList(): readonly ToolDefinition[] {
    return [...this.definitions.values()]
  }

  /**
   * Execute one tool by name.
   *
   * @param name - Registered tool name.
   * @param args - Parsed arguments from the model.
   * @param signal - Optional cooperative cancellation.
   * @returns A structured outcome; a missing tool or thrown handler yields `ok:false`.
   */
  async execute(name: string, args: JsonObject = {}, signal?: AbortSignal): Promise<ToolOutcome> {
    const definition = this.definitions.get(name)
    if (!definition) {
      return { ok: false, error: `未知工具 "${name}"。` }
    }
    try {
      const result = await definition.handler(args, signal)
      return { ok: true, result }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }
}

/** Re-export so tool packages can declare JSON-schema params without importing contracts directly. */
export type { JsonObject, JsonValue }

export default ToolRegistry
