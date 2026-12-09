/**
 * Renders a model answer as a Markdown block card: a brand left border, one
 * column of padding, and width-aware wrapping. Blocks come from the pure
 * renderMarkdownBlocks helper; colours come from THEME / ROLE_TO_INK_COLOR.
 *
 * @module @search-agent/tui/ui/AnswerCard
 */

import React, { useMemo } from 'react'
import { Box, Text } from 'ink'
import type { MdBlock, MdSpanRole } from '../markdown.ts'
import { renderMarkdownBlocks } from '../markdown.ts'
import { THEME } from '../view-model.ts'

const SPAN_COLOR: Record<MdSpanRole, string | undefined> = {
  heading: THEME.brand,
  subheading: THEME.text,
  text: THEME.text,
  code: THEME.muted,
  link: THEME.muted,
  marker: THEME.brand,
}

/** Content width available inside the card: columns clamped to 60–100 minus chrome. */
export function answerContentWidth(): number {
  const columns = process.stdout.columns || 80
  return Math.max(20, Math.min(100, Math.max(60, columns)) - 3)
}

function BlockView({ block }: { block: MdBlock }): React.ReactElement {
  return (
    <Box flexDirection="column" marginBottom={1}>
      {block.lines.map((line, i) => (
        <Text key={i} wrap="wrap">
          {line.map((span, j) => {
            const color = SPAN_COLOR[span.role]
            return (
              <Text
                key={j}
                {...(color ? { color } : {})}
                {...(span.role === 'heading' || span.role === 'subheading' ? { bold: true } : {})}
              >
                {span.text}
              </Text>
            )
          })}
        </Text>
      ))}
    </Box>
  )
}

export interface AnswerCardProps {
  readonly answer: string
}

/** Answer card. Blocks are memoised on the answer string to avoid re-parsing. */
export function AnswerCard({ answer }: AnswerCardProps): React.ReactElement {
  const width = answerContentWidth()
  const blocks = useMemo(() => renderMarkdownBlocks(answer, width), [answer, width])
  return (
    <Box flexDirection="column" borderStyle="bold" borderColor={THEME.brand} borderTop={false} borderRight={false} borderBottom={false} paddingLeft={1} paddingRight={1}>
      {blocks.map((block, i) => (
        <BlockView key={i} block={block} />
      ))}
    </Box>
  )
}

export default AnswerCard
