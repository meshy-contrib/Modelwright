// Uses a library model as a part. Static GLB only, the assembly drops skins.
import type { AssetId, VersionId } from '@shared/common'
import type { PartsPlan } from '@shared/domain/parts'

export function partModelFromLibrary(plan: PartsPlan, partId: string, assetId: AssetId, versionId: VersionId): PartsPlan {
  const parts = plan.parts.map((part) =>
    part.spec.id === partId ? { ...part, model: { status: 'ready' as const, jobId: null, assetId, versionId, geometry: null, mould: null } } : part
  )
  return { ...plan, parts, log: [...plan.log, { event: 'part_from_library', partId, data: {} }] }
}
