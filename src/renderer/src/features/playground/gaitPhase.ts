// Stride phase of a locomotion loop. A walk ↔ run switch starts the incoming clip at the same point of the stride.
import * as THREE from 'three'
import type { RigGraph } from '@shared/motion/rigGraph'

const PHASE_SAMPLES = 60
/** Smallest foot swing of a gait, share of the height. */
const MIN_SWING_SHARE = 0.04

export interface GaitPhase {
  /** Seconds into the clip where the left foot passes under the body going back (mid-stance in a walk and a run). */
  anchor: number
  strides: number
  duration: number
}

/** Measured in `frame` (+Z = the model's front). A clip without a fore-and-aft swing has no phase. */
export function readGaitPhases(root: THREE.Object3D, frame: THREE.Object3D, graph: RigGraph | null, bones: readonly THREE.Object3D[] | null, height: number, clips: readonly THREE.AnimationClip[]): Map<string, GaitPhase> {
  const out = new Map<string, GaitPhase>()
  if (graph === null || bones === null) return out
  const foot = (side: 'L' | 'R'): THREE.Object3D | undefined => {
    const joint = graph.joints.find((j) => j.role === 'foot' && j.side === side)
    return joint === undefined ? undefined : bones[joint.index]
  }
  const left = foot('L')
  const right = foot('R')
  if (left === undefined || right === undefined) return out
  const inverse = new THREE.Matrix4()
  const a = new THREE.Vector3()
  const b = new THREE.Vector3()
  const mixer = new THREE.AnimationMixer(root)
  try {
    for (const clip of clips) {
      if (!(clip.duration > 0)) continue
      const action = mixer.clipAction(clip)
      action.setLoop(THREE.LoopRepeat, Infinity)
      action.play()
      const ahead: number[] = []
      for (let i = 0; i < PHASE_SAMPLES; i++) {
        mixer.setTime((i / PHASE_SAMPLES) * clip.duration)
        frame.updateMatrixWorld(true)
        inverse.copy(frame.matrixWorld).invert()
        left.getWorldPosition(a).applyMatrix4(inverse)
        right.getWorldPosition(b).applyMatrix4(inverse)
        ahead.push(a.z - b.z)
      }
      action.stop()
      const phase = phaseOf(ahead, clip.duration, MIN_SWING_SHARE * height)
      if (phase !== null) out.set(clip.name, phase)
    }
  } finally {
    mixer.stopAllAction()
    mixer.uncacheRoot(root)
  }
  return out
}

/** `ahead` = how far the left foot is ahead of the right, evenly sampled over one loop. null when it is no gait. */
function phaseOf(ahead: readonly number[], duration: number, minSwing: number): GaitPhase | null {
  const n = ahead.length
  let lo = Infinity
  let hi = -Infinity
  let sum = 0
  for (let i = 0; i < n; i++) {
    const x = ahead[i]!
    sum += x
    if (x < lo) lo = x
    if (x > hi) hi = x
  }
  if (!(hi - lo >= minSwing)) return null
  const mean = sum / n
  // strides = falling crossings of the mean, anchor = the first one, interpolated
  let strides = 0
  let anchor = -1
  for (let i = 0; i < n; i++) {
    const a = ahead[i]! - mean
    const b = ahead[(i + 1) % n]! - mean
    if (!(a > 0 && b <= 0)) continue
    strides++
    if (anchor < 0) anchor = ((i + a / (a - b)) / n) * duration
  }
  if (strides === 0) return null
  return { anchor: anchor % duration, strides, duration }
}

/** Start time of `to` in step with `from` half way through the fade. */
function matchedTime(from: GaitPhase, fromTime: number, to: GaitPhase, timing: { fromRate: number; toRate: number; fade: number }): number {
  const fromStride = from.duration / from.strides
  const toStride = to.duration / to.strides
  let fraction = (fromTime - from.anchor) / fromStride
  if (timing.fromRate > 0 && timing.toRate > 0) {
    // strides per second, starting behind by half the drift of the fade
    fraction -= (timing.fade / 2) * (timing.toRate / toStride - timing.fromRate / fromStride)
  }
  return wrap(to.anchor + wrap(fraction, 1) * toStride, to.duration)
}

export function inStep(
  player: { currentName: string | null; playhead(name: string): { time: number; timeScale: number } | null },
  phases: ReadonlyMap<string, GaitPhase>,
  name: string,
  toRate: number,
  fade: number
): number | undefined {
  const from = player.currentName
  if (from === null || from === name) return undefined
  const a = phases.get(from)
  const b = phases.get(name)
  if (b === undefined) return undefined
  // from a standing loop: start where the feet pass each other
  if (a === undefined) return b.anchor
  const head = player.playhead(from)
  if (head === null) return undefined
  return matchedTime(a, head.time, b, { fromRate: head.timeScale, toRate, fade })
}

function wrap(x: number, period: number): number {
  const r = x % period
  return r < 0 ? r + period : r
}
