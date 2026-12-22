/**
 * Renders the process trace: `● web-search {"query":"..."}` call lines,
 * indented `  ● web-search · 820 ms` result lines, and interleaved assistant
 * notes. Colors come from the role→ink-color map (no hard-coded color literals
 * here).
 *
 * @module @search-agent/tui/ui/StepList
 */

import React from 'react'
import { Box, Text } from 'ink'
import type { AgentStep } from '@search-agent/core-agent-loop'
import type { CollapseState, ProcessItem, Segment } from '../view-model.ts'
import {
  ROLE_TO_INK_COLOR,
  buildProcessTrace,
  processTextLines,
  segmentsToText,
  stepDetailSegments,
  stepResultSegments,
  stepSummarySegments,
} from '../view-model.ts'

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

/** One step: call line, indented result line, and optional expanded detail. */
function StepBlock({
  step,
  selected,
  expanded,
}: {
  step: AgentStep
  selected: boolean
  expanded: boolean
}): React.ReactElement {
  return (
    <Box flexDirection="column">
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
      <Box>
        {stepResultSegments(step).map((seg, j) => (
          <Span key={j} seg={seg} dim={seg.role === 'dim'} />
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
}

export interface StepListProps {
  steps: readonly AgentStep[]
  state: CollapseState
  running: boolean
  /** Chronological trace (assistant notes + steps); defaults to the steps alone. */
  items?: readonly ProcessItem[]
}

/** Process trace component. */
export function StepList({ steps, state, running, items }: StepListProps): React.ReactElement {
  const trace = items ?? buildProcessTrace(undefined, steps)
  let stepCursor = 0
  return (
    <Box flexDirection="column">
      {trace.map((item, i) => {
        if (item.kind === 'text') {
          return (
            <Box key={`text-${i}`} flexDirection="column">
              {processTextLines(item.text).map((segs, j) => (
                <Box key={j}>
                  {segs.map((seg, k) => (
                    <Span key={k} seg={seg} dim={seg.role === 'dim'} />
                  ))}
                </Box>
              ))}
            </Box>
          )
        }
        const index = stepCursor
        stepCursor += 1
        return (
          <StepBlock
            key={`step-${item.step.index}-${index}`}
            step={item.step}
            selected={index === state.cursor}
            expanded={state.expanded.has(index)}
          />
        )
      })}
      {running && <Text color={ROLE_TO_INK_COLOR.dim as InkColor}>  ⠋ 检索中…</Text>}
    </Box>
  )
}

/** Exposed for tests to assert plain rendering. */
export const __plainStepSummary = (step: AgentStep): string => segmentsToText(stepSummarySegments(step))

export default StepList
