/**
 * Static startup banner for the interactive TUI. ASCII art is inlined (no
 * runtime dependency), generated from a 5-row glyph table so line count and
 * width are deterministic. Version is read from the package root's
 * package.json via a module-relative path (never CWD), so the global command
 * works from any directory.
 *
 * @module @search-agent/tui/banner
 */

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

/** 5-row compact block glyphs for "SearchAgent" (6 cols each, space-separated). */
const GLYPHS: Record<string, readonly [string, string, string, string, string]> = {
  S: ['██████', '██    ', '█████ ', '    ██', '██████'],
  e: ['█████ ', '██    ', '█████ ', '██    ', '██████'],
  a: [' ████ ', '██  ██', '██████', '██  ██', '██  ██'],
  r: ['████  ', '██ ██ ', '████  ', '██ ██ ', '██  ██'],
  c: [' █████', '██    ', '██    ', '██    ', ' █████'],
  h: ['██  ██', '██  ██', '██████', '██  ██', '██  ██'],
  A: [' ███  ', '██ ██ ', '██████', '██  ██', '██  ██'],
  g: [' █████', '██    ', '██ ███', '██  ██', ' █████'],
  n: ['███ ██', '██████', '██ ███', '██  ██', '██  ██'],
  t: ['██████', '  ██  ', '  ██  ', '  ██  ', '  █████'],
}

const WORD = 'SearchAgent'

/** Build the 5-row ASCII art for {@link WORD}. */
function buildArt(): string[] {
  const rows: string[] = []
  for (let r = 0; r < 5; r += 1) {
    const row = [...WORD].map((ch) => GLYPHS[ch]?.[r] ?? '     ').join(' ')
    rows.push(row.replace(/\s+$/, ''))
  }
  return rows
}

/** ASCII art for "SearchAgent" — exactly 5 rows. */
export const BANNER_ART: readonly string[] = buildArt()

/** Subtitle line under the art. */
export const BANNER_SUBTITLE = '检索代理 · web search/fetch/media'

/** Tip line. */
export const BANNER_TIP = '输入问题开始检索 · /help 查看命令'

/** Widest art line width (columns). */
export function bannerWidth(): number {
  return Math.max(...BANNER_ART.map((line) => line.length))
}

/**
 * Read the package version from the repo-root package.json, resolved relative
 * to this module (not CWD). Cached after first successful parse.
 */
let cachedVersion: string | undefined
export function readPackageVersion(): string {
  if (cachedVersion !== undefined) return cachedVersion
  const here = dirname(fileURLToPath(import.meta.url))
  // apps/tui/src/banner.ts → repo root is ../../.. .
  const rootPkg = resolve(here, '..', '..', '..', 'package.json')
  const pkg = JSON.parse(readFileSync(rootPkg, 'utf8')) as { version?: string }
  cachedVersion = pkg.version ?? '0.0.0'
  return cachedVersion
}

/** The full banner text lines (art + subtitle + tip). */
export function bannerLines(): string[] {
  return [...BANNER_ART, BANNER_SUBTITLE, `Tip ${BANNER_TIP}`]
}
