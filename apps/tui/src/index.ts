/**
 * Public surface for the TUI app package.
 *
 * @module @search-agent/tui
 */

export { createApp, DEFAULT_PROFILE } from './app.ts'
export type { AppProfile } from './app.ts'
export {
  toStepSummary,
  toStepDetail,
  reduceCollapse,
  formatStopReason,
  formatViolations,
  formatCount,
} from './view-model.ts'
export type { CollapseState, CollapseAction, Palette } from './view-model.ts'
