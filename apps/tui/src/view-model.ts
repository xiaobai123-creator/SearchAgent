/**
 * Pure view-model helpers for the interactive TUI: turn structured AgentStep /
 * run data into strings and collapse-state transitions. No React, no terminal
 * side effects, so everything here is unit-testable.
 *
 * Color is passed in via an optional palette so styling can be layered later
 * without hard-coding ANSI colors here.
 *
 * @module @search-agent/tui/view-model
 */

import type { AgentStep, AgentStopReason, StepProviderStatus } from '@search-agent/core-agent-loop'

/** Optional color functions; identity by default so tests assert plain text. */
export interface Palette {
  readonly blue?: (s: string) => string
  readonly cyan?: (s: string) => string
  readonly dim?: (s: string) => string
  readonly green?: (s: string) => string
  readonly red?: (s: string) => string
  readonly yellow?: (s: string) => string
}

const identity = (s: string): string => s
const noopPalette: Required<Palette> = {
  blue: identity,
  cyan: identity,
  dim: identity,
  green: identity,
  red: identity,
  yellow: identity,
}

function pal(p?: Palette): Required<Palette> {
  return { ...noopPalette, ...(p ?? {}) }
}

/** Format a character count compactly (e.g. 8200 -> "8.2k"). */
export function formatCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}m`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`
  return String(n)
}

/** Provider state marker: success ✓, empty ○, error ✗, disabled –. */
function providerMark(p: StepProviderStatus, colors: Required<Palette>): string {
  switch (p.state) {
    case 'success':
      return `${p.id}${colors.blue('✓')}`
    case 'empty':
      return `${p.id}${colors.dim('○')}`
    case 'error':
      return `${p.id}${colors.red('✗')}`
    case 'disabled':
      return `${p.id}${colors.dim('–')}`
  }
}

/** Compact one-line summary for a step row. */
export function toStepSummary(step: AgentStep, palette?: Palette): string {
  const c = pal(palette)
  const n = `[${step.index}]`
  if (!step.ok) {
    const reason = step.error ?? '失败'
    const label = step.type === 'fetch' ? '读取' : step.type === 'search' ? '搜索' : step.toolName
    return `${c.dim(n)} ${c.red('✗')} ${label} · ${reason}`
  }
  if (step.type === 'search') {
    const providers = (step.providers ?? []).map((p) => providerMark(p, c)).join(' ')
    const count = step.sourceCount !== undefined ? ` · ${step.sourceCount} 条` : ''
    return `${c.dim(n)} 搜索 "${step.query ?? ''}"${providers ? ` · ${providers}` : ''}${count}`
  }
  if (step.type === 'fetch') {
    const label = step.title ? `《${step.title}》` : step.url ?? ''
    const chars = step.bodyChars !== undefined ? ` · ${formatCount(step.bodyChars)} 字` : ''
    let media = ''
    if (step.assetCount) {
      media = ` · ${step.assetCount} 项媒体`
      if (step.verifiedCount) media += c.blue(`(${step.verifiedCount} 已验证)`)
    }
    return `${c.dim(n)} 读取${label}${chars}${media}`
  }
  return `${c.dim(n)} ${step.toolName}`
}

/** Multi-line detail lines for an expanded step. */
export function toStepDetail(step: AgentStep, palette?: Palette): string[] {
  const c = pal(palette)
  const lines: string[] = []
  lines.push(`${c.cyan('类型')}: ${step.type}  ${c.cyan('工具')}: ${step.toolName}  ${c.cyan('耗时')}: ${step.elapsedMs}ms`)
  if (step.query) lines.push(`${c.cyan('搜索词')}: ${step.query}`)
  if (step.url) lines.push(`${c.cyan('抓取 URL')}: ${step.url}`)
  if (step.finalUrl && step.finalUrl !== step.url) lines.push(`${c.cyan('终态 URL')}: ${step.finalUrl}`)
  if (step.statusCode !== undefined) lines.push(`${c.cyan('HTTP')}: ${step.statusCode}`)
  if (step.bodyChars !== undefined) lines.push(`${c.cyan('正文')}: ${step.bodyChars} 字`)
  if (step.providers && step.providers.length > 0) {
    lines.push(`${c.cyan('来源四态')}:`)
    for (const p of step.providers) {
      const mark =
        p.state === 'success' ? c.blue('✓') : p.state === 'error' ? c.red('✗') : p.state === 'empty' ? c.dim('○') : c.dim('–')
      const extra = [
        `${p.count} 条`,
        p.error_type ? `error_type=${p.error_type}` : '',
        p.reason ? `reason=${p.reason}` : '',
      ]
        .filter(Boolean)
        .join(' ')
      lines.push(`  ${mark} ${p.id} (${p.state}) ${extra}`)
    }
  }
  if (step.assetCount) lines.push(`${c.cyan('媒体')}: ${step.assetCount} 项，其中 ${step.verifiedCount ?? 0} 项已验证`)
  if (!step.ok && step.error) lines.push(`${c.red('失败原因')}: ${step.error}`)
  return lines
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

/** Human-readable one-liner for why the run stopped. */
export function formatStopReason(reason: AgentStopReason): string {
  switch (reason) {
    case 'answered':
      return '正常作答'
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
