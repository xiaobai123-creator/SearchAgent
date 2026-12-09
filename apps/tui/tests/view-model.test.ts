import { describe, expect, it } from 'vitest'
import type { AgentStep } from '@search-agent/core-agent-loop'
import type { CollapseState } from '@search-agent/tui'
import {
  toStepSummary,
  toStepDetail,
  reduceCollapse,
  reduceCitations,
  navigationRowCount,
  citationRowSelected,
  resolveEnterAction,
  enterEffectiveInput,
  resolveNavigationRow,
  resolveRowEnter,
  totalNavigationRows,
  toggleTurnExpanded,
  toggleAllTurns,
  parseCommand,
  summaryLine,
  hostnameOf,
  formatStopReason,
  formatViolations,
  formatCount,
} from '@search-agent/tui'

const searchStep: AgentStep = {
  index: 1,
  type: 'search',
  toolName: 'web_search',
  query: 'APEC 帽子菜',
  providers: [
    { id: 'tavily', state: 'success', count: 5 },
    { id: 'deepseek-search', state: 'success', count: 4 },
    { id: 'bing-rss', state: 'error', count: 0, error_type: 'timeout' },
  ],
  sourceCount: 12,
  elapsedMs: 820,
  ok: true,
}

const fetchStep: AgentStep = {
  index: 2,
  type: 'fetch',
  toolName: 'web_fetch',
  url: 'https://x/a',
  finalUrl: 'https://x/a',
  title: '页面标题',
  bodyChars: 8200,
  assetCount: 4,
  verifiedCount: 1,
  elapsedMs: 300,
  ok: true,
}

const gatedStep: AgentStep = {
  index: 3,
  type: 'search',
  toolName: 'web_search',
  query: 'same',
  elapsedMs: 0,
  ok: false,
  error: '重复查询，已拒绝',
}

describe('toStepSummary', () => {
  it('renders search providers marks and count', () => {
    const line = toStepSummary(searchStep)
    expect(line).toContain('搜索 "APEC 帽子菜"')
    expect(line).toContain('tavily✓')
    expect(line).toContain('deepseek-search✓')
    expect(line).toContain('bing-rss✗')
    expect(line).toContain('12 条')
  })
  it('renders fetch title/chars/media', () => {
    const line = toStepSummary(fetchStep)
    expect(line).toContain('读取《页面标题》')
    expect(line).toContain('8.2k 字')
    expect(line).toContain('4 项媒体')
    expect(line).toContain('✓已验证') // unified suffix, no "(N 已验证)"
  })
  it('renders gate-rejected step as ok:false with reason', () => {
    const line = toStepSummary(gatedStep)
    expect(line).toContain('✗')
    expect(line).toContain('重复查询，已拒绝')
  })
})

describe('toStepDetail', () => {
  it('includes provider four-state details with error_type/reason', () => {
    const lines = toStepDetail(searchStep).join('\n')
    expect(lines).toContain('tavily (success)')
    expect(lines).toContain('error_type=timeout')
  })
  it('includes fetch URL/status/chars/assets', () => {
    const lines = toStepDetail(fetchStep).join('\n')
    expect(lines).toContain('抓取 URL: https://x/a')
    expect(lines).toContain('8200 字')
    expect(lines).toContain('4 项，其中 1 项已验证')
  })
})

