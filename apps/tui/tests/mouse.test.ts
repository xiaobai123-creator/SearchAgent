import { describe, expect, it } from 'vitest'
import {
  frameTopRow,
  hitTestToggleLine,
  parseCursorReport,
  parseSgrMouse,
  parseSgrWheel,
  splitMouseChunk,
  stripMouseSequences,
} from '@search-agent/tui'

describe('parseSgrMouse', () => {
  it('parses left-button presses with 1-based coordinates', () => {
    expect(parseSgrMouse('\x1b[<0;12;5M')).toEqual([{ x: 12, y: 5 }])
  })

  it('accepts left press with modifiers', () => {
    expect(parseSgrMouse('\x1b[<16;3;4M')).toEqual([{ x: 3, y: 4 }])
  })

  it('ignores releases, other buttons, motion and wheel events', () => {
    const chunk = [
      '\x1b[<0;1;1m', // left release
      '\x1b[<1;1;1M', // middle press
      '\x1b[<2;1;1M', // right press
      '\x1b[<32;1;1M', // drag/motion
      '\x1b[<64;1;1M', // wheel up
      '\x1b[<65;1;1M', // wheel down
    ].join('')
    expect(parseSgrMouse(chunk)).toEqual([])
  })

  it('parses multiple events in one chunk and ignores plain text', () => {
    expect(parseSgrMouse('hello\x1b[<0;2;3M\x1b[<0;7;9Mworld')).toEqual([
      { x: 2, y: 3 },
      { x: 7, y: 9 },
    ])
    expect(parseSgrMouse('plain input')).toEqual([])
  })
})

describe('parseSgrWheel', () => {
  it('parses wheel up and wheel down presses', () => {
    expect(parseSgrWheel('\x1b[<64;10;5M')).toEqual([{ direction: 'up', x: 10, y: 5 }])
    expect(parseSgrWheel('\x1b[<65;10;5M')).toEqual([{ direction: 'down', x: 10, y: 5 }])
  })

  it('ignores clicks, releases and motion', () => {
    const chunk = [
      '\x1b[<0;1;1M', // left click
      '\x1b[<64;1;1m', // wheel release
      '\x1b[<96;1;1M', // wheel + motion
    ].join('')
    expect(parseSgrWheel(chunk)).toEqual([])
  })

  it('extracts wheel events from mixed chunks and leaves clicks to parseSgrMouse', () => {
    const chunk = 'x\x1b[<0;2;3M\x1b[<64;4;5M\x1b[<65;6;7M'
    expect(parseSgrMouse(chunk)).toEqual([{ x: 2, y: 3 }])
    expect(parseSgrWheel(chunk)).toEqual([
      { direction: 'up', x: 4, y: 5 },
      { direction: 'down', x: 6, y: 7 },
    ])
  })
})

describe('parseCursorReport', () => {
  it('parses the last DSR cursor position reply', () => {
    expect(parseCursorReport('\x1b[24;1R')).toEqual({ row: 24, col: 1 })
    expect(parseCursorReport('\x1b[3;4R\x1b[12;7R')).toEqual({ row: 12, col: 7 })
    expect(parseCursorReport('plain')).toBeUndefined()
  })
})

describe('splitMouseChunk', () => {
  it('keeps a trailing incomplete sequence as pending', () => {
    expect(splitMouseChunk('abc\x1b[<0;12;')).toEqual({ complete: 'abc', pending: '\x1b[<0;12;' })
    expect(splitMouseChunk('\x1b[<0;12;5M')).toEqual({ complete: '\x1b[<0;12;5M', pending: '' })
    expect(splitMouseChunk('plain')).toEqual({ complete: 'plain', pending: '' })
    expect(splitMouseChunk('\x1b[6n')).toEqual({ complete: '\x1b[6n', pending: '' })
    expect(splitMouseChunk('\x1b[12;')).toEqual({ complete: '', pending: '\x1b[12;' })
  })

  it('parses a sequence completed in the next chunk', () => {
    const first = splitMouseChunk('\x1b[<0;12;')
    const second = splitMouseChunk(first.pending + '5M')
    expect(second.pending).toBe('')
    expect(parseSgrMouse(second.complete)).toEqual([{ x: 12, y: 5 }])
  })
})

describe('stripMouseSequences', () => {
  it('removes mouse reports and cursor replies but keeps keyboard input', () => {
    expect(stripMouseSequences('ab\x1b[<0;1;2Mcd\x1b[<0;1;2m\x1b[24;1R')).toBe('abcd')
    expect(stripMouseSequences('普通输入')).toBe('普通输入')
  })
})

describe('frameTopRow', () => {
  it('places a short frame above the cursor row (which sits below the frame)', () => {
    // cursor 0-based row 37, frame height 25, viewport 40 -> frame top 12
    expect(frameTopRow(37, 25, 40)).toBe(12)
  })

  it('places a fullscreen frame with the cursor on its last line', () => {
    // cursor 0-based row 23, frame height 30, viewport 24 -> frame top -6
    expect(frameTopRow(23, 30, 24)).toBe(-6)
    expect(frameTopRow(23, 24, 24)).toBe(0)
  })
})

describe('hitTestToggleLine', () => {
  const rows = [
    { turnIndex: 0, y: 2, height: 1 },
    { turnIndex: 1, y: 10, height: 2 },
  ]

  it('returns the turn index for a header row hit', () => {
    expect(hitTestToggleLine(2, rows)).toBe(0)
    expect(hitTestToggleLine(10, rows)).toBe(1)
    expect(hitTestToggleLine(11, rows)).toBe(1)
  })

  it('returns undefined when the line misses every header', () => {
    expect(hitTestToggleLine(1, rows)).toBeUndefined()
    expect(hitTestToggleLine(3, rows)).toBeUndefined()
    expect(hitTestToggleLine(12, rows)).toBeUndefined()
  })
})
