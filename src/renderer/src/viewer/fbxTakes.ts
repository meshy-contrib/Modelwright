// Lays each FBX clip on its AnimationStack's [LocalStart, LocalStop], as Unity and DCC tools play it. FBXLoader reads
// every curve from the file's time zero: an action stored at 10–11 s loads as eleven seconds.

import * as THREE from 'three'
import type { FbxAnimationStack } from './fbxPolygons'

/** Tolerance in seconds. Curves are float32: it grows with the time. */
function slack(t: number): number {
  return Math.max(1e-6, Math.abs(t) * 1e-6)
}

function clipOnSpan(clip: THREE.AnimationClip, start: number, stop: number): THREE.AnimationClip {
  if (!(stop > start) || !Number.isFinite(start) || !Number.isFinite(stop)) return clip
  let last = 0
  for (const track of clip.tracks) if (track.times.length > 0) last = Math.max(last, track.times[track.times.length - 1]!)
  if (Math.abs(start) <= slack(start) && last <= stop + slack(stop)) return clip
  const tracks: THREE.KeyframeTrack[] = []
  for (const track of clip.tracks) {
    if (track.times.length === 0) continue
    const size = track.getValueSize()
    const interpolant = (track as THREE.KeyframeTrack & { createInterpolant: (result: Float32Array) => THREE.Interpolant }).createInterpolant(new Float32Array(size))
    const valueAt = (t: number): number[] => Array.from(interpolant.evaluate(t))
    const times: number[] = [0]
    const values: number[] = valueAt(start)
    for (let i = 0; i < track.times.length; i++) {
      const t = track.times[i]!
      if (t <= start + slack(start) || t >= stop - slack(stop)) continue
      times.push(t - start)
      for (let k = 0; k < size; k++) values.push(track.values[i * size + k]!)
    }
    times.push(stop - start)
    values.push(...valueAt(stop))
    const copy = track.clone()
    copy.times = Float32Array.from(times)
    copy.values = new (track.values.constructor as Float32ArrayConstructor)(values)
    tracks.push(copy)
  }
  const laid = new THREE.AnimationClip(clip.name, stop - start, tracks, clip.blendMode)
  laid.userData = { ...(clip.userData ?? {}) }
  return laid
}

/** FBXLoader makes one clip per stack: matched by name, then by order among stacks of the same name. */
export function clipsOnTakes(clips: readonly THREE.AnimationClip[], stacks: readonly FbxAnimationStack[]): THREE.AnimationClip[] {
  if (stacks.length === 0) return [...clips]
  const used = new Set<number>()
  return clips.map((clip) => {
    const index = stacks.findIndex((stack, i) => !used.has(i) && stack.name === clip.name)
    if (index < 0) return clip
    used.add(index)
    const stack = stacks[index]!
    return stack.stop === null ? clip : clipOnSpan(clip, stack.start ?? 0, stack.stop)
  })
}