describe('reduceCollapse', () => {
  it('moves the cursor within bounds', () => {
    let s: CollapseState = { cursor: 0, expanded: new Set<number>() }
    s = reduceCollapse(s, { type: 'move-down', count: 3 })
    expect(s.cursor).toBe(1)
    s = reduceCollapse({ cursor: 2, expanded: new Set() } satisfies CollapseState, { type: 'move-down', count: 3 })
    expect(s.cursor).toBe(2)
    s = reduceCollapse({ cursor: 0, expanded: new Set() } satisfies CollapseState, { type: 'move-up' })
    expect(s.cursor).toBe(0)
  })
  it('toggles / expands / collapses and expand-all', () => {
    let s: CollapseState = { cursor: 1, expanded: new Set<number>() }
    s = reduceCollapse(s, { type: 'toggle' })
    expect(s.expanded.has(1)).toBe(true)
    s = reduceCollapse(s, { type: 'toggle' })
    expect(s.expanded.has(1)).toBe(false)
    s = reduceCollapse(s, { type: 'expand' })
    expect(s.expanded.has(1)).toBe(true)
    s = reduceCollapse(s, { type: 'collapse' })
    expect(s.expanded.has(1)).toBe(false)
    s = reduceCollapse(s, { type: 'expand-all', count: 4 })
    expect([...s.expanded].sort()).toEqual([0, 1, 2, 3])
  })
})

describe('formatters', () => {
  it('formatStopReason silences answered and maps the other two', () => {
    expect(formatStopReason('answered')).toBe('')
    expect(formatStopReason('forced')).toContain('强制收敛')
    expect(formatStopReason('maxIterations')).toContain('最大轮次')
  })
  it('formatViolations renders warnings only when non-empty', () => {
    expect(formatViolations([])).toEqual([])
    expect(formatViolations(['https://fake/x']).join('\n')).toContain('https://fake/x')
  })
  it('formatCount compacts thousands', () => {
    expect(formatCount(8200)).toBe('8.2k')
    expect(formatCount(999)).toBe('999')
  })
})

describe('parseCommand', () => {
  it('recognizes known commands', () => {
    expect(parseCommand('/help').kind).toBe('help')
    expect(parseCommand('/status').kind).toBe('status')
    expect(parseCommand('/model').kind).toBe('model')
    expect(parseCommand('/all').kind).toBe('all')
    expect(parseCommand('/clear').kind).toBe('clear')
    expect(parseCommand('/quit').kind).toBe('quit')
  })
  it('treats unknown slash input as unknown', () => {
    expect(parseCommand('/nope').kind).toBe('unknown')
  })
  it('treats plain text as a message', () => {
    const p = parseCommand('  APEC 帽子菜是什么 ')
    expect(p.kind).toBe('message')
    expect(p.arg).toBe('APEC 帽子菜是什么')
  })
})

describe('reduceCitations', () => {
  it('defaults collapsed and toggles', () => {
    let s = { expanded: false }
    s = reduceCitations(s, { type: 'toggle' })
    expect(s.expanded).toBe(true)
    s = reduceCitations(s, { type: 'toggle' })
    expect(s.expanded).toBe(false)
    s = reduceCitations({ expanded: true }, { type: 'reset' })
    expect(s.expanded).toBe(false)
  })
})

describe('citation row navigation', () => {
  it('counts one citation row and selects only that row when citations exist', () => {
    expect(navigationRowCount(2, 1)).toBe(3)
    expect(navigationRowCount(2, 0)).toBe(2)
    expect(citationRowSelected(2, 2, 1)).toBe(true)
    expect(citationRowSelected(1, 2, 1)).toBe(false)
    expect(citationRowSelected(2, 2, 0)).toBe(false)
  })

  it('allows down to reach the citation row and clamps on the last step without citations', () => {
    const withCitations = reduceCollapse(
      { cursor: 1, expanded: new Set<number>() } satisfies CollapseState,
      { type: 'move-down', count: navigationRowCount(2, 1) },
    )
    expect(withCitations.cursor).toBe(2)
    const withoutCitations = reduceCollapse(
      { cursor: 1, expanded: new Set<number>() } satisfies CollapseState,
      { type: 'move-down', count: navigationRowCount(2, 0) },
    )
    expect(withoutCitations.cursor).toBe(1)
  })

  it('toggles only for empty input on the citation row and otherwise submits', () => {
    expect(resolveEnterAction('', 2, 2, 1)).toBe('toggle-citations')
    expect(resolveEnterAction('  ', 2, 2, 1)).toBe('toggle-citations')
    expect(resolveEnterAction('question', 2, 2, 1)).toBe('submit')
    expect(resolveEnterAction('', 1, 2, 1)).toBe('submit')
    expect(resolveEnterAction('', 2, 2, 0)).toBe('submit')
  })
})

