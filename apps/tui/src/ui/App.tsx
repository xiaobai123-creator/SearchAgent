/**
 * Interactive TUI root. Four-part turns (question → collapsible process block
 * → answer card → optional citation row), a slash-command palette, cross-turn
 * keyboard navigation, and mouse-click collapsing of completed process blocks.
 * Every colour comes from THEME via ROLE_TO_INK_COLOR.
 *
 * The dynamic area is rendered inside a fixed-height scroll viewport whose
 * frame height stays strictly below the terminal rows. This keeps Ink's
 * in-place redraw path active, so tall content never pushes duplicated frames
 * into the terminal scrollback; long content scrolls inside the app instead
 * (mouse wheel / PgUp / PgDn / Home / End).
 *
 * @module @search-agent/tui/ui/App
 */

import React, { useEffect, useRef, useState } from 'react'
import { Box, Static, Text, measureElement, useApp, useBoxMetrics, useInput, useWindowSize } from 'ink'
import type { DOMElement } from 'ink'
import type { AgentStep, AgentRunResult } from '@search-agent/core-agent-loop'
import type { LlmMessage } from '@search-agent/core-llm'
import type { StatusInfo } from '../cli.ts'
import type { ColorRole } from '../view-model.ts'
import type { CursorReport, MouseClick, MouseWheel, ToggleRow } from '../mouse.ts'
import { frameTopRow, hitTestToggleLine, stripMouseSequences } from '../mouse.ts'
import {
  ROLE_TO_INK_COLOR,
  SCROLL_WHEEL_STEP,
  THEME,
  buildProcessTrace,
  clampScrollTop,
  enterEffectiveInput,
  formatStopReason,
  formatViolations,
  nextScrollTop,
  parseCommand,
  resolveNavigationRow,
  resolveRowEnter,
  summaryLine,
  toggleAllTurns,
  toggleTurnExpanded,
  totalNavigationRows,
} from '../view-model.ts'
import { completeFromPalette, filterCommands, isPaletteOpen, movePaletteSelection } from '../command-palette.ts'
import { AnswerCard } from './AnswerCard.tsx'
import { Banner } from './banner-view.tsx'
import { CommandPalette } from './CommandPalette.tsx'
import { StepList } from './StepList.tsx'
import { useMouseClick } from './use-mouse-click.ts'

/** Only what the app needs from the runtime (injected for testability). */
export interface Runner {
  run(
    question: string,
    opts: { system: string; history?: readonly LlmMessage[]; onStep?: (s: AgentStep) => void },
  ): Promise<AgentRunResult>
}

export interface AppProps {
  runner: Runner
  system: string
  getStatus?: () => StatusInfo
}

interface Turn {
  question: string
  result: AgentRunResult
  elapsedMs: number
}

interface ScrollState {
  readonly offset: number
  /** When true the view sticks to the bottom as content grows. */
  readonly follow: boolean
}

interface ScrollInfo {
  readonly contentHeight: number
  readonly viewportHeight: number
  readonly viewportLimit: number
  readonly maxScrollTop: number
  readonly scrollTop: number
}

type InkColor = NonNullable<React.ComponentProps<typeof Text>['color']>

const inkProps = (role: ColorRole): { color?: InkColor } => {
  const c = ROLE_TO_INK_COLOR[role]
  return c ? { color: c as InkColor } : {}
}

const PLACEHOLDER = '问点什么…「巴黎世家风格西游记服装图片链接」'
const HINT = 'tab 补全 · ↑↓ 选择 · enter 执行 · ctrl+c 退出'

