// Stated clip speeds (shared/motion/speedSpace.ts) at load and export. Synthesised clips say `model-root/1`, clips from
// a glTF `file-scene/1`. The two frames coincide: the file's scene sits untransformed under the root.

import * as THREE from 'three'
import { SPEED_SPACE_FILE, statedSpeed, uniformScaleOf, withoutSpeed } from '@shared/motion/speedSpace'

/** Drops a stated speed whose space is not `file-scene/1` (older files give no unit). Returns how many. */
export function acceptFileSpeeds(clips: readonly THREE.AnimationClip[]): number {
  let dropped = 0
  for (const clip of clips) {
    const data = clip.userData as Record<string, unknown> | undefined
    if (data === undefined || data === null || (!('speed' in data) && !('speedSpace' in data))) continue
    const stated = statedSpeed(data)
    if (stated !== null && stated.space === SPEED_SPACE_FILE) continue
    clip.userData = withoutSpeed(data)
    if ('speed' in data) dropped++
  }
  return dropped
}

/** null unless uniform and positive. GLTFExporter writes a node with its own local TRS, a Scene as its children. */
function exportedRootScale(root: THREE.Object3D): number | null {
  if ((root as THREE.Scene).isScene === true) return 1
  root.updateMatrix()
  return uniformScaleOf(root.matrix.elements)
}

/** Converts stated speeds to the file's scene, or drops them. A changed clip is a new object on the same tracks. */
export function clipsForFile(root: THREE.Object3D, clips: readonly THREE.AnimationClip[]): THREE.AnimationClip[] {
  const scale = exportedRootScale(root)
  return clips.map((clip) => {
    const data = (clip.userData ?? {}) as Record<string, unknown>
    if (!('speed' in data) && !('speedSpace' in data)) return clip
    const stated = statedSpeed(data)
    const next: Record<string, unknown> =
      stated !== null && scale !== null && Number.isFinite(stated.speed * scale) && stated.speed * scale > 0
        ? { ...withoutSpeed(data), speed: stated.speed * scale, speedSpace: SPEED_SPACE_FILE }
        : withoutSpeed(data)
    const copy = new THREE.AnimationClip(clip.name, clip.duration, clip.tracks, clip.blendMode)
    copy.userData = next
    return copy
  })
}
