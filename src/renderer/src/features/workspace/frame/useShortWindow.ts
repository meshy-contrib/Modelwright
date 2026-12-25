import { useSyncExternalStore } from 'react'

/** Below this a module panel has about 400 px for its form (minimum window 1100 × 700). */
const SHORT_QUERY = '(max-height: 799px)'

function subscribe(onChange: () => void): () => void {
  const query = window.matchMedia(SHORT_QUERY)
  query.addEventListener('change', onChange)
  return () => query.removeEventListener('change', onChange)
}

export function useShortWindow(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(SHORT_QUERY).matches,
    () => false
  )
}
