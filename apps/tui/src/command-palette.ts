/**
 * Slash-command palette: pure list/filter/selection logic. UI rendering lives
 * in ui/CommandPalette.tsx.
 *
 * @module @search-agent/tui/command-palette
 */

export interface PaletteCommand {
  /** Command including the leading slash, e.g. `/help`. */
  readonly name: string
  /** One-line Chinese description. */
  readonly description: string
}

/** All commands, sorted by name (alphabetical) as required. */
export const PALETTE_COMMANDS: readonly PaletteCommand[] = [
  { name: '/all', description: '展开/收起全部检索过程' },
  { name: '/clear', description: '清空会话' },
  { name: '/help', description: '查看命令' },
  { name: '/model', description: '显示当前模型' },
  { name: '/quit', description: '退出' },
  { name: '/status', description: '当前模型 / API base / 源可用性 / env 状态' },
]

/** The palette opens whenever the buffer starts with `/`. */
export function isPaletteOpen(input: string): boolean {
  return input.startsWith('/')
}

/** Case-insensitive prefix filter over command names. */
export function filterCommands(query: string): PaletteCommand[] {
  const q = query.trim().toLowerCase()
  if (q === '' || q === '/') return [...PALETTE_COMMANDS]
  return PALETTE_COMMANDS.filter((command) => command.name.toLowerCase().startsWith(q))
}

/** Move selection with wraparound; returns 0 for an empty list. */
export function movePaletteSelection(index: number, delta: number, count: number): number {
  if (count <= 0) return 0
  return (((index + delta) % count) + count) % count
}

/** Tab-completion text: the command name with no trailing space. */
export function completeFromPalette(command: PaletteCommand): string {
  return command.name
}
