// In a comparison the left pane shows the compared version and the main (right) pane the current one.
import type { AssetVersion } from '@shared/domain/asset'

export function comparedVersion(input: { compareVersionId: string | null; current: AssetVersion | null; versions: readonly AssetVersion[]; paused?: boolean }): AssetVersion | null {
  if (input.paused === true || input.compareVersionId === null || input.current === null) return null
  const other = input.versions.find((candidate) => candidate.id === input.compareVersionId) ?? null
  return other !== null && other.id !== input.current.id ? other : null
}

export function mainPaneVersion(version: AssetVersion | null, current: AssetVersion | null, compared: AssetVersion | null): AssetVersion | null {
  return compared !== null ? current : version
}
