import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { isYawOnly, quaternionTurn, rotatePoint, tidyDegrees, turnQuaternion } from '@shared/mesh/partRotation'

const RAD = Math.PI / 180

function threeQuaternion(yaw: number, pitch: number, roll: number): THREE.Quaternion {
  return new THREE.Quaternion().setFromEuler(new THREE.Euler(roll * RAD, yaw * RAD, pitch * RAD, 'YZX'))
}

function sameRotation(a: readonly number[], b: THREE.Quaternion): number {
  // q and −q are the same rotation
  return Math.abs(a[0]! * b.x + a[1]! * b.y + a[2]! * b.z + a[3]! * b.w)
}

describe('part rotation', () => {
  const cases: Array<[number, number, number]> = [
    [0, 0, 0],
    [90, 0, 0],
    [-135, 0, 0],
    [0, 30, 0],
    [0, -45, 0],
    [0, 0, 20],
    [141, 25, -10],
    [-60, -70, 35],
    [179.9, 12.5, -88]
  ]
  it.each(cases)('matches three.js and reads back yaw %s, pitch %s, roll %s', (yaw, pitch, roll) => {
    const q = turnQuaternion({ yaw, pitch, roll })
    expect(sameRotation(q, threeQuaternion(yaw, pitch, roll))).toBeCloseTo(1, 12)
    const back = quaternionTurn(q)
    expect(back.yaw).toBeCloseTo(tidyDegrees(yaw), 6)
    expect(back.pitch).toBeCloseTo(pitch, 6)
    expect(back.roll).toBeCloseTo(roll, 6)
  })

  it('treats yaw alone as a turn about +y', () => {
    for (const yaw of [0, 15, 90, -90, 141, 180]) {
      const q = turnQuaternion({ yaw, pitch: 0, roll: 0 })
      const before = [0, Math.sin((yaw * RAD) / 2), 0, Math.cos((yaw * RAD) / 2)]
      expect(Math.abs(q[0] * before[0]! + q[1] * before[1]! + q[2] * before[2]! + q[3] * before[3]!)).toBeCloseTo(1, 12)
      const back = quaternionTurn(q)
      expect(back.pitch).toBe(0)
      expect(back.roll).toBe(0)
      expect(isYawOnly(back)).toBe(true)
    }
  })

  it('tips the front up by pitch and leans the top by roll', () => {
    const up = rotatePoint(turnQuaternion({ yaw: 0, pitch: 30, roll: 0 }), [1, 0, 0])
    expect(up[1]).toBeCloseTo(Math.sin(30 * RAD), 9)
    expect(up[0]).toBeCloseTo(Math.cos(30 * RAD), 9)
    const lean = rotatePoint(turnQuaternion({ yaw: 0, pitch: 0, roll: 20 }), [0, 1, 0])
    expect(lean[2]).toBeCloseTo(Math.sin(20 * RAD), 9)
    expect(lean[1]).toBeCloseTo(Math.cos(20 * RAD), 9)
  })

  it('rotatePoint agrees with three.js', () => {
    const q = turnQuaternion({ yaw: 141, pitch: 25, roll: -10 })
    const p = rotatePoint(q, [0.3, -0.2, 0.7])
    const v = new THREE.Vector3(0.3, -0.2, 0.7).applyQuaternion(threeQuaternion(141, 25, -10))
    expect(p[0]).toBeCloseTo(v.x, 12)
    expect(p[1]).toBeCloseTo(v.y, 12)
    expect(p[2]).toBeCloseTo(v.z, 12)
  })

  it('reads back the exact angle in precise mode', () => {
    const q = turnQuaternion({ yaw: 33.333333, pitch: -12.345678, roll: 7.654321 })
    const exact = quaternionTurn(q, true)
    expect(exact.yaw).toBeCloseTo(33.333333, 9)
    expect(exact.pitch).toBeCloseTo(-12.345678, 9)
    expect(exact.roll).toBeCloseTo(7.654321, 9)
    const yawOnly = quaternionTurn(turnQuaternion({ yaw: 90, pitch: 0, roll: 0 }), true)
    expect(Object.is(yawOnly.roll, -0)).toBe(false)
    expect(Object.is(yawOnly.pitch, -0)).toBe(false)
  })

  it('rounds degrees to one decimal and wraps them', () => {
    expect(tidyDegrees(-0.01)).toBe(0)
    expect(Object.is(tidyDegrees(-0.01), -0)).toBe(false)
    expect(tidyDegrees(-180)).toBe(180)
    expect(tidyDegrees(540.04)).toBe(180)
    expect(tidyDegrees(12.345)).toBe(12.3)
  })
})
