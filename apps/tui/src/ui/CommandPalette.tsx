/**
 * Slash-command palette rendered just above the input box.
 *
 * @module @search-agent/tui/ui/CommandPalette
 */

import React from 'react'
import { Box, Text } from 'ink'
import type { PaletteCommand } from '../command-palette.ts'
import { THEME } from '../view-model.ts'

export interface CommandPaletteProps {
  readonly commands: readonly PaletteCommand[]
  readonly selected: number
}

/** List of commands with the selected row highlighted; a muted line when empty. */
export function CommandPalette({ commands, selected }: CommandPaletteProps): React.ReactElement {
  if (commands.length === 0) {
    return (
      <Box paddingLeft={1}>
        <Text color={THEME.muted}>无匹配命令</Text>
      </Box>
    )
  }
  return (
    <Box flexDirection="column" paddingLeft={1}>
      {commands.map((command, i) => {
        const active = i === selected
        return (
          <Box key={command.name}>
            <Box width={10}>
              <Text color={active ? THEME.brandStrong : THEME.brand} bold={active}>
                {active ? '▶ ' : '  '}
                {command.name}
              </Text>
            </Box>
            <Text color={THEME.muted} bold={false} dimColor={!active}>
              {command.description}
            </Text>
          </Box>
        )
      })}
    </Box>
  )
}

export default CommandPalette
