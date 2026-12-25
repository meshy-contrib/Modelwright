// One binding path per animated property. File clips bind by node name (`L_Foot.quaternion`), designed ones by bone
// UUID. AnimationMixer keys its property mixers by that string: two paths to one bone give a wrong cross-fade.
// `canonicalBindings` renames tracks to `<uuid>.<property>` on cloned clips where the target is certain.
import * as THREE from 'three'

const PROPERTY_TYPE: Record<string, { type: string; size: number }> = {
  position: { type: 'vector', size: 3 },
  scale: { type: 'vector', size: 3 },
  quaternion: { type: 'quaternion', size: 4 }
}
const STANDARD_INTERPOLATION: ReadonlySet<unknown> = new Set([THREE.InterpolateLinear, THREE.InterpolateDiscrete, THREE.InterpolateSmooth])

/** Objects PropertyBinding could bind `nodeName` to, by name or uuid, root skeleton included. */
function candidates(root: THREE.Object3D, index: { byName: Map<string, THREE.Object3D[]>; byUuid: Map<string, THREE.Object3D> }, nodeName: string): THREE.Object3D[] {
  const found = new Set<THREE.Object3D>(index.byName.get(nodeName) ?? [])
  const byUuid = index.byUuid.get(nodeName)
  if (byUuid !== undefined) found.add(byUuid)
  const skeleton = (root as THREE.SkinnedMesh).skeleton as THREE.Skeleton | undefined
  if (skeleton !== undefined) for (const bone of skeleton.bones) if (bone.name === nodeName) found.add(bone)
  return [...found]
}

export function canonicalBindings(root: THREE.Object3D, clips: readonly THREE.AnimationClip[]): THREE.AnimationClip[] {
  const index = { byName: new Map<string, THREE.Object3D[]>(), byUuid: new Map<string, THREE.Object3D>() }
  root.traverse((object) => {
    index.byUuid.set(object.uuid, object)
    if (object.name !== '') {
      const list = index.byName.get(object.name)
      if (list === undefined) index.byName.set(object.name, [object])
      else list.push(object)
    }
  })
  return clips.map((clip) => {
    const renames = new Map<number, string>()
    clip.tracks.forEach((track, i) => {
      let parsed: ReturnType<typeof THREE.PropertyBinding.parseTrackName>
      try {
        parsed = THREE.PropertyBinding.parseTrackName(track.name)
      } catch {
        return
      }
      if (parsed.objectName !== undefined || parsed.propertyIndex !== undefined) return
      // three parses `MeshB/Hip.position` as `Hip.position` and binds the first Hip it finds
      if (/[/:]/.test(track.name)) return
      const expected = PROPERTY_TYPE[parsed.propertyName]
      if (expected === undefined) return
      if (track.ValueTypeName !== expected.type || track.getValueSize() !== expected.size || !STANDARD_INTERPOLATION.has(track.getInterpolation())) return
      const found = candidates(root, index, parsed.nodeName)
      const bound = THREE.PropertyBinding.findNode(root, parsed.nodeName) as THREE.Object3D | null | undefined
      if (bound === null || bound === undefined || found.length !== 1 || found[0] !== bound) return
      const path = `${bound.uuid}.${parsed.propertyName}`
      if (track.name !== path) renames.set(i, path)
    })
    if (renames.size === 0) return clip
    const copy = clip.clone()
    for (const [i, path] of renames) copy.tracks[i]!.name = path
    return copy
  })
}
