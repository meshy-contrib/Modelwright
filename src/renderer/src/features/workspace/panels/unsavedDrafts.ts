import type { VersionId } from '@shared/common'
import { useDirtyDrafts } from '@/features/shell/leaveGuard'
import { useHistories } from '@/lib/history'

export function repairDraftId(versionId: VersionId): string {
  return `texture-repair:${versionId}`
}

export function placementDraftId(versionId: VersionId): string {
  return `parts-manual:${versionId}`
}

/** Whether one of these versions has a 局部修色 or moved parts that its file does not have. */
export function hasUnsavedDraft(versionIds: readonly VersionId[]): boolean {
  const { entries } = useDirtyDrafts.getState()
  const { docs } = useHistories.getState()
  return versionIds.some((id) => {
    const placement = docs[placementDraftId(id)]
    return entries.has(repairDraftId(id)) || (placement !== undefined && placement.present !== placement.origin)
  })
}
