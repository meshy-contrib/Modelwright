import type { AssetVersion } from '@shared/domain/asset'
import { faceSmoothingFor } from '@shared/domain/preset'

/** The preset asks for it and the file does not have it yet (a rigged FBX is smoothed at Unity import). */
export function previewFaceSmoothing(version: Pick<AssetVersion, 'preset' | 'pipeline'> | null | undefined): boolean {
  if (!version) return false
  if (faceSmoothingFor(version.preset?.resolved) !== 'auto') return false
  return !(version.pipeline?.face && version.pipeline.face.vertices > 0)
}
