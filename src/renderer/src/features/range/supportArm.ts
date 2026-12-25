// Puts the support hand back on the gun while aiming: the clip poses the arms, the gun turns onto the camera's aim.
// The hand goes to the nearest point of the fore-end, bone lengths and the side of the elbow stay.

import * as THREE from 'three'
import { clamp } from '@shared/common'

/** Part of the gun a support hand may hold, as fractions of its length from the grip. */
const FORE_END: readonly [number, number] = [0.25, 0.75]

export function foreEndPoint(hand: THREE.Vector3, grip: THREE.Vector3, axis: THREE.Vector3, gunLength: number): THREE.Vector3 {
  const along = clamp(hand.clone().sub(grip).dot(axis), FORE_END[0] * gunLength, FORE_END[1] * gunLength)
  return grip.clone().addScaledVector(axis, along)
}

/** Two-bone reach, the elbow stays in its plane. Out of reach, the arm stretches toward `target`. */
export function reachElbow(shoulder: THREE.Vector3, elbow: THREE.Vector3, wrist: THREE.Vector3, target: THREE.Vector3): { elbow: THREE.Vector3; wrist: THREE.Vector3 } {
  const upper = elbow.distanceTo(shoulder)
  const lower = wrist.distanceTo(elbow)
  const direction = target.clone().sub(shoulder)
  const reach = clamp(direction.length(), Math.abs(upper - lower) + 1e-6, upper + lower - 1e-6)
  direction.normalize()
  const pole = elbow.clone().sub(shoulder).projectOnPlane(direction)
  // straight arm: elbow goes down
  if (pole.length() < 1e-6) pole.set(0, -1, 0).projectOnPlane(direction)
  if (pole.length() < 1e-6) pole.set(1, 0, 0)
  pole.normalize()
  const cos = clamp((upper * upper + reach * reach - lower * lower) / (2 * upper * reach), -1, 1)
  const newElbow = shoulder.clone().addScaledVector(direction, upper * cos).addScaledVector(pole, upper * Math.sqrt(1 - cos * cos))
  const newWrist = shoulder.clone().addScaledVector(direction, reach).sub(newElbow).setLength(lower).add(newElbow)
  return { elbow: newElbow, wrist: newWrist }
}

/** Length of stock that fits between grip and gun shoulder, in gun units. */
export function stockReach(grip: THREE.Vector3, axis: THREE.Vector3, shoulder: THREE.Vector3, full: number, stub: number): number {
  return clamp(grip.clone().sub(shoulder).dot(axis), stub, full)
}
