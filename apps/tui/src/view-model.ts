/**
 * Pure view-model helpers for the interactive TUI. No React, no terminal side
 * effects. Produces either plain text (for tests) or role-tagged segments (for
 * colored rendering by components). Colors are never hard-coded here; roles map
 * to ink colors via {@link ROLE_TO_INK_COLOR}.
 *
 * @module @search-agent/tui/view-model
 */

import type { AgentStep, AgentStopReason, StepProviderStatus } from '@search-agent/core-agent-loop'

/** Color keys available in the palette (ink-native names). */
export interface Palette {
  readonly blue?: (s: string) => string
  readonly cyan?: (s: string) => string
  readonly white?: (s: string) => string
  readonly gray?: (s: string) => string
  readonly green?: (s: string) => string
  readonly red?: (s: string) => string
  readonly yellow?: (s: string) => string
}

/** Semantic color roles (pastel blue / white / yellow / purple theme). */
export type ColorRole = 'accent' | 'ok' | 'err' | 'skip' | 'answer' | 'citation' | 'dim' | 'plain'

/**
 * The single source of truth for every colour literal in the TUI.
 *
 * A soft pastel palette — light blue, white, light yellow, light purple — tuned
 * for a dark terminal. Blue carries the interactive skeleton and the tool/answer
 * accents, white is the body, light purple marks positive/verified state, light
 * yellow flags warnings/failures, and grey is reserved for dim metadata.
 */
export const THEME = {
  brand: '#9AD0FF',
  brandStrong: '#6BB8F7',
  text: 'white',
  muted: '#8C99A6',
  ok: '#CBB2F2',
  err: '#F1DE8A',
} as const

/** Role → ink color name. Components use this; no component hard-codes colors. */
export const ROLE_TO_INK_COLOR: Record<ColorRole, string | undefined> = {
  accent: THEME.brand,
  ok: THEME.ok,
  err: THEME.err,
  skip: THEME.muted,
  answer: THEME.text,
  citation: THEME.brand,
  dim: THEME.muted,
  plain: undefined,
}

/** Role → color key (used by the identity palette for plain-text rendering). */
const ROLE_TO_KEY: Record<ColorRole, keyof Palette> = {
  accent: 'blue',
  ok: 'cyan',
  err: 'red',
  skip: 'gray',
  answer: 'white',
  citation: 'blue',
  dim: 'gray',
  plain: 'white',
}

const identity = (s: string): string => s

/** A colored span: text + its semantic role. */
export interface Segment {
  readonly text: string
  readonly role: ColorRole
}

/** Render segments to plain text (tests + fallback). */
export function segmentsToText(segments: readonly Segment[]): string {
  return segments.map((s) => s.text).join('')
}

/** Apply a palette to segments (identity palette by default → plain text). */
export function colorizeSegments(segments: readonly Segment[], palette?: Palette): string {
  return segments
    .map((seg) => {
      const key = ROLE_TO_KEY[seg.role]
      const fn = palette?.[key] ?? identity
      return fn(seg.text)
    })
    .join('')
}

/** Format a character count compactly (e.g. 8200 -> "8.2k"). */
export function formatCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}m`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`
  return String(n)
}

/** Hostname of a URL, or the raw string when unparseable. Never returns a bare full URL. */
export function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname
  } catch {
    return url
  }
}

/** The four-state marker for a provider, as a colored segment. */
function providerSegment(p: StepProviderStatus): Segment {
  const mark: ColorRole = p.state === 'success' ? 'ok' : p.state === 'error' ? 'err' : 'skip'
  const glyph = p.state === 'success' ? '✓' : p.state === 'error' ? '✗' : p.state === 'empty' ? '○' : '–'
  return { text: `${p.id}${glyph}`, role: mark }
}

