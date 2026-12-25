// Which hosts are the user's own machine or network. Works on the host as `new URL` normalised it, which already
// folds spellings such as `0x7f.1` and `2130706433`.

/** [network, prefix length] */
const NON_PUBLIC_V4: ReadonlyArray<readonly [number, number, number, number, number]> = [
  [0, 0, 0, 0, 8], // "this network"
  [10, 0, 0, 0, 8], // private
  [100, 64, 0, 0, 10], // carrier-grade NAT
  [127, 0, 0, 0, 8], // loopback
  [169, 254, 0, 0, 16], // link-local, cloud metadata
  [172, 16, 0, 0, 12], // private
  [192, 168, 0, 0, 16], // private
  [224, 0, 0, 0, 3] // multicast, reserved, broadcast
]

function v4ToNumber(a: number, b: number, c: number, d: number): number {
  return ((a << 24) | (b << 16) | (c << 8) | d) >>> 0
}

/** Prefixes from 1 to 32: JavaScript shifts by 32 as by 0. */
function inRanges(address: number, ranges: ReadonlyArray<readonly [number, number, number, number, number]>): boolean {
  return ranges.some(([a, b, c, d, prefix]) => {
    const mask = (0xffffffff << (32 - prefix)) >>> 0
    return (address & mask) >>> 0 === (v4ToNumber(a, b, c, d) & mask) >>> 0
  })
}

function isNonPublicV4(address: number): boolean {
  return inRanges(address, NON_PUBLIC_V4)
}

function parseV4(host: string): number | null {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)
  if (!match) return null
  const parts = [match[1], match[2], match[3], match[4]].map(Number)
  if (parts.some((part) => part > 255)) return null
  return v4ToNumber(parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0, parts[3] ?? 0)
}

/** The eight 16-bit groups of an IPv6 literal without brackets. */
function parseV6(host: string): number[] | null {
  let text = host
  const dotted = /^(.*:)(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(text)
  if (dotted) {
    const v4 = parseV4(dotted[2] ?? '')
    if (v4 === null) return null
    text = `${dotted[1] ?? ''}${(v4 >>> 16).toString(16)}:${(v4 & 0xffff).toString(16)}`
  }
  const halves = text.split('::')
  if (halves.length > 2) return null
  const groupsOf = (part: string): number[] | null => {
    if (part === '') return []
    const groups = part.split(':').map((group) => (/^[0-9a-f]{1,4}$/i.test(group) ? parseInt(group, 16) : -1))
    return groups.includes(-1) ? null : groups
  }
  const head = groupsOf(halves[0] ?? '')
  const tail = halves.length === 2 ? groupsOf(halves[1] ?? '') : []
  if (head === null || tail === null) return null
  if (halves.length === 1) return head.length === 8 ? head : null
  const gap = 8 - head.length - tail.length
  return gap < 1 ? null : [...head, ...new Array<number>(gap).fill(0), ...tail]
}

function isNonPublicV6(groups: readonly number[]): boolean {
  const g = (index: number): number => groups[index] ?? 0
  const embedded = v4ToNumber(g(6) >>> 8, g(6) & 0xff, g(7) >>> 8, g(7) & 0xff)
  const leadingZero = (count: number): boolean => groups.slice(0, count).every((group) => group === 0)
  // `::`, `::1` and the deprecated IPv4-compatible `::a.b.c.d`
  if (leadingZero(6)) return g(6) === 0 && g(7) <= 1 ? true : isNonPublicV4(embedded)
  // IPv4-mapped `::ffff:a.b.c.d`
  if (leadingZero(5) && g(5) === 0xffff) return isNonPublicV4(embedded)
  // NAT64 `64:ff9b::a.b.c.d`
  if (g(0) === 0x64 && g(1) === 0xff9b && groups.slice(2, 6).every((group) => group === 0)) return isNonPublicV4(embedded)
  if ((g(0) & 0xfe00) === 0xfc00) return true // fc00::/7 unique local
  if ((g(0) & 0xffc0) === 0xfe80) return true // fe80::/10 link-local
  if ((g(0) & 0xffc0) === 0xfec0) return true // fec0::/10 site-local (deprecated)
  return (g(0) & 0xff00) === 0xff00 // ff00::/8 multicast
}

const PRIVATE_SUFFIXES = ['.localhost', '.local', '.internal', '.lan', '.home.arpa']

export type HostKind =
  | 'loopback'
  /** Private ranges, 100.64/10, fc00::/7, names without a dot, `.lan`, `.local`, `.internal`, `.home.arpa`. */
  | 'lan'
  /** Unspecified, link-local, multicast, reserved, or IPv4 written as IPv6. */
  | 'special'
  | 'public'

const LAN_V4: ReadonlyArray<readonly [number, number, number, number, number]> = [
  [10, 0, 0, 0, 8],
  [100, 64, 0, 0, 10],
  [172, 16, 0, 0, 12],
  [192, 168, 0, 0, 16]
]

/** "localhost." is localhost. */
export function hostKey(hostname: string): string {
  return hostname.toLowerCase().replace(/\.+$/, '')
}

export function hostKind(hostname: string): HostKind {
  const host = hostKey(hostname)
  if (host.startsWith('[')) {
    const groups = parseV6(host.replace(/^\[|\]$/g, ''))
    if (groups === null) return 'special'
    if (groups.slice(0, 7).every((group) => group === 0) && groups[7] === 1) return 'loopback'
    if (!isNonPublicV6(groups)) return 'public'
    return ((groups[0] ?? 0) & 0xfe00) === 0xfc00 ? 'lan' : 'special'
  }
  const v4 = parseV4(host)
  if (v4 !== null) {
    if (inRanges(v4, [[127, 0, 0, 0, 8]])) return 'loopback'
    if (inRanges(v4, LAN_V4)) return 'lan'
    return isNonPublicV4(v4) ? 'special' : 'public'
  }
  if (host === 'localhost' || host.endsWith('.localhost')) return 'loopback'
  if (host === '') return 'special'
  // a bare label ("nas", "router") is an intranet name
  if (PRIVATE_SUFFIXES.some((suffix) => host.endsWith(suffix)) || !host.includes('.')) return 'lan'
  return 'public'
}

export const isPrivateHost = (hostname: string): boolean => hostKind(hostname) !== 'public'

export function isLoopbackHost(hostname: string): boolean {
  const host = hostKey(hostname)
  return hostKind(host.includes(':') && !host.startsWith('[') ? `[${host}]` : host) === 'loopback'
}
