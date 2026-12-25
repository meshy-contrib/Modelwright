// Skeleton family (`rig_type`) of every clip in the Meshy library, kept per endpoint.
// Meshy answers HTTP 400 for a clip made for another skeleton.

export const MESHY_CONNECTED_RIG_TYPES: readonly string[] = ['biped']

interface Snapshot {
  /** Action id → skeleton family. */
  byId: Map<string, string>
}

const snapshots = new Map<string, Snapshot>()

function keyOf(endpoint: string): string {
  return endpoint.trim().replace(/\/+$/, '').toLowerCase()
}

/** `full` = the whole library (no search), replaces the snapshot. */
export function rememberListing(endpoint: string, rows: ReadonlyArray<{ id: string; rigType: string }>, full: boolean): void {
  const key = keyOf(endpoint)
  const byId = full ? new Map<string, string>() : (snapshots.get(key)?.byId ?? new Map<string, string>())
  for (const row of rows) byId.set(row.id, row.rigType)
  snapshots.set(key, { byId })
}

export function knownMismatches(endpoint: string, ids: readonly string[]): Array<{ id: string; rigType: string }> {
  const snapshot = snapshots.get(keyOf(endpoint))
  const out: Array<{ id: string; rigType: string }> = []
  for (const id of ids) {
    const rigType = snapshot?.byId.get(id)
    if (rigType !== undefined && !MESHY_CONNECTED_RIG_TYPES.includes(rigType)) out.push({ id, rigType })
  }
  return out
}
