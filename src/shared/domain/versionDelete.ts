// Which version becomes current when the current one is deleted (same rule as `deleteVersion` in library/store.ts).

export interface VersionLink {
  id: string
  parentId: string | null
  index: number
}

export interface CurrentAfterDelete<V extends VersionLink> {
  version: V
  /** `parent` = the source of the deleted version, `newest` = the newest one left. */
  via: 'parent' | 'newest'
}

export function currentAfterDelete<V extends VersionLink>(versions: readonly V[], deletedId: string): CurrentAfterDelete<V> | null {
  const deleted = versions.find((version) => version.id === deletedId)
  const rest = versions.filter((version) => version.id !== deletedId)
  const parent = deleted?.parentId == null ? null : (rest.find((version) => version.id === deleted.parentId) ?? null)
  if (parent !== null) return { version: parent, via: 'parent' }
  const newest = rest.reduce<V | null>((best, version) => (best === null || version.index > best.index ? version : best), null)
  return newest === null ? null : { version: newest, via: 'newest' }
}
