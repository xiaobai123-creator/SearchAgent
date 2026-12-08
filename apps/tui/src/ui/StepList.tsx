/**
 * Renders the retrieval step list with a cursor and per-step expand/collapse.
 * Colors come from the role→ink-color map (no hard-coded color literals here).
 *
 * @module @search-agent/tui/ui/StepList
 */

import React from 'react'
import { Box, Text } from 'ink'
import type { AgentStep } from '@search-agent/core-agent-loop'
import type { CollapseState, Segment } from '../view-model.ts'
import { ROLE_TO_INK_COLOR, segmentsToText, stepDetailSegments, stepSummarySegments } from '../view-model.ts'

type InkColor = NonNullable<React.ComponentProps<typeof Text>['color']>

/** Render one role-tagged segment as an ink Text span. */
function Span({ seg, dim }: { seg: Segment; dim?: boolean }): React.ReactElement {
  const color = ROLE_TO_INK_COLOR[seg.role]
  return (
    <Text {...(color ? { color: color as InkColor } : {})} {...(dim ? { dimColor: true } : {})}>
      {seg.text}
    </Text>
  )
}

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
            <Box>
              <Text color={ROLE_TO_INK_COLOR.accent as InkColor} bold={selected}>
                {selected ? '▶ ' : '  '}
              </Text>
              {stepSummarySegments(step).map((seg, j) => (
                <Text
                  key={j}
                  {...(ROLE_TO_INK_COLOR[seg.role] ? { color: ROLE_TO_INK_COLOR[seg.role] as InkColor } : {})}
                  bold={selected}
                >
                  {seg.text}
                </Text>
              ))}
            </Box>
            {expanded &&
              stepDetailSegments(step).map((segs, j) => (
                <Box key={j}>
                  <Text>{'      '}</Text>
                  {segs.map((seg, k) => (
                    <Span key={k} seg={seg} dim={seg.role === 'dim'} />
                  ))}
                </Box>
              ))}
          </Box>
        )
      })}
      {running && <Text color={ROLE_TO_INK_COLOR.dim as InkColor}>  ⠋ 检索中…</Text>}
    </Box>
  )
}

/** Exposed for tests to assert plain rendering. */
export const __plainStepSummary = (step: AgentStep): string => segmentsToText(stepSummarySegments(step))

export default StepList
