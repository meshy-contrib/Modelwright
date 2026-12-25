// How a version becomes the source of a provider's op, as in main's `Library.findChainHandle`: chain from the provider's
// task until its retention ends (retention.ts), then upload. Ops without upload still try the task.

import type { IsoDateTime } from '@shared/common'
import { remoteSourceOf } from '@shared/domain/asset'
import type { AssetVersion } from '@shared/domain/asset'
import type { Model3dProviderId, SourceCaps, TaskHandle } from '@shared/domain/provider'
import { handleExpired, handleExpiry } from '@shared/domain/retention'

export type SourceProblem =
  | { kind: 'needsTask' }
  /** Provider reads links only (TokenHub), needs its own task or a model imported from a link (从链接导入). */
  | { kind: 'needsLink' }
  | { kind: 'format'; format: string; accepted: string[] }
  | { kind: 'tooLarge'; bytes: number; maxBytes: number }

function ownTask(source: SourceCaps, version: AssetVersion, provider: Model3dProviderId): TaskHandle | null {
  const provenance = version.provenance
  if (!source.task || provenance === null || provenance.provider !== provider || provenance.handle === null) return null
  return source.taskOps.includes(provenance.op) ? provenance.handle : null
}

export function chainsFromTask(source: SourceCaps, version: AssetVersion, provider: Model3dProviderId): boolean {
  const handle = ownTask(source, version, provider)
  return handle !== null && (!source.upload || !handleExpired(handle, Date.now()))
}

export function chainKeptUntil(source: SourceCaps, version: AssetVersion, provider: Model3dProviderId): IsoDateTime | null {
  const handle = ownTask(source, version, provider)
  return handle === null || handleExpired(handle, Date.now()) ? null : handleExpiry(handle)
}

export function expiredTask(source: SourceCaps, version: AssetVersion, provider: Model3dProviderId): TaskHandle | null {
  const handle = ownTask(source, version, provider)
  return handle !== null && handleExpired(handle, Date.now()) ? handle : null
}

/** Nearest ancestor the provider's op can start from. */
export function nearestSource(source: SourceCaps, version: AssetVersion, versions: readonly AssetVersion[], provider: Model3dProviderId): AssetVersion | null {
  const parent = versions.find((candidate) => candidate.id === version.parentId)
  if (parent === undefined) return null
  return sourceProblem(source, parent, provider) === null ? parent : nearestSource(source, parent, versions, provider)
}

export function sourceProblem(source: SourceCaps, version: AssetVersion, provider: Model3dProviderId): SourceProblem | null {
  if (chainsFromTask(source, version, provider)) return null
  if (!source.upload) {
    if (!source.url) return { kind: 'needsTask' }
    const remote = remoteSourceOf(version)
    if (remote === null) return { kind: 'needsLink' }
    if (!source.formats.some((f) => f === remote.format)) return { kind: 'format', format: remote.format, accepted: source.formats }
    if (source.maxBytes !== null && remote.bytes > source.maxBytes) return { kind: 'tooLarge', bytes: remote.bytes, maxBytes: source.maxBytes }
    return null
  }
  if (!source.formats.includes(version.modelFormat)) return { kind: 'format', format: version.modelFormat, accepted: source.formats }
  const bytes = version.files.find((file) => file.role === 'model')?.bytes ?? 0
  if (source.maxBytes !== null && bytes > source.maxBytes) return { kind: 'tooLarge', bytes, maxBytes: source.maxBytes }
  return null
}
