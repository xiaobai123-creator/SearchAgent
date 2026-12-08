/**
 * Banner rendering. `printBanner()` writes the static banner to stdout before
 * ink starts, so ink's re-render never clears it (chosen approach: console
 * output before render, not `<Static>`).
 *
 * @module @search-agent/tui/ui/banner-view
 */

import { BANNER_ART, BANNER_SUBTITLE, BANNER_TIP, readPackageVersion } from '../banner.ts'

const BLUE = '\u001b[34m'
const WHITE = '\u001b[37m'
const GRAY = '\u001b[90m'
const RESET = '\u001b[0m'

/** Print the static banner (art blue, version badge right-aligned, subtitle/tip dim). */
export function printBanner(): void {
  const version = readPackageVersion()
  for (const line of BANNER_ART) process.stdout.write(`${BLUE}${line}${RESET}\n`)
  // Version badge right-aligned under the art.
  const width = Math.max(...BANNER_ART.map((l) => l.length))
  const badge = `v${version}`
  const pad = Math.max(0, width - badge.length)
  process.stdout.write(`${' '.repeat(pad)}${WHITE}${badge}${RESET}\n`)
  process.stdout.write(`${GRAY}${BANNER_SUBTITLE}${RESET}\n`)
  process.stdout.write(`${BLUE}Tip${RESET} ${GRAY}${BANNER_TIP}${RESET}\n\n`)
}