/** Interactive application. */
export function App({ runner, system, getStatus }: AppProps): React.ReactElement {
  const { exit } = useApp()
  const { rows } = useWindowSize()
  const [input, setInput] = useState('')
  const [turns, setTurns] = useState<Turn[]>([])
  const [liveSteps, setLiveSteps] = useState<AgentStep[]>([])
  const [running, setRunning] = useState(false)
  const [cursor, setCursor] = useState(0)
  const [expandedTurns, setExpandedTurns] = useState<ReadonlySet<number>>(new Set())
  const [expandedCitations, setExpandedCitations] = useState<ReadonlySet<number>>(new Set())
  const [notice, setNotice] = useState<string[]>([])
  const [paletteIndex, setPaletteIndex] = useState(0)
  const [scroll, setScroll] = useState<ScrollState>({ offset: 0, follow: true })
  const historyRef = useRef<LlmMessage[]>([])
  const rootRef = useRef<DOMElement | null>(null)
  const viewportRef = useRef<DOMElement | null>(null)
  const contentRef = useRef<DOMElement | null>(null)
  const headerNodes = useRef(new Map<number, DOMElement>())
  const turnNodes = useRef(new Map<number, DOMElement>())
  const toggleRowsRef = useRef<readonly ToggleRow[]>([])
  const frameHeightRef = useRef(0)
  const pendingClickRef = useRef<MouseClick | null>(null)
  const pendingTurnScrollRef = useRef<number | null>(null)
  const scrollInfoRef = useRef<ScrollInfo>({
    contentHeight: 0,
    viewportHeight: 0,
    viewportLimit: 0,
    maxScrollTop: 0,
    scrollTop: 0,
  })

  const viewportMetrics = useBoxMetrics(viewportRef)
  const contentMetrics = useBoxMetrics(contentRef)
  const paletteOpen = !running && isPaletteOpen(input)
  const paletteCommands = paletteOpen ? filterCommands(input) : []
  const turnMetas = turns.map((t) => ({ citationCount: t.result.citations.length }))
  const navRows = totalNavigationRows(turnMetas)
  const currentRow = resolveNavigationRow(cursor, turnMetas)
  const status = getStatus?.()

  // Frame height = viewport + fixed footer must stay below the terminal rows
  // so Ink never switches to its full-viewport clear path (which would push
  // duplicated frame fragments into the scrollback).
  const footerHeight = running ? 1 : 3
  const viewportLimit = Math.max(1, rows - footerHeight - 1)
  const viewportHeight = viewportMetrics.clientHeight > 0 ? viewportMetrics.clientHeight : viewportLimit
  const maxScrollTop = Math.max(0, contentMetrics.height - viewportHeight)
  const scrollTop = scroll.follow
    ? maxScrollTop
    : clampScrollTop(scroll.offset, contentMetrics.height, viewportHeight)
  scrollInfoRef.current = {
    contentHeight: contentMetrics.height,
    viewportHeight,
    viewportLimit,
    maxScrollTop,
    scrollTop,
  }

  useInput((rawChar, key) => {
    const char = stripMouseSequences(rawChar)
    if (char === '' && rawChar !== '') return
    if (key.ctrl && char === 'c') {
      exit()
      return
    }
    if (key.pageUp) {
      scrollBy(-Math.max(1, scrollInfoRef.current.viewportHeight - 2))
      return
    }
    if (key.pageDown) {
      scrollBy(Math.max(1, scrollInfoRef.current.viewportHeight - 2))
      return
    }
    if (key.home) {
      scrollToTop()
      return
    }
    if (key.end) {
      scrollToBottom()
      return
    }
    if (running) return

    const enter = key.return || char.includes('\r') || char.includes('\n')
    if (enter) {
      const effective = enterEffectiveInput(char, input)
      const parsed = parseCommand(effective)
      if (effective.trim() !== '' && parsed.kind !== 'message' && parsed.kind !== 'unknown') {
        void runCommand(parsed.kind)
        return
      }
      if (paletteOpen) {
        if (paletteCommands.length > 0) {
          const choice = paletteCommands[Math.min(paletteIndex, paletteCommands.length - 1)]!
          void runCommand(parseCommand(choice.name).kind)
        } else if (effective.trim().startsWith('/')) {
          setNotice([`未知命令 ${effective.trim()}。可用命令：/all /clear /help /model /quit /status`])
        }
        return
      }
      const rowAction = resolveRowEnter(effective, currentRow)
      if (rowAction === 'toggle-process' && currentRow) {
        setExpandedTurns((s) => toggleTurnExpanded(s, currentRow.turnIndex))
        return
      }
      if (rowAction === 'toggle-citations' && currentRow) {
        toggleCitation(currentRow.turnIndex)
        return
      }
      void submit(effective)
      return
    }

    if (key.upArrow) {
      if (paletteOpen) setPaletteIndex((i) => movePaletteSelection(i, -1, paletteCommands.length))
      else setCursor((c) => Math.max(0, c - 1))
      return
    }
    if (key.downArrow) {
      if (paletteOpen) setPaletteIndex((i) => movePaletteSelection(i, 1, paletteCommands.length))
      else setCursor((c) => Math.min(Math.max(0, navRows - 1), c + 1))
      return
    }
    if (key.tab) {
      if (paletteOpen && paletteCommands.length > 0) {
        const choice = paletteCommands[Math.min(paletteIndex, paletteCommands.length - 1)]!
        setInput(completeFromPalette(choice))
      }
      return
    }
    if (key.escape) {
      if (paletteOpen) setInput('')
      else if (currentRow?.kind === 'process') setExpandedTurns((s) => {
        const next = new Set(s)
        next.delete(currentRow.turnIndex)
        return next
      })
      return
    }
    if (key.leftArrow) {
      if (currentRow?.kind === 'process') setExpandedTurns((s) => {
        const next = new Set(s)
        next.delete(currentRow.turnIndex)
        return next
      })
      return
    }
    if (key.rightArrow) {
      if (currentRow?.kind === 'process') setExpandedTurns((s) => new Set(s).add(currentRow.turnIndex))
      return
    }
    if (key.backspace || key.delete) {
      setInput((v) => v.slice(0, -1))
      return
    }
    if (char && !key.ctrl && !key.meta) {
      setInput((v) => v + char)
    }
  })

  useEffect(() => {
    const root = rootRef.current
    if (!root) return
    frameHeightRef.current = measureElement(root).height
    const rows: ToggleRow[] = []
    for (const [turnIndex, node] of headerNodes.current) {
      const metrics = measureElement(node)
      rows.push({ turnIndex, y: metrics.y, height: Math.max(1, metrics.height) })
    }
    toggleRowsRef.current = rows
    const pendingTurn = pendingTurnScrollRef.current
    if (pendingTurn !== null) {
      pendingTurnScrollRef.current = null
      const node = turnNodes.current.get(pendingTurn)
      if (node) setScroll({ offset: measureElement(node).y, follow: false })
    }
  })

  const { queryCursor } = useMouseClick({
    enabled: true,
    onClick: handleMouseClick,
    onWheel: handleWheel,
    onCursorReport: handleCursorReport,
  })

  function setHeaderNode(turnIndex: number, node: DOMElement | null): void {
    if (node) headerNodes.current.set(turnIndex, node)
    else headerNodes.current.delete(turnIndex)
  }

  function setTurnNode(turnIndex: number, node: DOMElement | null): void {
    if (node) turnNodes.current.set(turnIndex, node)
    else turnNodes.current.delete(turnIndex)
  }

  function scrollBy(delta: number): void {
    setScroll((prev) => {
      const info = scrollInfoRef.current
      const current = prev.follow
        ? info.maxScrollTop
        : clampScrollTop(prev.offset, info.contentHeight, info.viewportHeight)
      const next = nextScrollTop(current, delta, info.contentHeight, info.viewportHeight)
      return { offset: next, follow: next >= info.maxScrollTop }
    })
  }

  function scrollToTop(): void {
    setScroll({ offset: 0, follow: scrollInfoRef.current.maxScrollTop <= 0 })
  }

  function scrollToBottom(): void {
    setScroll({ offset: scrollInfoRef.current.maxScrollTop, follow: true })
  }

  function handleWheel(wheel: MouseWheel): void {
    scrollBy(wheel.direction === 'up' ? -SCROLL_WHEEL_STEP : SCROLL_WHEEL_STEP)
  }

  function handleMouseClick(click: MouseClick): void {
    if (running) return
    pendingClickRef.current = click
    queryCursor()
  }

  function handleCursorReport(report: CursorReport): void {
    const click = pendingClickRef.current
    pendingClickRef.current = null
    if (!click || running) return
    const info = scrollInfoRef.current
    const viewportRows = rows > 0 ? rows : 24
    const top = frameTopRow(report.row - 1, frameHeightRef.current, viewportRows)
    const frameLine = click.y - 1 - top
    if (frameLine < 0 || frameLine >= info.viewportLimit) return
    // Header rows are measured in unscrolled content coordinates.
    const turnIndex = hitTestToggleLine(frameLine + info.scrollTop, toggleRowsRef.current)
    if (turnIndex === undefined) return
    setExpandedTurns((s) => toggleTurnExpanded(s, turnIndex))
  }

  function toggleCitation(turnIndex: number): void {
    setExpandedCitations((s) => {
      const next = new Set(s)
      if (next.has(turnIndex)) next.delete(turnIndex)
      else next.add(turnIndex)
      return next
    })
  }

  function runCommand(kind: ReturnType<typeof parseCommand>['kind']): void {
    setInput('')
    setNotice([])
    setPaletteIndex(0)
    switch (kind) {
      case 'quit':
        exit()
        return
      case 'clear':
        setTurns([])
        setLiveSteps([])
        setCursor(0)
        setExpandedTurns(new Set())
        setExpandedCitations(new Set())
        setScroll({ offset: 0, follow: true })
        historyRef.current = []
        return
      case 'all':
        setExpandedTurns((s) => toggleAllTurns(s, turns.length))
        return
      case 'help':
        setNotice(['可用命令：', ...paletteHelpLines()])
        return
      case 'model': {
        const st = getStatus?.()
        setNotice([`当前模型：${st?.model ?? '未知'}${st?.baseUrl ? `（${st.baseUrl}）` : ''}`])
        return
      }
      case 'status':
        setNotice(formatStatus(getStatus?.()))
        return
      case 'unknown':
        setNotice([`未知命令。可用命令：${'/all /clear /help /model /quit /status'}`])
        return
      default:
        return
    }
  }

  async function submit(override?: string): Promise<void> {
    const raw = override !== undefined && override !== '' ? override : input
    const parsed = parseCommand(raw)
    setInput('')
    setNotice([])
    setPaletteIndex(0)
    if (parsed.kind !== 'message') {
      runCommand(parsed.kind)
      return
    }
    const q = parsed.arg
    if (q === '') return
    setRunning(true)
    setLiveSteps([])
    setExpandedCitations(new Set())
    setCursor(0)
    setScroll({ offset: 0, follow: true })
    const turnIndex = turns.length
    const expandNewTurn = (): void => {
      setExpandedTurns((s) => {
        if (s.has(turnIndex)) return s
        const next = new Set(s)
        next.add(turnIndex)
        return next
      })
    }
    const startedAt = Date.now()
    try {
      const result = await runner.run(q, {
        system,
        history: historyRef.current,
        onStep: (step) => setLiveSteps((prev) => [...prev, step]),
      })
      historyRef.current = [...result.messages]
      pendingTurnScrollRef.current = turnIndex
      setTurns((prev) => [...prev, { question: q, result, elapsedMs: Date.now() - startedAt }])
      expandNewTurn()
    } catch (error) {
      const elapsedMs = Date.now() - startedAt
      pendingTurnScrollRef.current = turnIndex
      setTurns((prev) => [
        ...prev,
        {
          question: q,
          elapsedMs,
          result: {
            answer: `运行失败：${error instanceof Error ? error.message : String(error)}`,
            citations: [],
            iterations: 0,
            stopReason: 'answered',
            steps: [],
            messages: [],
          },
        },
      ])
      expandNewTurn()
    } finally {
      setRunning(false)
    }
  }

  return (
    <Box ref={rootRef} flexDirection="column">
      <Static items={['banner']}>
        {() => <Banner key="banner" />}
      </Static>

      <Box
        ref={viewportRef}
        height={viewportLimit}
        overflow="hidden"
        contentOffsetY={scrollTop}
        flexDirection="column"
      >
        <Box ref={contentRef} flexShrink={0} flexDirection="column">
          {turns.map((turn, i) => {
            const row = currentRow?.turnIndex === i ? currentRow : undefined
            const processSelected = row?.kind === 'process'
            const citationSelected = row?.kind === 'citation'
            const stopReason = formatStopReason(turn.result.stopReason)
            const expanded = expandedTurns.has(i)
            const citationsOpen = expandedCitations.has(i)
            return (
              <Box key={i} ref={(node) => setTurnNode(i, node)} flexDirection="column" marginBottom={1}>
                <Text {...inkProps('accent')}>❯ {turn.question}</Text>
                <Box ref={(node) => setHeaderNode(i, node)} marginTop={1}>
                  <Text color={THEME.brand}>{expanded ? '− ' : '+ '}</Text>
                  <Text
                    color={processSelected ? THEME.brandStrong : THEME.muted}
                    bold={processSelected}
                  >
                    {processSelected ? '▶ ' : ''}
                    {summaryLine(turn.result.steps, turn.elapsedMs)}
                  </Text>
                </Box>
                {expanded && (
                  <Box flexDirection="column" paddingLeft={2}>
                    <StepList
                      steps={turn.result.steps}
                      state={{ cursor: 0, expanded: new Set() }}
                      running={false}
                      items={buildProcessTrace(turn.result.messages, turn.result.steps, turn.question)}
                    />
                  </Box>
                )}
                <Box marginTop={1}>
                  <AnswerCard answer={turn.result.answer} />
                </Box>
                {formatViolations(getViolations(turn.result)).map((line, j) => (
                  <Text key={`v${j}`} {...inkProps('err')}>
                    {line}
                  </Text>
                ))}
                {turn.result.citations.length > 0 && (
                  <Box flexDirection="column" marginTop={1}>
                    <Text color={citationSelected ? THEME.brandStrong : THEME.muted} bold={citationSelected}>
                      {citationSelected ? '▶ ' : '  '}
                      引用 {turn.result.citations.length} 条{citationsOpen ? '' : '（Enter 展开）'}
                    </Text>
                    {citationsOpen &&
                      turn.result.citations.map((c, j) => (
                        <Text key={j} {...inkProps('citation')}>
                          {'    '}
                          {j + 1}. {c.title ? `${c.title} — ` : ''}
                          {c.url}
                        </Text>
                      ))}
                  </Box>
                )}
                {stopReason !== '' && (
                  <Text {...inkProps('dim')}>  {stopReason}</Text>
                )}
              </Box>
            )
          })}

          {running && (
            <Box flexDirection="column" marginBottom={1}>
              <Text color={THEME.brand}>⠋ 检索中…</Text>
              {liveSteps.length > 0 && <StepList steps={liveSteps} state={{ cursor: 0, expanded: new Set() }} running />}
            </Box>
          )}

          {notice.length > 0 &&
            notice.map((line, i) => (
              <Text key={i} {...inkProps(i === 0 ? 'accent' : 'dim')}>
                {line}
              </Text>
            ))}

          {paletteOpen && <CommandPalette commands={paletteCommands} selected={paletteIndex} />}
        </Box>
      </Box>

      {!running && (
        <Box
          flexDirection="column"
          borderStyle="bold"
          borderTop={false}
          borderRight={false}
          borderBottom={false}
          borderColor={THEME.brand}
          paddingLeft={1}
        >
          <Box>
            <Text color={THEME.brand}>❯ </Text>
            {input === '' ? <Text color={THEME.muted}>{PLACEHOLDER}</Text> : <Text color={THEME.text}>{input}</Text>}
            <Text color={THEME.brandStrong}>▌</Text>
          </Box>
          <Text color={THEME.muted}>
            Build · {status?.model ?? '未知'} · {mainDomain(status?.baseUrl)}
          </Text>
        </Box>
      )}

      <Text color={THEME.muted}>{HINT}</Text>
    </Box>
  )
}

/** Bare hostname of a base URL for the status line. */
function mainDomain(baseUrl: string | undefined): string {
  if (!baseUrl) return '未知'
  try {
    return new URL(baseUrl).host
  } catch {
    return baseUrl
  }
}

function getViolations(result: AgentRunResult): string[] {
  const raw = result.diagnostics?.['groundingViolations']
  return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string') : []
}

function paletteHelpLines(): string[] {
  return [
    '/all     展开/收起全部检索过程',
    '/clear   清空会话',
    '/help    查看命令',
    '/model   显示当前模型',
    '/quit    退出',
    '/status  当前模型 / API base / 源可用性 / env 状态',
  ]
}

/** Format /status lines from the injected status snapshot. */
function formatStatus(st: StatusInfo | undefined): string[] {
  if (!st) return ['状态不可用']
  const sources = st.sources.map((s) => `${s.id}:${s.state}`).join('  ')
  const env = st.env.map((e) => `${e.name}:${e.set ? '已设置' : '未设置'}`).join('  ')
  return [`模型：${st.model ?? '未知'}`, `API base：${st.baseUrl ?? '未知'}`, `搜索源：${sources || '无'}`, `env：${env}`]
}

export default App
