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

/**
 * Clean text destined for a tool message body: replace isolated backslash +
 * incomplete hex escape sequences (a `\u` followed by fewer than 4 hex digits,
 * or `\x` followed by fewer than 2) with a space, and replace control
 * characters (except `\n`, `\t`, `\r`) with a space. Legal escapes such as
 * `\u4e2d` or a surrogate pair `\uD83D\uDE00` are preserved; only truncated,
 * unparseable sequences are damaged.
 *
 * Rationale: a provider can return 400 "unexpected end of hex escape" when a
 * tool message carries a broken escape, so stray `\u`/`\x` fragments are
 * neutralized before they reach the model.
 *
 * @param text - Raw text (e.g. an extracted page body).
 * @returns Text with broken escapes and control characters neutralized.
 */
export function sanitizeToolText(text: string): string {
  let out = ''
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!
    const code = text.charCodeAt(i)
    // Control chars except \n \t \r -> space.
    if ((code < 0x20 && ch !== '\n' && ch !== '\t' && ch !== '\r') || code === 0x7f) {
      out += ' '
      continue
    }
    if (ch === '\\' && (text[i + 1] === 'u' || text[i + 1] === 'x')) {
      const kind = text[i + 1]!
      const need = kind === 'u' ? 4 : 2
      let count = 0
      let j = i + 2
      while (count < need && j < text.length && /[0-9a-fA-F]/.test(text[j]!)) {
        count += 1
        j += 1
      }
      if (count < need) {
        // Broken escape: replace the whole fragment with a single space.
        out += ' '
        i = j - 1
        continue
      }
      // Complete escape: copy verbatim (backslash + kind + `need` hex digits).
      out += text.slice(i, i + 2 + need)
      i = i + 2 + need - 1
      continue
    }
    out += ch
  }
  return out
}

/** Shared browser-like User-Agent used by the three search sources and media HEAD checks. */
export const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

/** Global snippet cap (characters) for every search source. */
export const SNIPPET_LIMIT = 200

/** Truncate a string to {@link SNIPPET_LIMIT} characters (no ellipsis). */
export function truncateSnippet(text: string): string {
  return text.length > SNIPPET_LIMIT ? text.slice(0, SNIPPET_LIMIT) : text
}

/** Intent categories a question can fall into (a question may match several). */
export interface QuestionCategories {
  readonly freshness: boolean
  readonly release: boolean
  readonly origin: boolean
  readonly artifact: boolean
  /** Contains an explicit http(s) URL. */
  readonly url: boolean
}

/** Deterministic classification of a user question (no LLM). */
export interface QuestionClassification {
  /** A greeting / small talk, answerable without retrieval. */
  readonly casual: boolean
  /** Retrieval is required (any category hit, unless casual). */
  readonly required: boolean
  /** True when an explicit URL suggests fetching it first. */
  readonly preferFetch: boolean
  readonly categories: QuestionCategories
}

const CASUAL_PATTERNS: readonly RegExp[] = [
  /^\s*(你好|您好|嗨|哈喽|哈啰|在吗|谢谢|多谢|感谢|再见|拜拜|晚安|早上好|中午好|下午好|晚上好)[!！。.\s]*$/i,
  /^\s*(hi|hello|hey|thanks|thank you|bye|good morning|good night)[!. ]*$/i,
]
const FRESHNESS = /最新|近期|最近|今天|昨天|今日|当前|实时|新闻|刚刚|峰会|APEC|now|latest|today|yesterday|current|breaking|recent/i
const RELEASE = /发布|更新|公告|版本|release|released|announce|changelog|version/i
const ORIGIN = /出处|溯源|最早|原视频|源头|梗|热梗|origin|source of|earliest|meme/i
const ARTIFACT = /图片|动图|gif|图|表情包|视频|链接|网址|网页版|image|picture|video|link|url|web version/i
const EXPLICIT_URL = /https?:\/\/[^\s]+/i

/**
 * Deterministically classify a question. Pure regex; shared by the intent gate
 * and the planning strategy so both agree on categories without importing each
 * other.
 *
 * @param question - The user's question.
 * @returns Casual/required flags and the matched categories.
 */
export function classifyQuestion(question: string): QuestionClassification {
  const text = question.trim()
  const casual = CASUAL_PATTERNS.some((pattern) => pattern.test(text))
  const categories: QuestionCategories = {
    freshness: FRESHNESS.test(text),
    release: RELEASE.test(text),
    origin: ORIGIN.test(text),
    artifact: ARTIFACT.test(text),
    url: EXPLICIT_URL.test(text),
  }
  const required =
    categories.url || categories.freshness || categories.release || categories.origin || categories.artifact
  return { casual, required: required && !casual, preferFetch: categories.url, categories }
}

/**
 * True when the question is about provenance / memes (an origin-type query).
 * Zero-dependency regex predicate shared by intent and planning.
 *
 * @param question - The user's question.
 */
export function isOriginQuery(question: string): boolean {
  return ORIGIN.test(question.trim())
}

/** Tracking query params stripped during URL normalization (case-insensitive for utm_*). */
const TRACKING_PARAMS = new Set(['fbclid', 'gclid', 'mc_cid', 'mc_eid'])

/**
 * Normalize a URL into a comparison key shared by the research and grounding
 * strategies: lowercase host, drop default ports, drop a trailing slash, drop
 * `utm_*` / `fbclid` / `gclid` / `mc_cid` / `mc_eid`, sort remaining params, and
 * ignore the scheme (so `http`/`https` of the same resource compare equal).
 *
 * Bare hosts without a scheme are assumed `https`. If the input cannot be
 * parsed, it is returned trimmed and lowercased as a best-effort key.
 *
 * @param raw - A URL or bare host/path.
 * @returns A canonical, scheme-less key like `example.com/a/b?x=1`.
 */
export function normalizeUrl(raw: string): string {
  let input = raw.trim()
  if (input === '') return ''
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(input)) input = `https://${input}`

  let parsed: URL
  try {
    parsed = new URL(input)
  } catch {
    return raw.trim().toLowerCase()
  }

  const host = parsed.hostname.toLowerCase()
  const isDefaultPort =
    (parsed.protocol === 'http:' && parsed.port === '80') ||
    (parsed.protocol === 'https:' && parsed.port === '443')
  const hostPart = !isDefaultPort && parsed.port !== '' ? `${host}:${parsed.port}` : host

  const path = parsed.pathname.replace(/\/+$/, '')

  const params = [...parsed.searchParams.entries()]
    .filter(([key]) => {
      const lower = key.toLowerCase()
      return !lower.startsWith('utm_') && !TRACKING_PARAMS.has(lower)
    })
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  const query = params.length > 0 ? `?${params.map(([k, v]) => `${k}=${v}`).join('&')}` : ''

  return `${hostPart}${path}${query}`
}
