import { describe, expect, it } from 'vitest'
import type { AgentStep } from '@search-agent/core-agent-loop'
import type { CollapseState } from '@search-agent/tui'
import {
  toStepSummary,
  toStepDetail,
  reduceCollapse,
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
    expect(line).toContain('1 已验证')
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
  it('formatStopReason maps three reasons', () => {
    expect(formatStopReason('answered')).toContain('正常')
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
