/**
 * SSRF guard for the static fetch provider.
 *
 * Validates a URL before every request and every redirect hop: scheme whitelist,
 * no embedded userinfo, no localhost names, legal port, and — after DNS
 * resolution — every resolved address must be a public (global unicast) address.
 * Private, loopback, link-local, multicast, reserved, unspecified, and CGNAT
 * (100.64.0.0/10) ranges are rejected.
 *
 * The resolver is injectable so tests run fully offline.
 *
 * @module @search-agent/web-fetch/ssrf
 */

import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'

/** Resolves a hostname to its addresses (injectable for tests). */
export interface Resolver {
  (hostname: string): Promise<Array<{ address: string; family: number }>>
}

/** Default resolver: `dns.promises.lookup` with `all: true`. */
export const defaultResolver: Resolver = (hostname) => lookup(hostname, { all: true, verbatim: true })

/** A rejected-URL reason (routed to a WebError code by the caller). */
export class SsrfError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'SsrfError'
  }
}

/** IPv4 CIDR blocks that are not public (private/loopback/etc.). */
const V4_BLOCKED: ReadonlyArray<readonly [string, number]> = [
  ['0.0.0.0', 8], // "this network" / unspecified
  ['10.0.0.0', 8], // private
  ['100.64.0.0', 10], // CGNAT
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local
  ['172.16.0.0', 12], // private
  ['192.0.0.0', 24], // IETF protocol assignments
  ['192.0.2.0', 24], // TEST-NET-1
  ['192.168.0.0', 16], // private
  ['198.18.0.0', 15], // benchmarking
  ['198.51.100.0', 24], // TEST-NET-2
  ['203.0.113.0', 24], // TEST-NET-3
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved
  ['255.255.255.255', 32], // broadcast
]

function ipv4ToInt(ip: string): number {
  const parts = ip.split('.').map((p) => Number(p))
  return ((parts[0]! << 24) >>> 0) + (parts[1]! << 16) + (parts[2]! << 8) + parts[3]!
}

function inV4Block(ip: string, cidr: string, bits: number): boolean {
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0
  return (ipv4ToInt(ip) & mask) === (ipv4ToInt(cidr) & mask)
}

/** True when an IPv4 address is globally routable (not in any blocked block). */
export function isPublicIpv4(ip: string): boolean {
  for (const [cidr, bits] of V4_BLOCKED) {
    if (inV4Block(ip, cidr, bits)) return false
  }
  return true
}

/** True when an IPv6 address is globally routable. */
export function isPublicIpv6(ip: string): boolean {
  const lower = ip.toLowerCase()
  // Loopback ::1, unspecified ::, IPv4-mapped handled below.
  if (lower === '::1' || lower === '::') return false
  // Unique local fc00::/7
  if (/^f[cd][0-9a-f]{2}:/.test(lower)) return false
  // Link-local fe80::/10
  if (/^fe[89ab][0-9a-f]:/.test(lower)) return false
  // Multicast ff00::/8
  if (/^ff[0-9a-f]{2}:/.test(lower)) return false
  // IPv4-mapped ::ffff:a.b.c.d — validate the embedded IPv4.
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower)
  if (mapped) return isPublicIpv4(mapped[1]!)
  return true
}

/** True when an address is a public (global) address. */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address)
  if (family === 4) return isPublicIpv4(address)
  if (family === 6) return isPublicIpv6(address)
  return false
}

/** Check the URL's own structure (no DNS). Throws {@link SsrfError}. */
export function assertUrlStructure(raw: string): URL {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new SsrfError('INVALID_URL', `无效的 URL：${raw}`)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new SsrfError('UNSUPPORTED_PROTOCOL', `仅支持 http/https，收到 ${url.protocol}`)
  }
  if (url.username !== '' || url.password !== '') {
    throw new SsrfError('URL_CREDENTIALS', 'URL 中不允许内嵌用户名/密码。')
  }
  const host = url.hostname.replace(/\.+$/, '').toLowerCase()
  if (host === 'localhost' || host === 'localhost.localdomain' || host.endsWith('.localhost')) {
    throw new SsrfError('BLOCKED_HOST', `拒绝访问本机主机名：${host}`)
  }
  // Ports: an empty port is default; a present port must be a valid 1-65535.
  if (url.port !== '') {
    const port = Number(url.port)
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new SsrfError('INVALID_PORT', `非法端口：${url.port}`)
    }
  }
  return url
}

/**
 * Fully validate a URL: structure + DNS resolution (every address must be public).
 *
 * @param raw - The URL to validate.
 * @param resolver - Injectable resolver (defaults to dns.lookup).
 * @returns The parsed URL when safe.
 * @throws {@link SsrfError} when the URL is unsafe.
 */
export async function assertSafeUrl(raw: string, resolver: Resolver = defaultResolver): Promise<URL> {
  const url = assertUrlStructure(raw)
  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.+$/, '')
  // An IP-literal host resolves to itself; validate directly.
  if (isIP(host) !== 0) {
    if (!isPublicAddress(host)) throw new SsrfError('BLOCKED_ADDRESS', `拒绝访问非公网地址：${host}`)
    return url
  }
  let resolved: Array<{ address: string; family: number }>
  try {
    resolved = await resolver(host)
  } catch (error) {
    throw new SsrfError('DNS_FAILED', `DNS 解析失败：${host}（${error instanceof Error ? error.message : String(error)}）`)
  }
  if (resolved.length === 0) throw new SsrfError('DNS_EMPTY', `DNS 未解析出地址：${host}`)
  for (const entry of resolved) {
    if (!isPublicAddress(entry.address)) {
      throw new SsrfError('BLOCKED_ADDRESS', `拒绝访问非公网地址：${entry.address}（${host}）`)
    }
  }
  return url
}
