/**
 * Interactive TUI root: input loop, live step disclosure, slash commands,
 * answer + collapsible citations, retrieval overview. All colors come from the
 * role→ink-color map; no hard-coded color literals here.
 *
 * @module @search-agent/tui/ui/App
 */

import React, { useRef, useState } from 'react'
import { Box, Text, useApp, useInput } from 'ink'
import type { AgentStep, AgentRunResult } from '@search-agent/core-agent-loop'
import type { LlmMessage } from '@search-agent/core-llm'
import type { StatusInfo } from '../cli.ts'
import type { CollapseState, ColorRole } from '../view-model.ts'
import {
  ROLE_TO_INK_COLOR,
  citationRowSelected,
  enterEffectiveInput,
  formatStopReason,
  formatViolations,
  navigationRowCount,
  parseCommand,
  reduceCitations,
  reduceCollapse,
  resolveEnterAction,
  summaryLine,
} from '../view-model.ts'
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

/** Props to color a Text by role (omits `color` entirely when the role has none). */
const inkProps = (role: ColorRole): { color?: InkColor } => {
  const c = ROLE_TO_INK_COLOR[role]
  return c ? { color: c as InkColor } : {}
}

const HELP_LINES = [
  '/help    查看命令',
  '/status  当前模型 / API base / 源可用性 / env 状态',
  '/model   显示当前模型',
  '/all     展开全部步骤',
  '/clear   清空会话',
  '/quit    退出',
]

