// Returns the stores to their initial state.

export type LoadStatus = 'idle' | 'loading' | 'ready' | 'error'

const resets = new Set<() => void>()

export function registerReset(reset: () => void): void {
  resets.add(reset)
}

export function resetAllStores(): void {
  for (const reset of resets) reset()
}