/** Step summary as role-tagged segments (single line). */
export function stepSummarySegments(step: AgentStep): Segment[] {
  const segs: Segment[] = [{ text: `[${step.index}]`, role: 'dim' }, { text: ' ', role: 'plain' }]
  if (!step.ok) {
    const reason = step.error ?? '失败'
    const label = step.type === 'fetch' ? '读取' : step.type === 'search' ? '搜索' : step.toolName
    segs.push({ text: '✗', role: 'err' }, { text: ` ${label} · `, role: 'plain' }, { text: reason, role: 'err' })
    return segs
  }
  if (step.type === 'search') {
    segs.push({ text: '搜索 ', role: 'accent' }, { text: `"${step.query ?? ''}"`, role: 'plain' })
    if (step.providers && step.providers.length > 0) {
      segs.push({ text: ' · ', role: 'dim' })
      step.providers.forEach((p, i) => {
        if (i > 0) segs.push({ text: ' ', role: 'plain' })
        segs.push(providerSegment(p))
      })
    }
    if (step.sourceCount !== undefined) segs.push({ text: ` · ${step.sourceCount} 条`, role: 'dim' })
    return segs
  }
  if (step.type === 'fetch') {
    const label = step.title ? `《${step.title}》` : hostnameOf(step.url ?? '')
    segs.push({ text: '读取', role: 'accent' }, { text: label, role: 'accent' })
    if (step.bodyChars !== undefined) segs.push({ text: ` · ${formatCount(step.bodyChars)} 字`, role: 'dim' })
    if (step.assetCount) {
      segs.push({ text: ` · ${step.assetCount} 项媒体`, role: 'dim' })
      if (step.verifiedCount) segs.push({ text: '✓已验证', role: 'ok' })
    }
    return segs
  }
  segs.push({ text: step.toolName, role: 'accent' })
  return segs
}

/** Step summary plain text (for tests / non-color contexts). */
export function toStepSummary(step: AgentStep, palette?: Palette): string {
  return palette ? colorizeSegments(stepSummarySegments(step), palette) : segmentsToText(stepSummarySegments(step))
}

/** Step detail as lines of role-tagged segments. */
export function stepDetailSegments(step: AgentStep): Segment[][] {
  const line = (...segs: Segment[]): Segment[] => segs
  const lines: Segment[][] = []
  lines.push(
    line(
      { text: '类型', role: 'accent' },
      { text: `: ${step.type}  `, role: 'plain' },
      { text: '工具', role: 'accent' },
      { text: `: ${step.toolName}  `, role: 'plain' },
      { text: '耗时', role: 'accent' },
      { text: `: ${step.elapsedMs}ms`, role: 'dim' },
    ),
  )
  if (step.query) lines.push(line({ text: '搜索词', role: 'accent' }, { text: `: ${step.query}`, role: 'plain' }))
  if (step.url) lines.push(line({ text: '抓取 URL', role: 'accent' }, { text: `: ${step.url}`, role: 'plain' }))
  if (step.finalUrl && step.finalUrl !== step.url)
    lines.push(line({ text: '终态 URL', role: 'accent' }, { text: `: ${step.finalUrl}`, role: 'plain' }))
  if (step.statusCode !== undefined)
    lines.push(line({ text: 'HTTP', role: 'accent' }, { text: `: ${step.statusCode}`, role: 'dim' }))
  if (step.bodyChars !== undefined)
    lines.push(line({ text: '正文', role: 'accent' }, { text: `: ${step.bodyChars} 字`, role: 'dim' }))
  if (step.providers && step.providers.length > 0) {
    lines.push(line({ text: '来源四态', role: 'accent' }, { text: ':', role: 'plain' }))
    for (const p of step.providers) {
      const mark: ColorRole = p.state === 'success' ? 'ok' : p.state === 'error' ? 'err' : 'skip'
      const glyph = p.state === 'success' ? '✓' : p.state === 'error' ? '✗' : p.state === 'empty' ? '○' : '–'
      const extra = [
        `${p.count} 条`,
        p.error_type ? `error_type=${p.error_type}` : '',
        p.reason ? `reason=${p.reason}` : '',
      ]
        .filter(Boolean)
        .join(' ')
      lines.push(
        line(
          { text: `  ${glyph} `, role: mark },
          { text: `${p.id} (${p.state}) ${extra}`, role: 'plain' },
        ),
      )
    }
  }
  if (step.assetCount)
    lines.push(
      line(
        { text: '媒体', role: 'accent' },
        { text: `: ${step.assetCount} 项，其中 ${step.verifiedCount ?? 0} 项已验证`, role: 'dim' },
      ),
    )
  if (!step.ok && step.error)
    lines.push(line({ text: '失败原因', role: 'err' }, { text: `: ${step.error}`, role: 'err' }))
  return lines
}

