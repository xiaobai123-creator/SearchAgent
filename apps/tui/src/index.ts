/**
 * Public surface for the TUI app package.
 *
 * @module @search-agent/tui
 */

export { createApp, DEFAULT_PROFILE } from './app.ts'
export type { AppProfile } from './app.ts'
export {
  toStepSummary,
  toStepResult,
  toStepDetail,
  stepSummarySegments,
  stepCallSegments,
  stepResultSegments,
  stepDetailSegments,
  toolLabel,
  stepArgsJson,
  buildProcessTrace,
  processTextLines,
  segmentsToText,
  colorizeSegments,
  reduceCollapse,
  reduceCitations,
  navigationRowCount,
  citationRowSelected,
  resolveEnterAction,
  enterEffectiveInput,
  resolveNavigationRow,
  resolveRowEnter,
  turnRowCount,
  totalNavigationRows,
  toggleTurnExpanded,
  toggleAllTurns,
  THEME,
  SCROLL_WHEEL_STEP,
  clampScrollTop,
  nextScrollTop,
  parseCommand,
  summaryLine,
  hostnameOf,
  formatStopReason,
  formatViolations,
  formatCount,
  ROLE_TO_INK_COLOR,
} from './view-model.ts'
export type {
  CollapseState,
  CollapseAction,
  Palette,
  Segment,
  ColorRole,
  CitationState,
  ParsedCommand,
  CommandKind,
  NavigationRow,
  NavigationRowKind,
  TurnMeta,
  ProcessItem,
} from './view-model.ts'
export {
  CURSOR_POSITION_QUERY,
  MOUSE_DISABLE,
  MOUSE_ENABLE,
  frameTopRow,
  hitTestToggleLine,
  parseCursorReport,
  parseSgrMouse,
  parseSgrWheel,
  splitMouseChunk,
  stripMouseSequences,
} from './mouse.ts'
export type { CursorReport, MouseClick, MouseWheel, ToggleRow } from './mouse.ts'
export { runCli, runOnce, loadEnvFiles, buildStatus } from './cli.ts'
export type { StatusInfo } from './cli.ts'
export { BANNER_ART, BANNER_SUBTITLE, BANNER_TIP, bannerWidth, readPackageVersion } from './banner.ts'
export { renderMarkdownBlocks, blockPlainText, stringWidth } from './markdown.ts'
export type { MdBlock, MdSpan, MdSpanRole, MdBlockKind } from './markdown.ts'
export {
  PALETTE_COMMANDS,
  isPaletteOpen,
  filterCommands,
  movePaletteSelection,
  completeFromPalette,
} from './command-palette.ts'
export type { PaletteCommand } from './command-palette.ts'
