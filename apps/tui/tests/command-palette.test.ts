import { describe, expect, it } from 'vitest'
import {
  PALETTE_COMMANDS,
  completeFromPalette,
  filterCommands,
  isPaletteOpen,
  movePaletteSelection,
} from '@search-agent/tui'

describe('command palette', () => {
  it('opens only for a leading slash', () => {
    expect(isPaletteOpen('/')).toBe(true)
    expect(isPaletteOpen('/he')).toBe(true)
    expect(isPaletteOpen('hello')).toBe(false)
    expect(isPaletteOpen('')).toBe(false)
  })
  it('lists commands in alphabetical order', () => {
    const names = PALETTE_COMMANDS.map((c) => c.name)
    expect(names).toEqual([...names].sort())
  })
  it('filters case-insensitively by prefix', () => {
    expect(filterCommands('/he').map((c) => c.name)).toEqual(['/help'])
    expect(filterCommands('/S').map((c) => c.name)).toEqual(['/status'])
    expect(filterCommands('/')).toHaveLength(PALETTE_COMMANDS.length)
  })
  it('returns empty when nothing matches', () => {
    expect(filterCommands('/zzz')).toEqual([])
  })
  it('cycles selection with wraparound', () => {
    expect(movePaletteSelection(0, -1, 3)).toBe(2)
    expect(movePaletteSelection(2, 1, 3)).toBe(0)
    expect(movePaletteSelection(0, 1, 0)).toBe(0)
  })
  it('completes to the command name without a trailing space', () => {
    expect(completeFromPalette({ name: '/help', description: '' })).toBe('/help')
  })
})
