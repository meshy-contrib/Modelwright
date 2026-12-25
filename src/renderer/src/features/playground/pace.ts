// Speed of the character and rate of its locomotion clip, decided together per frame: rate = min(v / s, MAX), and the
// character moves at s × rate. Without a usable natural speed s it moves at v and the rate is left alone.
// s is written in clips of this app (speedSpace.ts), else estimated from travel or stride (`locomotionNaturalSpeed`).
import type * as THREE from 'three'
import { statedSpeed } from '@shared/motion/speedSpace'

/** Highest playback rate, × the clip's own pace. */
const MAX_LOCOMOTION_RATE = 2.8
const MIN_NATURAL_SPEED = 1e-4

export interface NaturalSpeed {
  /** m/s in the world at rate 1. */
  speed: number
  source: 'declared' | 'estimated'
}

export interface PaceDecision {
  plannedSpeed: number
  /** null = left alone (stopped, or no natural speed) */
  rate: number | null
  limited: 'max-rate' | null
}

/** Speed written by this app, in units per second of the model root's local frame, else null. */
export function declaredSpeed(clip: THREE.AnimationClip): number | null {
  return statedSpeed(clip.userData)?.speed ?? null
}

export function paceLocomotion(wanted: number, natural: NaturalSpeed | undefined): PaceDecision {
  const v = Number.isFinite(wanted) && wanted > 0 ? wanted : 0
  if (v === 0) return { plannedSpeed: 0, rate: null, limited: null }
  const s = natural?.speed
  if (s === undefined || !Number.isFinite(s) || s < MIN_NATURAL_SPEED) return { plannedSpeed: v, rate: null, limited: null }
  const wantedRate = v / s
  const rate = Math.min(wantedRate, MAX_LOCOMOTION_RATE)
  return { plannedSpeed: s * rate, rate, limited: wantedRate > MAX_LOCOMOTION_RATE ? 'max-rate' : null }
}