/** Interactive application. */
export function App({ runner, system, getStatus }: AppProps): React.ReactElement {
  const { exit } = useApp()
  const [input, setInput] = useState('')
  const [turns, setTurns] = useState<Turn[]>([])
  const [liveSteps, setLiveSteps] = useState<AgentStep[]>([])
  const [running, setRunning] = useState(false)
  const [collapse, setCollapse] = useState<CollapseState>({ cursor: 0, expanded: new Set() })
  const [citations, setCitations] = useState({ expanded: false })
  const [notice, setNotice] = useState<string[]>([])
  const historyRef = useRef<LlmMessage[]>([])

  const lastTurn = turns[turns.length - 1]
  const activeSteps = running ? liveSteps : lastTurn?.result.steps ?? []
  const citationCount = !running && lastTurn && lastTurn.result.citations.length > 0 ? 1 : 0
  const navRows = navigationRowCount(activeSteps.length, citationCount)
  const citationsSelected = citationRowSelected(collapse.cursor, activeSteps.length, citationCount)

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
      if (resolveEnterAction(effective, collapse.cursor, activeSteps.length, citationCount) === 'toggle-citations') {
        setCitations((s) => reduceCitations(s, { type: 'toggle' }))
      } else {
        void submit(effective)
      }
      return
    }
    if (key.upArrow) {
      setCollapse((s) => reduceCollapse(s, { type: 'move-up' }))
      return
    }
    if (key.downArrow) {
      setCollapse((s) => reduceCollapse(s, { type: 'move-down', count: navRows }))
      return
    }
    if (key.rightArrow) {
      setCollapse((s) => reduceCollapse(s, { type: 'expand' }))
      return
    }
    if (key.leftArrow || key.escape) {
      setCollapse((s) => reduceCollapse(s, { type: 'collapse' }))
      return
    }
    if (key.backspace || key.delete) {
      setInput((v) => v.slice(0, -1))
      return
    }
    if (char) setInput((v) => v + char)
  })

  async function submit(override?: string): Promise<void> {
    // When invoked from a bare Enter key, fall back to current input buffer.
    const raw = override !== undefined && override !== '' ? override : input
    const parsed = parseCommand(raw)
    setInput('')
    setNotice([])
    switch (parsed.kind) {
      case 'quit':
        exit()
        return
      case 'clear':
        setTurns([])
        setLiveSteps([])
        setCollapse({ cursor: 0, expanded: new Set() })
        setCitations({ expanded: false })
        historyRef.current = []
        return
      case 'all':
        setCollapse((s) => reduceCollapse(s, { type: 'expand-all', count: activeSteps.length }))
        return
      case 'help':
        setNotice(['可用命令：', ...HELP_LINES])
        return
      case 'model': {
        const st = getStatus?.()
        setNotice([`当前模型：${st?.model ?? '未知'}${st?.baseUrl ? `（${st.baseUrl}）` : ''}`])
        return
      }
      case 'status': {
        setNotice(formatStatus(getStatus?.()))
        return
      }
      case 'unknown':
        setNotice([`未知命令 ${parsed.arg}。可用命令：/help /status /model /all /clear /quit`])
        return
      case 'message':
        break
    }
    const q = parsed.arg
    if (q === '') return
    setRunning(true)
    setLiveSteps([])
    setCollapse({ cursor: 0, expanded: new Set() })
    setCitations({ expanded: false })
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
      {turns.map((turn, i) => {
        const latestCitations = i === turns.length - 1
        return (
        <Box key={i} flexDirection="column" marginBottom={1}>
          <Text {...inkProps('accent')}>❯ {turn.question}</Text>
          <Text {...inkProps('dim')}>  [{formatStopReason(turn.result.stopReason)}]</Text>
          {formatViolations(getViolations(turn.result)).map((line, j) => (
            <Text key={j} {...inkProps('err')}>
              {line}
            </Text>
          ))}
          <Text {...inkProps('answer')}>{turn.result.answer}</Text>
          {turn.result.citations.length > 0 && (
            <Box flexDirection="column">
              <Text
                {...(latestCitations && citationsSelected ? inkProps('accent') : inkProps('dim'))}
                {...(latestCitations && citationsSelected ? { bold: true } : {})}
              >
                {latestCitations && citationsSelected ? '▶ ' : latestCitations ? '  ' : ''}
                引用 {turn.result.citations.length} 条
                {citations.expanded ? '' : '（Enter 展开）'}
              </Text>
              {citations.expanded &&
                turn.result.citations.map((c, j) => (
                  <Text key={j} {...inkProps('citation')}>
                    {'  '}
                    {j + 1}. {c.title ? `${c.title} — ` : ''}
                    {c.url}
                  </Text>
                ))}
            </Box>
          )}
          <Text {...inkProps('dim')}>{summaryLine(turn.result.steps, turn.elapsedMs)}</Text>
        </Box>
        )
      })}

      {activeSteps.length > 0 && (
        <Box flexDirection="column" marginBottom={1}>
          <Text {...inkProps('accent')}>检索过程（↑↓ 选择，Enter/→ 展开，← 收起，/all 全部展开）：</Text>
          <StepList steps={activeSteps} state={collapse} running={running} />
        </Box>
      )}

      {notice.length > 0 &&
        notice.map((line, i) => (
          <Text key={i} {...inkProps(i === 0 ? 'accent' : 'dim')}>
            {line}
          </Text>
        ))}

      <Text {...inkProps('dim')}>/help 命令 · /all 展开 · ↑↓ 选步骤 · Enter 展开/发送</Text>

      {!running && (
        <Box>
          <Text {...inkProps('accent')}>❯ </Text>
          <Text {...inkProps('answer')}>{input}</Text>
          <Text {...inkProps('accent')}>▌</Text>
        </Box>
      )}
    </Box>
  )
}

function getViolations(result: AgentRunResult): string[] {
  const raw = result.diagnostics?.['groundingViolations']
  return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string') : []
}

/** Format /status lines from the injected status snapshot. */
function formatStatus(st: StatusInfo | undefined): string[] {
  if (!st) return ['状态不可用']
  const sources = st.sources.map((s) => `${s.id}:${s.state}`).join('  ')
  const env = st.env.map((e) => `${e.name}:${e.set ? '已设置' : '未设置'}`).join('  ')
  return [
    `模型：${st.model ?? '未知'}`,
    `API base：${st.baseUrl ?? '未知'}`,
    `搜索源：${sources || '无'}`,
    `env：${env}`,
  ]
}

export default App
