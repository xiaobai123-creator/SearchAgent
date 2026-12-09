/**
 * Ink-rendered startup banner (mounted inside `<Static>` so it is painted once
 * and never cleared or repainted by later re-renders).
 *
 * @module @search-agent/tui/ui/banner-view
 */

import React from 'react'
import { Box, Text } from 'ink'
import { BANNER_ART, BANNER_SUBTITLE, BANNER_TIP, readPackageVersion } from '../banner.ts'
import { THEME } from '../view-model.ts'

/** Centered brand wordmark, subtitle, and version badge. */
export function Banner(): React.ReactElement {
  const version = readPackageVersion()
  return (
    <Box flexDirection="column" alignItems="center" marginBottom={1}>
      {BANNER_ART.map((line, i) => (
        <Text key={i} color={THEME.brand} bold>
          {line}
        </Text>
      ))}
      <Text color={THEME.muted}>
        v{version} · {BANNER_SUBTITLE}
      </Text>
      <Text color={THEME.muted}>{BANNER_TIP}</Text>
    </Box>
  )
}

export default Banner
