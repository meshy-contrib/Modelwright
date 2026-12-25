// Concurrency pools. Cloud pools are `<provider>:<pool id>`, a step holds its slot while the provider counts the task.
// `concurrency_limited` pauses the pool and lowers its limit by one until a task of the pool finishes, `rate_limited`
// pauses the whole provider. Both follow Retry-After when it is given.

import type { Model3dProviderId } from '@shared/domain/provider'

export const LOCAL_POOL = {
  mesh: 'local.mesh',
  io: 'local.io',
  engine: 'local.engine'
} as const

const LOCAL_LIMITS: Record<string, number> = { [LOCAL_POOL.mesh]: 1, [LOCAL_POOL.io]: 4 }
const CONCURRENCY_FALLBACK_MS = 10_000
const RATE_BACKOFF_START_MS = 1_000
const RATE_BACKOFF_MAX_MS = 32_000

export function cloudPool(provider: Model3dProviderId, poolId: string): string {
  return `${provider}:${poolId}`
}

export function enginePool(projectPath: string): string {
  return `${LOCAL_POOL.engine}:${projectPath.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()}`
}

function providerOf(pool: string): string | null {
  if (pool.startsWith('local.')) return null
  const colon = pool.indexOf(':')
  return colon < 0 ? null : pool.slice(0, colon)
}

interface PoolState {
  penalty: number
  pausedUntil: number
}

interface ProviderState {
  pausedUntil: number
  backoffMs: number
}

export interface Pools {
  limit(pool: string): number
  poolOf(key: string): string | null
  canStart(pool: string, now: number): boolean
  /** Idempotent per key. Re-attaching to a running task may over-commit the pool. */
  acquire(key: string, pool: string): void
  /** `finished`: a task of the pool ended, which restores one penalised slot */
  release(key: string, finished: boolean): void
  penalise(pool: string, retryAfterMs: number | undefined, now: number): number
  pauseProvider(provider: string, retryAfterMs: number | undefined, now: number): number
  /** ms until submissions resume, 0 = not paused */
  providerWait(provider: string, now: number): number
  accepted(provider: string): void
  nextWake(now: number): number | null
  /** The later one when both pauses run; null = not paused. */
  pause(pool: string, now: number): { reason: 'rate_limited' | 'concurrency_limited'; until: number } | null
  holders(pool: string): string[]
}

export function createPools(configuredLimit: (provider: Model3dProviderId, poolId: string) => number): Pools {
  const slots = new Map<string, string>()
  const pools = new Map<string, PoolState>()
  const providers = new Map<string, ProviderState>()

  const poolState = (pool: string): PoolState => {
    let state = pools.get(pool)
    if (state === undefined) {
      state = { penalty: 0, pausedUntil: 0 }
      pools.set(pool, state)
    }
    return state
  }

  const providerState = (provider: string): ProviderState => {
    let state = providers.get(provider)
    if (state === undefined) {
      state = { pausedUntil: 0, backoffMs: 0 }
      providers.set(provider, state)
    }
    return state
  }

  const baseLimit = (pool: string): number => {
    if (pool.startsWith(`${LOCAL_POOL.engine}:`)) return 1
    const local = LOCAL_LIMITS[pool]
    if (local !== undefined) return local
    const colon = pool.indexOf(':')
    return configuredLimit(pool.slice(0, colon) as Model3dProviderId, pool.slice(colon + 1))
  }

  const active = (pool: string): number => {
    let count = 0
    for (const held of slots.values()) if (held === pool) count++
    return count
  }

  const limit = (pool: string): number => Math.max(1, baseLimit(pool) - (pools.get(pool)?.penalty ?? 0))

  return {
    limit,
    poolOf: (key) => slots.get(key) ?? null,

    canStart(pool, now) {
      if ((pools.get(pool)?.pausedUntil ?? 0) > now) return false
      const provider = providerOf(pool)
      if (provider !== null && (providers.get(provider)?.pausedUntil ?? 0) > now) return false
      return active(pool) < limit(pool)
    },

    acquire(key, pool) {
      slots.set(key, pool)
    },

    release(key, finished) {
      const pool = slots.get(key)
      if (pool === undefined) return
      slots.delete(key)
      if (finished) {
        const state = poolState(pool)
        if (state.penalty > 0) state.penalty -= 1
      }
    },

    penalise(pool, retryAfterMs, now) {
      const state = poolState(pool)
      if (baseLimit(pool) - state.penalty > 1) state.penalty += 1
      state.pausedUntil = Math.max(state.pausedUntil, now + (retryAfterMs ?? CONCURRENCY_FALLBACK_MS))
      return state.pausedUntil
    },

    pauseProvider(provider, retryAfterMs, now) {
      const state = providerState(provider)
      let wait = retryAfterMs
      if (wait === undefined) {
        state.backoffMs = state.backoffMs === 0 ? RATE_BACKOFF_START_MS : Math.min(RATE_BACKOFF_MAX_MS, state.backoffMs * 2)
        wait = state.backoffMs
      }
      state.pausedUntil = Math.max(state.pausedUntil, now + wait)
      return state.pausedUntil
    },

    providerWait(provider, now) {
      return Math.max(0, (providers.get(provider)?.pausedUntil ?? 0) - now)
    },

    accepted(provider) {
      const state = providers.get(provider)
      if (state !== undefined) state.backoffMs = 0
    },

    nextWake(now) {
      let earliest: number | null = null
      const consider = (at: number): void => {
        if (at > now && (earliest === null || at < earliest)) earliest = at
      }
      for (const state of pools.values()) consider(state.pausedUntil)
      for (const state of providers.values()) consider(state.pausedUntil)
      return earliest
    },

    pause(pool, now) {
      const own = pools.get(pool)?.pausedUntil ?? 0
      const provider = providerOf(pool)
      const rate = provider === null ? 0 : (providers.get(provider)?.pausedUntil ?? 0)
      if (own <= now && rate <= now) return null
      return rate >= own ? { reason: 'rate_limited', until: rate } : { reason: 'concurrency_limited', until: own }
    },

    holders(pool) {
      const keys: string[] = []
      for (const [key, held] of slots) if (held === pool) keys.push(key)
      return keys
    }
  }
}
