/**
 * Interactive TUI root: input loop, live step disclosure, answer + citations.
 *
 * @module @search-agent/tui/ui/App
 */

import React, { useRef, useState } from 'react'
import { Box, Text, useApp, useInput } from 'ink'
import type { AgentStep, AgentRunResult } from '@search-agent/core-agent-loop'
import type { LlmMessage } from '@search-agent/core-llm'
import type { CollapseState } from '../view-model.ts'
import { formatStopReason, formatViolations, reduceCollapse } from '../view-model.ts'
import { StepList } from './StepList.tsx'

/** What the app needs from the runtime (injected to keep it testable). */
export interface Runner {
  run(question: string, opts: { system: string; history?: readonly LlmMessage[]; onStep?: (s: AgentStep) => void }): Promise<AgentRunResult>
}

export interface AppProps {
  runner: Runner
  system: string
}

interface Turn {
  question: string
  result: AgentRunResult
}

/** Interactive application. */
export function App({ runner, system }: AppProps): React.ReactElement {
  const { exit } = useApp()
  const [input, setInput] = useState('')
  const [turns, setTurns] = useState<Turn[]>([])
  const [liveSteps, setLiveSteps] = useState<AgentStep[]>([])
  const [running, setRunning] = useState(false)
  const [collapse, setCollapse] = useState<CollapseState>({ cursor: 0, expanded: new Set() })
  const [showCitations] = useState(true)
  // History carried across turns; a ref avoids stale-closure issues in the async run.
  const historyRef = useRef<LlmMessage[]>([])

  const lastTurn = turns[turns.length - 1]
  const activeSteps = running ? liveSteps : lastTurn?.result.steps ?? []

  useInput((char, key) => {
    if (running) {
      if (char === 'c' && key.ctrl) exit()
      return
    }
    if (key.ctrl && char === 'c') {
      exit()
      return
    }
    // Some terminals deliver a whole pasted line as one chunk (`char` may end
    // with `\r`/`\n`), so treat an embedded newline as Enter too.
    const enter = key.return || char.includes('\r') || char.includes('\n')
    if (enter) {
      if (key.return === false && char.length > 0) {
        // Append the text portion before the newline, then submit.
        const text = char.replace(/[\r\n]+$/, '')
        if (text) setInput((v) => v + text)
      }
      void submit(char.replace(/[\r\n]+$/, ''))
      return
    }
    if (key.upArrow) {
      setCollapse((s) => reduceCollapse(s, { type: 'move-up' }))
      return
    }
    if (key.downArrow) {
      setCollapse((s) => reduceCollapse(s, { type: 'move-down', count: activeSteps.length }))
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
    const q = (override !== undefined ? override : input).trim()
    if (q === '') {
      return
    }
    if (q === '/quit') {
      exit()
      return
    }
    if (q === '/clear') {
      setTurns([])
      setLiveSteps([])
      setCollapse({ cursor: 0, expanded: new Set() })
      historyRef.current = []
      setInput('')
      return
    }
    if (q === '/all') {
      setCollapse((s) => reduceCollapse(s, { type: 'expand-all', count: activeSteps.length }))
      setInput('')
      return
    }

    setInput('')
    setRunning(true)
    setLiveSteps([])
    setCollapse({ cursor: 0, expanded: new Set() })
    try {
      const result = await runner.run(q, {
        system,
        history: historyRef.current,
        onStep: (step) => setLiveSteps((prev) => [...prev, step]),
      })
      historyRef.current = [...result.messages]
      setTurns((prev) => [...prev, { question: q, result }])
    } catch (error) {
      setTurns((prev) => [
        ...prev,
        {
          question: q,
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
      {turns.map((turn, i) => (
        <Box key={i} flexDirection="column" marginBottom={1}>
          <Text color="cyan">❯ {turn.question}</Text>
          <Text dimColor>  [{formatStopReason(turn.result.stopReason)}]</Text>
          {formatViolations(getViolations(turn.result)).map((line, j) => (
            <Text key={j} color="yellow">
              {line}
            </Text>
          ))}
          <Text>{turn.result.answer}</Text>
          {turn.result.citations.length > 0 && showCitations && (
            <Box flexDirection="column">
              <Text color="blue">  引用：</Text>
              {turn.result.citations.map((c, j) => (
                <Text key={j} dimColor>
                  {'  '}
                  {j + 1}. {c.title ? `${c.title} — ` : ''}
                  {c.url}
                </Text>
              ))}
            </Box>
          )}
        </Box>
      ))}

      {activeSteps.length > 0 && (
        <Box flexDirection="column" marginBottom={1}>
          <Text color="blue">检索过程（↑↓ 选择，Enter/→ 展开，← 收起，/all 全部展开）：</Text>
          <StepList steps={activeSteps} state={collapse} running={running} />
        </Box>
      )}

      {!running && (
        <Box>
          <Text color="cyan">❯ </Text>
          <Text>{input}</Text>
          <Text color="cyan">▌</Text>
        </Box>
      )}
    </Box>
  )
}

function getViolations(result: AgentRunResult): string[] {
  const raw = result.diagnostics?.['groundingViolations']
  return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string') : []
}

export default App
