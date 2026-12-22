/**
 * Thin terminal adapter for mouse input: enables SGR mouse reporting while
 * mounted, taps the stdin stream Ink reads (without switching its mode) to
 * parse left-button presses, wheel events and cursor-position replies, and
 * restores the terminal on unmount/exit.
 *
 * @module @search-agent/tui/ui/use-mouse-click
 */

import { useEffect, useRef } from 'react'
import { useStdin, useStdout } from 'ink'
import type { CursorReport, MouseClick, MouseWheel } from '../mouse.ts'
import {
  CURSOR_POSITION_QUERY,
  MOUSE_DISABLE,
  MOUSE_ENABLE,
  parseCursorReport,
  parseSgrMouse,
  parseSgrWheel,
  splitMouseChunk,
} from '../mouse.ts'

export interface UseMouseClickOptions {
  /** Called for each left-button press; ignored when disabled. */
  readonly onClick: (click: MouseClick) => void
  /** Called for each mouse-wheel notch. */
  readonly onWheel?: (wheel: MouseWheel) => void
  /** Called when the terminal answers a cursor-position query. */
  readonly onCursorReport?: (report: CursorReport) => void
  /** Enable reporting and parsing (only active on a raw-mode TTY). */
  readonly enabled: boolean
}

type ReadableWithRead = {
  read?: (size?: number) => string | Buffer | null
}

export interface MouseClickControls {
  /** Ask the terminal for its cursor position (reply arrives via onCursorReport). */
  readonly queryCursor: () => void
}

/** Enable mouse reporting and forward parsed clicks/wheel events. */
export function useMouseClick({
  onClick,
  onWheel,
  onCursorReport,
  enabled,
}: UseMouseClickOptions): MouseClickControls {
  const { stdin, isRawModeSupported } = useStdin()
  const { stdout } = useStdout()
  const onClickRef = useRef(onClick)
  onClickRef.current = onClick
  const onWheelRef = useRef(onWheel)
  onWheelRef.current = onWheel
  const onCursorReportRef = useRef(onCursorReport)
  onCursorReportRef.current = onCursorReport
  const queryRef = useRef<() => void>(() => {})

  useEffect(() => {
    if (!enabled || !isRawModeSupported) return
    const out = stdout as NodeJS.WritableStream & { isTTY?: boolean }
    if (!out.isTTY) return

    let active = true
    out.write(MOUSE_ENABLE)
    queryRef.current = () => {
      if (active) out.write(CURSOR_POSITION_QUERY)
    }
    const restore = (): void => {
      queryRef.current = () => {}
      try {
        out.write(MOUSE_DISABLE)
      } catch {
        // stream may already be closed during shutdown
      }
    }
    process.on('exit', restore)

    const stream = stdin as unknown as ReadableWithRead
    const originalRead = stream.read
    let pending = ''
    const feed = (chunk: string): void => {
      if (!active) return
      const split = splitMouseChunk(pending + chunk)
      pending = split.pending
      for (const click of parseSgrMouse(split.complete)) onClickRef.current(click)
      for (const wheel of parseSgrWheel(split.complete)) onWheelRef.current?.(wheel)
      const report = parseCursorReport(split.complete)
      if (report) onCursorReportRef.current?.(report)
    }
    if (typeof originalRead === 'function') {
      stream.read = function patchedRead(this: unknown, size?: number): string | Buffer | null {
        const chunk = originalRead.call(stream, size)
        if (typeof chunk === 'string') feed(chunk)
        else if (chunk instanceof Uint8Array) feed(Buffer.from(chunk).toString('utf8'))
        return chunk
      }
    }

    return () => {
      active = false
      queryRef.current = () => {}
      if (typeof originalRead === 'function') stream.read = originalRead
      process.off('exit', restore)
      restore()
    }
  }, [enabled, isRawModeSupported, stdin, stdout])

  return {
    queryCursor: () => queryRef.current(),
  }
}
