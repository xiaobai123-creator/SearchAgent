/**
 * Interactive TUI root. Three-part turns (question → answer card → process
 * summary → optional citation row), a slash-command palette, and cross-turn
 * keyboard navigation. Every colour comes from THEME via ROLE_TO_INK_COLOR.
 *
 * @module @search-agent/tui/ui/App
 */

import React, { useRef, useState } from 'react'
import { Box, Static, Text, useApp, useInput } from 'ink'
import type { AgentStep, AgentRunResult } from '@search-agent/core-agent-loop'
import type { LlmMessage } from '@search-agent/core-llm'
import type { StatusInfo } from '../cli.ts'
import type { ColorRole } from '../view-model.ts'
import {
  ROLE_TO_INK_COLOR,
  THEME,
  buildProcessTrace,
  enterEffectiveInput,
  formatStopReason,
  formatViolations,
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
  const [input, setInput] = useState('')
  const [turns, setTurns] = useState<Turn[]>([])
  const [liveSteps, setLiveSteps] = useState<AgentStep[]>([])
  const [running, setRunning] = useState(false)
  const [cursor, setCursor] = useState(0)
  const [expandedTurns, setExpandedTurns] = useState<ReadonlySet<number>>(new Set())
  const [expandedCitations, setExpandedCitations] = useState<ReadonlySet<number>>(new Set())
  const [notice, setNotice] = useState<string[]>([])
  const [paletteIndex, setPaletteIndex] = useState(0)
  const historyRef = useRef<LlmMessage[]>([])

  const paletteOpen = !running && isPaletteOpen(input)
  const paletteCommands = paletteOpen ? filterCommands(input) : []
  const turnMetas = turns.map((t) => ({ citationCount: t.result.citations.length }))
  const navRows = totalNavigationRows(turnMetas)
  const currentRow = resolveNavigationRow(cursor, turnMetas)
  const status = getStatus?.()

  useInput((char, key) => {
    if (running) {
      if (key.ctrl && char === 'c') exit()
      return
    }
    if (key.ctrl && char === 'c') {
      exit()
      return
    }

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
    setExpandedTurns(new Set())
    setExpandedCitations(new Set())
    setCursor(0)
    const startedAt = Date.now()
    try {
      const result = await runner.run(q, {
        system,
        history: historyRef.current,
        onStep: (step) => setLiveSteps((prev) => [...prev, step]),
      })
      historyRef.current = [...result.messages]
      setTurns((prev) => [...prev, { question: q, result, elapsedMs: Date.now() - startedAt }])
    } catch (error) {
      const elapsedMs = Date.now() - startedAt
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
    } finally {
      setRunning(false)
    }
  }

  return (
    <Box flexDirection="column">
      <Static items={['banner']}>
        {() => <Banner key="banner" />}
      </Static>

      {turns.map((turn, i) => {
        const row = currentRow?.turnIndex === i ? currentRow : undefined
        const processSelected = row?.kind === 'process'
        const citationSelected = row?.kind === 'citation'
        const stopReason = formatStopReason(turn.result.stopReason)
        const expanded = expandedTurns.has(i)
        const citationsOpen = expandedCitations.has(i)
        return (
          <Box key={i} flexDirection="column" marginBottom={1}>
            <Text {...inkProps('accent')}>❯ {turn.question}</Text>
            <Box marginTop={1}>
              <AnswerCard answer={turn.result.answer} />
            </Box>
            {formatViolations(getViolations(turn.result)).map((line, j) => (
              <Text key={`v${j}`} {...inkProps('err')}>
                {line}
              </Text>
            ))}
            <Box marginTop={1}>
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