/** Step detail as plain lines (for tests). */
export function toStepDetail(step: AgentStep, palette?: Palette): string[] {
  return stepDetailSegments(step).map((segs) => (palette ? colorizeSegments(segs, palette) : segmentsToText(segs)))
}

/** Collapse state for the step list. */
export interface CollapseState {
  readonly cursor: number
  readonly expanded: ReadonlySet<number>
}

export type CollapseAction =
  | { type: 'move-up' }
  | { type: 'move-down'; count: number }
  | { type: 'toggle' }
  | { type: 'expand' }
  | { type: 'collapse' }
  | { type: 'expand-all'; count: number }
  | { type: 'clamp'; count: number }

/** Pure reducer over the step-list collapse state. */
export function reduceCollapse(state: CollapseState, action: CollapseAction): CollapseState {
  const clamp = (n: number, count: number): number => Math.max(0, Math.min(n, Math.max(0, count - 1)))
  switch (action.type) {
    case 'move-up':
      return { ...state, cursor: Math.max(0, state.cursor - 1) }
    case 'move-down':
      return { ...state, cursor: Math.min(Math.max(0, action.count - 1), state.cursor + 1) }
    case 'toggle': {
      const next = new Set(state.expanded)
      if (next.has(state.cursor)) next.delete(state.cursor)
      else next.add(state.cursor)
      return { ...state, expanded: next }
    }
    case 'expand': {
      const next = new Set(state.expanded)
      next.add(state.cursor)
      return { ...state, expanded: next }
    }
    case 'collapse': {
      const next = new Set(state.expanded)
      next.delete(state.cursor)
      return { ...state, expanded: next }
    }
    case 'expand-all': {
      const next = new Set<number>()
      for (let i = 0; i < action.count; i += 1) next.add(i)
      return { ...state, expanded: next }
    }
    case 'clamp':
      return { ...state, cursor: clamp(state.cursor, action.count) }
  }
}

/**
 * Number of navigation rows shown after the latest completed turn: all
 * retrieval steps plus one citation row when the latest turn has citations.
 */
export function navigationRowCount(stepCount: number, citationCount: number): number {
  return stepCount + (citationCount > 0 ? 1 : 0)
}

/** Whether the cursor is on the latest turn's citation row. */
export function citationRowSelected(cursor: number, stepCount: number, citationCount: number): boolean {
  return citationCount > 0 && cursor === stepCount
}

/**
 * Resolve a bare Enter keypress: an empty buffer plus a selected citation row
 * toggles that row; every other case submits the current buffer (whose empty
 * value remains a no-op in submit()).
 */
export function resolveEnterAction(
  input: string,
  cursor: number,
  stepCount: number,
  citationCount: number,
): 'toggle-citations' | 'submit' {
  return input.trim() === '' && citationRowSelected(cursor, stepCount, citationCount)
    ? 'toggle-citations'
    : 'submit'
}

/**
 * Effective text for an Enter keypress. ink 8 may deliver printable text and a
 * trailing \r in one callback, so use this chunk's payload when present and
 * otherwise fall back to the input buffer (bare Enter).
 */
export function enterEffectiveInput(char: string, inputState: string): string {
  const payload = char.replace(/[\r\n]+$/, '')
  return payload !== '' ? payload : inputState
}

/** Citation-list collapse state (defaults collapsed). */
export interface CitationState {
  readonly expanded: boolean
}

/** Toggle citation expansion (default collapsed → Enter expands). */
export function reduceCitations(state: CitationState, action: { type: 'toggle' } | { type: 'reset' }): CitationState {
  if (action.type === 'reset') return { expanded: false }
  return { expanded: !state.expanded }
}

/** Slash commands. */
export type CommandKind = 'help' | 'clear' | 'quit' | 'status' | 'model' | 'all' | 'unknown' | 'message'

/** A parsed input line. */
export interface ParsedCommand {
  readonly kind: CommandKind
  /** The trimmed payload (question text, or raw command for unknown). */
  readonly arg: string
}

