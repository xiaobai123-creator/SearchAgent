/**
 * Pure helpers for terminal mouse clicks: SGR mouse-report parsing, cursor
 * position reports, keyboard input filtering, and mapping a click row to a
 * collapsible process header. No terminal side effects here;
 * {@link ui/use-mouse-click} wires them up.
 *
 * @module @search-agent/tui/mouse
 */

/** A left-button press at 1-based terminal coordinates. */
export interface MouseClick {
  readonly x: number
  readonly y: number
}

/** A clickable header row in 0-based live-frame coordinates. */
export interface ToggleRow {
  readonly turnIndex: number
  /** 0-based row within the live rendered frame. */
  readonly y: number
  readonly height: number
}

/** A mouse-wheel event at 1-based terminal coordinates. */
export interface MouseWheel {
  readonly direction: 'up' | 'down'
  readonly x: number
  readonly y: number
}

/** Terminal cursor position from a DSR reply (1-based row/column). */
export interface CursorReport {
  readonly row: number
  readonly col: number
}

/** Enable SGR mouse reporting (press/release + coordinates) for the session. */
export const MOUSE_ENABLE = '\x1b[?1000h\x1b[?1006h'

/** Disable SGR mouse reporting and restore the terminal. */
export const MOUSE_DISABLE = '\x1b[?1006l\x1b[?1000l'

/** Ask the terminal for the current cursor position (DSR 6n). */
export const CURSOR_POSITION_QUERY = '\x1b[6n'

const SGR_MOUSE_RE = /\x1b\[<(\d+);(\d+);(\d+)([Mm])/g
const CURSOR_REPORT_RE = /\x1b\[(\d+);(\d+)R/g

/**
 * Parse SGR mouse reports (e.g. `ESC[<0;12;5M`) into left-button presses.
 * Releases, wheel events, drags and other buttons are ignored.
 */
export function parseSgrMouse(chunk: string): MouseClick[] {
  const clicks: MouseClick[] = []
  for (const match of chunk.matchAll(SGR_MOUSE_RE)) {
    const code = Number(match[1])
    const x = Number(match[2])
    const y = Number(match[3])
    const final = match[4]
    if (final !== 'M') continue
    if ((code & 3) !== 0) continue // only left button
    if ((code & 32) !== 0) continue // motion/drag
    if ((code & 64) !== 0) continue // wheel
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue
    clicks.push({ x, y })
  }
  return clicks
}

/**
 * Parse SGR wheel reports (code 64 = up, 65 = down, final `M`) into scroll
 * events. Releases, clicks and drags are ignored.
 */
export function parseSgrWheel(chunk: string): MouseWheel[] {
  const wheels: MouseWheel[] = []
  for (const match of chunk.matchAll(SGR_MOUSE_RE)) {
    const code = Number(match[1])
    const x = Number(match[2])
    const y = Number(match[3])
    const final = match[4]
    if (final !== 'M') continue
    if ((code & 64) === 0) continue // not a wheel event
    if ((code & 32) !== 0) continue // motion/drag
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue
    wheels.push({ direction: (code & 1) === 0 ? 'up' : 'down', x, y })
  }
  return wheels
}

/** Parse the last cursor-position reply (e.g. `ESC[24;1R`) in a chunk. */
export function parseCursorReport(chunk: string): CursorReport | undefined {
  let report: CursorReport | undefined
  for (const match of chunk.matchAll(CURSOR_REPORT_RE)) {
    const row = Number(match[1])
    const col = Number(match[2])
    if (Number.isFinite(row) && Number.isFinite(col)) report = { row, col }
  }
  return report
}

/**
 * Split a stdin chunk into the complete part and a trailing incomplete escape
 * prefix that should be prepended to the next chunk.
 */
export function splitMouseChunk(chunk: string): { readonly complete: string; readonly pending: string } {
  const start = chunk.lastIndexOf('\x1b')
  if (start === -1) return { complete: chunk, pending: '' }
  const tail = chunk.slice(start)
  if (/^\x1b\[[0-9;<]*[A-Za-z~]$/.test(tail)) return { complete: chunk, pending: '' }
  return { complete: chunk.slice(0, start), pending: tail }
}

/** Remove SGR mouse sequences and cursor replies from keyboard input chunks. */
export function stripMouseSequences(chunk: string): string {
  return chunk.replace(SGR_MOUSE_RE, '').replace(CURSOR_REPORT_RE, '')
}

/**
 * 0-based screen row of the live frame's first line. Ink leaves the cursor on
 * the line below a non-fullscreen frame (its output ends with a newline), and
 * on the frame's last line when the frame fills the viewport (no trailing
 * newline).
 */
export function frameTopRow(cursorRow: number, frameHeight: number, viewportRows: number): number {
  return cursorRow - frameHeight + (frameHeight >= viewportRows ? 1 : 0)
}

/** Map a 0-based frame line to the turn index of the header it hits, if any. */
export function hitTestToggleLine(line: number, rows: readonly ToggleRow[]): number | undefined {
  const row = rows.find((candidate) => line >= candidate.y && line < candidate.y + candidate.height)
  return row?.turnIndex
}
