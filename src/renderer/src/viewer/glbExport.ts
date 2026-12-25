// GLB of the loaded model (FBX included) with the clips that play in the app.

import * as THREE from 'three'
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js'
import { clipsForFile } from './clipSpeed'

export interface AnimatedGlbExport {
  bytes: ArrayBuffer
  skinnedMeshes: number
  bones: number
  clips: string[]
}

/** glTF needs strictly increasing key times. Hunyuan's text motion can have two keys at one time: the last wins. */
function strictlyIncreasing(track: THREE.KeyframeTrack): THREE.KeyframeTrack {
  const times = track.times
  const size = track.getValueSize()
  const keep: number[] = []
  for (let i = 0; i < times.length; i++) {
    const t = times[i]!
    if (!Number.isFinite(t)) continue
    const last = keep.length > 0 ? times[keep[keep.length - 1]!]! : -Infinity
    if (t > last) keep.push(i)
    else if (t === last) keep[keep.length - 1] = i
  }
  if (keep.length === times.length) return track
  const TimeArray = times.constructor as new (n: number) => typeof times
  const ValueArray = track.values.constructor as new (n: number) => typeof track.values
  const nextTimes = new TimeArray(keep.length)
  const nextValues = new ValueArray(keep.length * size)
  keep.forEach((from, to) => {
    nextTimes[to] = times[from]!
    for (let k = 0; k < size; k++) nextValues[to * size + k] = track.values[from * size + k]!
  })
  const copy = track.clone()
  copy.times = nextTimes
  copy.values = nextValues
  return copy
}

function withStrictTimes(clip: THREE.AnimationClip): THREE.AnimationClip {
  const tracks = clip.tracks.map(strictlyIncreasing)
  if (tracks.every((track, i) => track === clip.tracks[i])) return clip
  const copy = new THREE.AnimationClip(clip.name, clip.duration, tracks, clip.blendMode)
  // the exporter writes userData ({ designed, loop }) into the animation's extras
  copy.userData = JSON.parse(JSON.stringify(clip.userData ?? {})) as Record<string, unknown>
  return copy
}

/** Returns the undo. Hunyuan's FBX has white emissive at strength 0, and glTFast ignores the strength extension. */
function bakeEmissiveStrength(root: THREE.Object3D): () => void {
  const undo: Array<() => void> = []
  const seen = new Set<THREE.Material>()
  root.traverse((object) => {
    const mesh = object as THREE.Mesh
    if (!mesh.isMesh) return
    for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      if (material === undefined || seen.has(material)) continue
      seen.add(material)
      const lit = material as THREE.MeshStandardMaterial
      if (!(lit.emissive instanceof THREE.Color) || typeof lit.emissiveIntensity !== 'number' || lit.emissiveIntensity === 1) continue
      const color = lit.emissive.clone()
      const intensity = lit.emissiveIntensity
      if (Math.max(color.r, color.g, color.b) * intensity > 1) continue
      lit.emissive.multiplyScalar(intensity)
      lit.emissiveIntensity = 1
      undo.push(() => {
        lit.emissive.copy(color)
        lit.emissiveIntensity = intensity
      })
    }
  })
  return () => {
    for (const step of undo) step()
  }
}

/** Returns the undo. GLTFExporter gives all nodes of one geometry + material the first node's morph weights. */
function separateMorphDefaults(root: THREE.Object3D): () => void {
  const groups = new Map<string, Map<string, THREE.Mesh[]>>()
  root.traverse((object) => {
    const mesh = object as THREE.Mesh
    if (!mesh.isMesh || mesh.morphTargetInfluences === undefined || mesh.morphTargetInfluences.length === 0) return
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
    const key = [mesh.geometry.uuid, ...materials.map((m) => m?.uuid ?? '')].join(':')
    const weights = mesh.morphTargetInfluences.join(',')
    let byWeights = groups.get(key)
    if (byWeights === undefined) groups.set(key, (byWeights = new Map()))
    const list = byWeights.get(weights)
    if (list === undefined) byWeights.set(weights, [mesh])
    else list.push(mesh)
  })
  const undo: Array<() => void> = []
  for (const byWeights of groups.values()) {
    if (byWeights.size < 2) continue
    for (const meshes of [...byWeights.values()].slice(1)) {
      const original = meshes[0]!.geometry
      const twin = new THREE.BufferGeometry()
      for (const name of Object.keys(original.attributes)) twin.setAttribute(name, original.getAttribute(name))
      twin.setIndex(original.index)
      twin.morphAttributes = original.morphAttributes
      twin.morphTargetsRelative = original.morphTargetsRelative
      for (const group of original.groups) twin.addGroup(group.start, group.count, group.materialIndex)
      twin.name = original.name
      twin.userData = original.userData
      if (original.boundingBox !== null) twin.boundingBox = original.boundingBox.clone()
      if (original.boundingSphere !== null) twin.boundingSphere = original.boundingSphere.clone()
      for (const mesh of meshes) {
        mesh.geometry = twin
        undo.push(() => {
          mesh.geometry = original
        })
      }
    }
  }
  return () => {
    for (const step of undo) step()
  }
}

export async function exportAnimatedGlb(root: THREE.Object3D, clips: readonly THREE.AnimationClip[]): Promise<AnimatedGlbExport> {
  let skinnedMeshes = 0
  const bones = new Set<THREE.Object3D>()
  root.traverse((object) => {
    const skinned = object as THREE.SkinnedMesh
    if (skinned.isSkinnedMesh) {
      skinnedMeshes++
      for (const bone of skinned.skeleton.bones) bones.add(bone)
    }
  })
  const exporter = new GLTFExporter()
  const restoreEmissive = bakeEmissiveStrength(root)
  const restoreMorphs = separateMorphDefaults(root)
  const restore = (): void => {
    restoreMorphs()
    restoreEmissive()
  }
  const bytes = await new Promise<ArrayBuffer>((resolve, reject) => {
    exporter.parse(
      root,
      (result) => {
        if (result instanceof ArrayBuffer) resolve(result)
        else reject(new Error('GLTFExporter returned JSON for a binary export'))
      },
      (error) => reject(error instanceof Error ? error : new Error(String(error))),
      { binary: true, animations: clipsForFile(root, clips).map(withStrictTimes), onlyVisible: true, includeCustomExtensions: false }
    )
  }).finally(restore)
  return { bytes, skinnedMeshes, bones: bones.size, clips: clips.map((clip) => clip.name) }
}
