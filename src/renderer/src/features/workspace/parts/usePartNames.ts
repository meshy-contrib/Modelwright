import type { VersionId } from '@shared/common'
import type { PartsPlan } from '@shared/domain/parts'
import { useAsync } from '@/hooks'
import { invoke } from '@/ipc/client'
import { assemblableParts } from './layout'

/** Asset names of the ready part models by version id, null = deleted. undefined while they load. */
export function usePartNames(plan: PartsPlan): ReadonlyMap<VersionId, string | null> | undefined {
  const ids = assemblableParts(plan).map((part) => part.model.versionId!)
  return useAsync(
    async () => {
      const { versions } = await invoke('library:versions', { versionIds: ids })
      return new Map(ids.map((id) => [id, versions.find((entry) => entry.version.id === id)?.asset.name ?? null]))
    },
    [ids.join()],
    { enabled: ids.length > 0 }
  ).data
}
