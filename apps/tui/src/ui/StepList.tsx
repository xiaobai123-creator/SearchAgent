/**
 * Renders the retrieval step list with a cursor and per-step expand/collapse.
 *
 * @module @search-agent/tui/ui/StepList
 */

import React from 'react'
import { Box, Text } from 'ink'
import type { AgentStep } from '@search-agent/core-agent-loop'
import type { CollapseState } from '../view-model.ts'
import { toStepSummary, toStepDetail } from '../view-model.ts'

export interface StepListProps {
  steps: readonly AgentStep[]
  state: CollapseState
  running: boolean
}

/** Step list component. */
export function StepList({ steps, state, running }: StepListProps): React.ReactElement {
  return (
    <Box flexDirection="column">
      {steps.map((step, i) => {
        const selected = i === state.cursor
        const expanded = state.expanded.has(i)
        return (
          <Box key={step.index} flexDirection="column">
            <Text {...(selected ? { color: 'cyan' as const } : {})} bold={selected}>
              {selected ? '▶ ' : '  '}
              {toStepSummary(step)}
            </Text>
            {expanded &&
              toStepDetail(step).map((line, j) => (
                <Text key={j} dimColor>
                  {'      ' + line}
                </Text>
              ))}
          </Box>
        )
      })}
      {running && <Text color="cyan">  ⠋ 检索中…</Text>}
    </Box>
  )
}
