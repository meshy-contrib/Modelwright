// Rows of the send dialog can switch from the version it was opened with ("asked") to the asset's current one.

import type { VersionId } from '@shared/common'

/** Asked id → sent id, changed rows only. */
export type Replacements = Readonly<Record<string, VersionId>>

export function sentVersions(asked: readonly VersionId[], instead: Replacements): VersionId[] {
  return [...new Set(asked.map((id) => instead[id] ?? id))]
}

export function currentVersionsToResolve(asked: readonly VersionId[], currentOf: (id: VersionId) => VersionId | null | undefined): VersionId[] {
  const out: VersionId[] = []
  for (const id of asked) {
    const current = currentOf(id)
    if (current !== undefined && current !== null && current !== id && !asked.includes(current) && !out.includes(current)) out.push(current)
  }
  return out
}

/** Sent id → asked id. */
export function askedForOf(asked: readonly VersionId[], instead: Replacements): Record<string, VersionId> {
  const out: Record<string, VersionId> = {}
  for (const id of asked) {
    const sent = instead[id]
    if (sent !== undefined && sent !== id && out[sent] === undefined) out[sent] = id
  }
  return out
}

/** Switching back restores a row that had merged with this one (old and current version both asked for). */
export function switchVersion(asked: readonly VersionId[], instead: Replacements, sent: VersionId, other: VersionId): Record<string, VersionId> {
  const next: Record<string, VersionId> = { ...instead }
  if (asked.includes(other) && instead[other] === sent) {
    delete next[other]
    return next
  }
  for (const id of asked) {
    if ((instead[id] ?? id) !== sent) continue
    if (other === id) delete next[id]
    else next[id] = other
  }
  return next
}
