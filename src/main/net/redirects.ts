// Redirect rule, checked hop by hop through `webRequest`. Chromium itself follows up to twenty hops, also from https
// to http or to a private address. `redirect: 'manual'` on `session.fetch` crashes the process in Electron 44.

import { hostOf } from './errors'
import { isLoopbackHost, isPrivateHost } from '@shared/hosts'

/** Why a redirect is not followed, null = fine. Between private addresses the origin has to stay the same. */
export function redirectProblem(from: string, to: string): string | null {
  let previous: URL
  let next: URL
  try {
    previous = new URL(from)
    next = new URL(to)
  } catch {
    return 'it is not an address'
  }
  if (next.protocol !== 'https:' && next.protocol !== 'http:') return `the scheme ${next.protocol} is not requested`
  if (next.username !== '' || next.password !== '') return 'it carries a user name or password'
  const previousInside = isPrivateHost(previous.hostname)
  if (!previousInside && isPrivateHost(next.hostname)) return 'it leads from a public address to this machine or a private network'
  if (next.protocol === 'http:' && previous.protocol === 'https:') return 'it leads from https back to plain http'
  const portOf = (url: URL): string => (url.port !== '' ? url.port : url.protocol === 'https:' ? '443' : '80')
  const sameOrigin = previous.protocol === next.protocol && previous.hostname.toLowerCase() === next.hostname.toLowerCase() && portOf(previous) === portOf(next)
  const sameMachine = previous.protocol === next.protocol && isLoopbackHost(previous.hostname) && isLoopbackHost(next.hostname) && portOf(previous) === portOf(next)
  if (next.protocol === 'http:' && !sameOrigin && !sameMachine) {
    return previous.hostname.toLowerCase() === next.hostname.toLowerCase() ? 'it hands a plain http request on to another port' : 'it hands a plain http request on to another host'
  }
  if (isPrivateHost(next.hostname) && !sameOrigin && !sameMachine) return 'it leads to another address on this machine or a private network'
  return null
}

export interface WebRequestLike {
  onBeforeRequest(listener: (details: { id: number; url: string }, callback: (response: { cancel?: boolean }) => void) => void): void
  onCompleted(listener: (details: { id: number }) => void): void
  onErrorOccurred(listener: (details: { id: number }) => void): void
}

export interface RedirectRefusal {
  toHost: string
  problem: string
}

export interface RedirectGuard {
  takeRefusal(url: string): RedirectRefusal | null
}

/** Addresses of requests that carry a key and are under way, with how many. */
const keyed = new Map<string, number>()

/**
 * For a request that carries a key: until the returned function is called, a redirect from `url` to another host is
 * not followed. Chromium drops `Authorization` on such a hop, but not headers like `x-api-key`.
 */
export function keepOnHost(url: string): () => void {
  const key = keyOf(url)
  keyed.set(key, (keyed.get(key) ?? 0) + 1)
  let held = true
  return () => {
    if (!held) return
    held = false
    const left = (keyed.get(key) ?? 1) - 1
    if (left > 0) keyed.set(key, left)
    else keyed.delete(key)
  }
}

function sameHost(a: string, b: string): boolean {
  try {
    return new URL(a).hostname.toLowerCase() === new URL(b).hostname.toLowerCase()
  } catch {
    return false
  }
}

const IN_FLIGHT_MAX = 4096
const REFUSALS_MAX = 256

function keyOf(url: string): string {
  try {
    const parsed = new URL(url)
    parsed.hash = ''
    return parsed.href
  } catch {
    return url
  }
}

function dropOldest<K, V>(map: Map<K, V>, max: number): void {
  while (map.size > max) {
    const oldest = map.keys().next()
    if (oldest.done === true) return
    map.delete(oldest.value)
  }
}

/** A session takes one listener per `webRequest` event, so install once. */
export function installRedirectGuard(webRequest: WebRequestLike, onRefused?: (refusal: RedirectRefusal & { fromHost: string }) => void): RedirectGuard {
  /** request id → first address, latest hop, and whether the request carries a key */
  const following = new Map<number, { first: string; previous: string; keyed: boolean }>()
  const refusals = new Map<string, RedirectRefusal>()

  webRequest.onBeforeRequest((details, callback) => {
    const known = following.get(details.id)
    if (known === undefined) {
      following.set(details.id, { first: details.url, previous: details.url, keyed: keyed.has(keyOf(details.url)) })
      dropOldest(following, IN_FLIGHT_MAX)
      callback({})
      return
    }
    // same id again: a redirect led here
    let problem: string | null
    try {
      problem = redirectProblem(known.previous, details.url)
      if (problem === null && known.keyed && !sameHost(known.first, details.url)) problem = 'it hands a request with a key on to another host'
    } catch {
      problem = 'it could not be judged'
    }
    if (problem === null) {
      known.previous = details.url
      callback({})
      return
    }
    following.delete(details.id)
    const refusal: RedirectRefusal = { toHost: hostOf(details.url), problem }
    refusals.set(keyOf(known.first), refusal)
    dropOldest(refusals, REFUSALS_MAX)
    try {
      onRefused?.({ ...refusal, fromHost: hostOf(known.previous) })
    } catch {
      // reporting only
    }
    callback({ cancel: true })
  })
  const forget = (details: { id: number }): void => {
    following.delete(details.id)
  }
  webRequest.onCompleted(forget)
  webRequest.onErrorOccurred(forget)

  return {
    takeRefusal(url: string): RedirectRefusal | null {
      const key = keyOf(url)
      const found = refusals.get(key)
      if (found === undefined) return null
      refusals.delete(key)
      return found
    }
  }
}