const KNOWN_COMMANDS = new Set(['help', 'clear', 'quit', 'status', 'model', 'all'])

/**
 * Parse an input line into a command action. Rules: a line starting with `/`
 * and matching a known command is that command; `/` + unknown is `unknown`;
 * anything else is a `message` (a question to run).
 */
export function parseCommand(input: string): ParsedCommand {
  const trimmed = input.trim()
  if (trimmed.startsWith('/')) {
    const name = trimmed.slice(1).split(/\s+/)[0] ?? ''
    if (KNOWN_COMMANDS.has(name)) return { kind: name as CommandKind, arg: trimmed }
    return { kind: 'unknown', arg: trimmed }
  }
  return { kind: 'message', arg: trimmed }
}

/** Human-readable one-liner for why the run stopped. */
export function formatStopReason(reason: AgentStopReason): string {
  switch (reason) {
    case 'answered':
      return ''
    case 'forced':
      return '达到检索预算/策略上限，强制收敛'
    case 'maxIterations':
      return '达到最大轮次上限，强制收敛'
  }
}

/** Warning lines when grounding violations are present. */
export function formatViolations(violations: readonly string[]): string[] {
  if (violations.length === 0) return []
  return ['⚠ 检测到无法核实的引用链接：', ...violations.map((v) => `  - ${v}`)]
}

/**
 * Retrieval overview line. N = ok fetch steps, M = ok search steps (failed not
 * counted), S = wall-clock seconds (rounded). Display-only; no core fields.
 */
export function summaryLine(steps: readonly AgentStep[], elapsedMs: number): string {
  const reads = steps.filter((s) => s.ok && s.type === 'fetch').length
  const searches = steps.filter((s) => s.ok && s.type === 'search').length
  const seconds = Math.max(0, Math.round(elapsedMs / 1000))
  return `检索过程 · 搜索 ${searches} 次 · 阅读 ${reads} 篇 · ${seconds} s`
}

/** One navigation row per turn: its process summary, plus a citation row if present. */
export interface TurnMeta {
  readonly citationCount: number
}

/** Rows contributed by one turn (process summary always, citation row optional). */
export function turnRowCount(citationCount: number): number {
  return 1 + (citationCount > 0 ? 1 : 0)
}

/** Total navigable rows across all turns. */
export function totalNavigationRows(turns: readonly TurnMeta[]): number {
  return turns.reduce((sum, turn) => sum + turnRowCount(turn.citationCount), 0)
}

export type NavigationRowKind = 'process' | 'citation'

export interface NavigationRow {
  readonly turnIndex: number
  readonly kind: NavigationRowKind
}

/** Map a flat cursor index to the turn and row kind it points at. */
export function resolveNavigationRow(cursor: number, turns: readonly TurnMeta[]): NavigationRow | undefined {
  let offset = 0
  for (let i = 0; i < turns.length; i += 1) {
    const count = turnRowCount(turns[i]!.citationCount)
    if (cursor < offset + count) {
      const kind: NavigationRowKind = cursor - offset === 0 ? 'process' : 'citation'
      return { turnIndex: i, kind }
    }
    offset += count
  }
  return undefined
}

/** Expanded-set helpers for per-turn process disclosure. */
export function toggleTurnExpanded(expanded: ReadonlySet<number>, turnIndex: number): Set<number> {
  const next = new Set(expanded)
  if (next.has(turnIndex)) next.delete(turnIndex)
  else next.add(turnIndex)
  return next
}

/** `/all`: expand every turn, or collapse every turn when all are already open. */
export function toggleAllTurns(expanded: ReadonlySet<number>, turnCount: number): Set<number> {
  if (turnCount > 0 && expanded.size >= turnCount) return new Set()
  const next = new Set<number>()
  for (let i = 0; i < turnCount; i += 1) next.add(i)
  return next
}

/** Enter target for the row under the cursor when the input buffer is empty. */
export function resolveRowEnter(
  effectiveInput: string,
  row: NavigationRow | undefined,
): 'toggle-process' | 'toggle-citations' | 'submit' {
  if (effectiveInput.trim() !== '' || !row) return 'submit'
  return row.kind === 'process' ? 'toggle-process' : 'toggle-citations'
}
