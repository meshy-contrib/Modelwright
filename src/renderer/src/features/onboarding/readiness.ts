import type { Model3dProviderId } from '@shared/domain/provider'
import { useProvidersStore } from '@/stores'

/**
 * `ready`: no key needed, or a stored key that was not rejected (an untested one counts).
 * `rejected`: the provider turned the key down. `missing`: nothing stored.
 */
export type ProviderReadiness = 'ready' | 'rejected' | 'missing'

export function useProviderReadiness(): (id: Model3dProviderId) => ProviderReadiness {
  const statuses = useProvidersStore((state) => state.statuses)
  return (id) => {
    const status = statuses.find((row) => row.ref.family === 'model3d' && row.ref.id === id)
    if (status === undefined || !status.configured) return 'missing'
    return status.keyRejected ? 'rejected' : 'ready'
  }
}