describe('enterEffectiveInput', () => {
  it('uses a chunked printable payload with trailing newline', () => {
    expect(enterEffectiveInput('/help\r', '')).toBe('/help')
    expect(enterEffectiveInput('问题\n', '')).toBe('问题')
  })
  it('falls back to the input buffer for bare Enter', () => {
    expect(enterEffectiveInput('\r', '已输入')).toBe('已输入')
    expect(enterEffectiveInput('\r', '')).toBe('')
  })
  it('keeps a whitespace payload as-is', () => {
    expect(enterEffectiveInput('   \r', 'state')).toBe('   ')
  })
  it('submits rather than toggling when pasted text targets the citation row', () => {
    const eff = enterEffectiveInput('粘贴的问题\r', '')
    expect(resolveEnterAction(eff, 2, 2, 1)).toBe('submit')
    expect(resolveEnterAction(enterEffectiveInput('\r', ''), 2, 2, 1)).toBe('toggle-citations')
  })
})

describe('summaryLine', () => {
  it('counts ok fetch/search steps and rounds seconds', () => {
    const steps: AgentStep[] = [
      { ...fetchStep, ok: true },
      { ...fetchStep, ok: true },
      { ...fetchStep, ok: false },
      { ...searchStep, ok: true },
    ]
    expect(summaryLine(steps, 4200)).toBe('检索过程 · 搜索 1 次 · 阅读 2 篇 · 4 s')
  })
})

describe('cross-turn navigation', () => {
  it('counts one row per turn plus citation rows', () => {
    expect(totalNavigationRows([{ citationCount: 0 }, { citationCount: 2 }])).toBe(3)
  })
  it('maps a flat cursor to the right turn and row kind', () => {
    const turns = [{ citationCount: 0 }, { citationCount: 1 }]
    expect(resolveNavigationRow(0, turns)).toEqual({ turnIndex: 0, kind: 'process' })
    expect(resolveNavigationRow(1, turns)).toEqual({ turnIndex: 1, kind: 'process' })
    expect(resolveNavigationRow(2, turns)).toEqual({ turnIndex: 1, kind: 'citation' })
    expect(resolveNavigationRow(3, turns)).toBeUndefined()
  })
  it('toggles one turn and all turns', () => {
    let expanded = new Set<number>()
    expanded = toggleTurnExpanded(expanded, 1)
    expect([...expanded]).toEqual([1])
    expanded = toggleTurnExpanded(expanded, 1)
    expect(expanded.size).toBe(0)
    expect([...toggleAllTurns(new Set(), 3)].sort()).toEqual([0, 1, 2])
    expect(toggleAllTurns(new Set([0, 1, 2]), 3).size).toBe(0)
  })
})

describe('resolveRowEnter', () => {
  it('toggles the row only for empty input', () => {
    expect(resolveRowEnter('', { turnIndex: 0, kind: 'process' })).toBe('toggle-process')
    expect(resolveRowEnter('', { turnIndex: 0, kind: 'citation' })).toBe('toggle-citations')
    expect(resolveRowEnter('问题', { turnIndex: 0, kind: 'process' })).toBe('submit')
    expect(resolveRowEnter('', undefined)).toBe('submit')
  })
})

describe('hostnameOf', () => {
  it('returns host and never a bare full URL as the fallback', () => {
    expect(hostnameOf('https://www.python.org/downloads/')).toBe('www.python.org')
  })
})

describe('fetch title fallback in summary', () => {
  it('shows hostname when title missing (no bare URL)', () => {
    const { title: _omit, ...rest } = fetchStep
    const noTitle: AgentStep = { ...rest, url: 'https://www.python.org/downloads/' }
    const line = toStepSummary(noTitle)
    expect(line).toContain('www.python.org')
    expect(line).not.toContain('https://www.python.org')
  })
})
