import { describe, expect, it } from 'vitest'
import type { Quat, Vec3 } from '@shared/motion/math'
import { qFromAxisAngle, qRotate } from '@shared/motion/math'
import { anchorMesh, armJoints, findLegs, findSkirtHelpers, moveArmWeightsToHips, reskinRegion, skirtFrame, skirtHelperRotations, skirtRegion, skirtRestPose, SKIRT_HELPER_NAMES } from '@shared/mesh/skirtFix'
import type { FixMesh, FixSkeleton } from '@shared/mesh/skirtFix'

/** Chibi proportions: hips at 0.3 m, thighs 0.12 m below, arms hanging down to the skirt. */
function skeleton(): FixSkeleton {
  const names = ['Root', 'Hip', 'Pelvis', 'L_Thigh', 'L_Calf', 'L_Foot', 'R_Thigh', 'R_Calf', 'R_Foot', 'Spine01', 'Spine02', 'L_Clavicle', 'L_Upperarm', 'L_Forearm', 'L_Hand', 'R_Clavicle', 'R_Upperarm', 'R_Forearm', 'R_Hand']
  const parents = [-1, 0, 1, 1, 3, 4, 1, 6, 7, 2, 9, 10, 11, 12, 13, 10, 15, 16, 17]
  const pos: Record<string, Vec3> = {
    Root: [0, 0, 0],
    Hip: [0, 0.3, 0],
    Pelvis: [0, 0.31, 0],
    L_Thigh: [-0.06, 0.28, 0],
    L_Calf: [-0.06, 0.16, 0],
    L_Foot: [-0.06, 0.05, 0],
    R_Thigh: [0.06, 0.28, 0],
    R_Calf: [0.06, 0.16, 0],
    R_Foot: [0.06, 0.05, 0],
    Spine01: [0, 0.35, 0],
    Spine02: [0, 0.4, 0],
    L_Clavicle: [-0.05, 0.46, 0],
    L_Upperarm: [-0.12, 0.45, 0],
    L_Forearm: [-0.2, 0.39, 0],
    L_Hand: [-0.24, 0.33, 0],
    R_Clavicle: [0.05, 0.46, 0],
    R_Upperarm: [0.12, 0.45, 0],
    R_Forearm: [0.2, 0.39, 0],
    R_Hand: [0.24, 0.33, 0]
  }
  const bind = new Float32Array(names.length * 3)
  names.forEach((n, i) => bind.set(pos[n]!, i * 3))
  return { names, parents, bind }
}

const J = (s: FixSkeleton, name: string): number => s.names.indexOf(name)

function mesh(points: Array<{ p: Vec3; joints: number[]; weights: number[] }>): FixMesh {
  const out: FixMesh = { count: points.length, positions: new Float32Array(points.length * 3), joints: new Uint16Array(points.length * 4), weights: new Float32Array(points.length * 4) }
  points.forEach((v, i) => {
    out.positions.set(v.p, i * 3)
    for (let k = 0; k < 4; k++) {
      out.joints[i * 4 + k] = v.joints[k] ?? 0
      out.weights[i * 4 + k] = v.weights[k] ?? 0
    }
  })
  return out
}

/** Bell skirt, y 0.22 to 0.5, radius 0.3 at the hem and 0.18 on top; the right hand has weight in the right half. */
function outerGarment(s: FixSkeleton): FixMesh {
  const points: Array<{ p: Vec3; joints: number[]; weights: number[] }> = []
  for (let ring = 0; ring <= 14; ring++) {
    const y = 0.22 + ring * 0.02
    const radius = 0.3 - ((y - 0.22) / 0.28) * 0.12
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2
      const p: Vec3 = [Math.cos(a) * radius, y, Math.sin(a) * radius]
      const right = p[0] > 0.02
      if (right) points.push({ p, joints: [J(s, 'R_Hand'), J(s, 'R_Thigh'), J(s, 'Spine01'), 0], weights: [0.5, 0.3, 0.2, 0] })
      else points.push({ p, joints: [J(s, 'L_Thigh'), J(s, 'Hip'), 0, 0], weights: [0.7, 0.3, 0, 0] })
    }
  }
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2
    points.push({ p: [0.22 + Math.cos(a) * 0.03, 0.36, Math.sin(a) * 0.03], joints: [J(s, 'R_Hand'), J(s, 'R_Forearm'), 0, 0], weights: [0.6, 0.4, 0, 0] })
  }
  for (let k = 0; k < 8; k++) points.push({ p: [Math.cos(k) * 0.1, 0.6, Math.sin(k) * 0.1], joints: [J(s, 'Spine02'), J(s, 'R_Clavicle'), 0, 0], weights: [0.6, 0.4, 0, 0] })
  return mesh(points)
}

function tail(s: FixSkeleton): FixMesh {
  const points: Array<{ p: Vec3; joints: number[]; weights: number[] }> = []
  for (let i = 0; i < 40; i++) points.push({ p: [-0.1 - i * 0.01, 0.3 - i * 0.004, 0], joints: [J(s, 'L_Calf'), J(s, 'L_Thigh'), 0, 0], weights: [0.55, 0.45, 0, 0] })
  return mesh(points)
}

/** Joints and weights of the vertices outside the skirt region. */
function outside(m: FixMesh, cls: Uint8Array): number[][] {
  const out: number[][] = []
  for (let v = 0; v < m.count; v++) if (cls[v] !== 1) out.push([v, ...m.joints.subarray(v * 4, v * 4 + 4), ...m.weights.subarray(v * 4, v * 4 + 4)])
  return out
}

describe('skirt region and weights', () => {
  const s = skeleton()

  it('finds the legs and the arm joints by name', () => {
    const legs = findLegs(s.names)!
    expect(s.names[legs.hips]).toBe('Hip')
    expect(s.names[legs.thighL]).toBe('L_Thigh')
    expect(s.names[legs.calfR]).toBe('R_Calf')
    expect(s.names[legs.footL]).toBe('L_Foot')
    const arm = armJoints(s)
    expect(s.names.filter((_, i) => arm[i])).toEqual(['L_Clavicle', 'L_Upperarm', 'L_Forearm', 'L_Hand', 'R_Clavicle', 'R_Upperarm', 'R_Forearm', 'R_Hand'])
  })

  it('anchors a tail to the pelvis', () => {
    const t = tail(s)
    expect(anchorMesh(t, J(s, 'Pelvis'))).toBe(true)
    for (let v = 0; v < t.count; v++) {
      expect(Array.from(t.joints.subarray(v * 4, v * 4 + 4))).toEqual([J(s, 'Pelvis'), 0, 0, 0])
      expect(Array.from(t.weights.subarray(v * 4, v * 4 + 4))).toEqual([1, 0, 0, 0])
    }
    expect(anchorMesh(t, J(s, 'Pelvis'))).toBe(false)
  })

  it('selects the skirt without bodice and cuff', () => {
    const outer = outerGarment(s)
    const region = skirtRegion(outer, s, 0.5, 0.05)
    // 14 of the 15 rings are below the top height, plus the cuff
    const sleeve = region.cls.filter((c) => c === 2).length
    expect(region.region + sleeve).toBe(14 * 24 + 8)
    expect(sleeve).toBeGreaterThanOrEqual(8)
    expect(region.bottomY).toBeCloseTo(0.22, 6)
    for (let v = 14 * 24; v < 15 * 24; v++) expect(region.cls[v]).toBe(0)
    for (let v = 15 * 24; v < 15 * 24 + 8; v++) expect(region.cls[v]).toBe(2)
    for (let v = 15 * 24 + 8; v < outer.count; v++) expect(region.cls[v]).toBe(0)
  })

  it('moves arm weights in the region to the hips', () => {
    const outer = outerGarment(s)
    const region = skirtRegion(outer, s, 0.5, 0.05)
    const before = outside(outer, region.cls)
    const arm = armJoints(s)
    moveArmWeightsToHips(outer, region, s, J(s, 'Hip'))
    for (let v = 0; v < outer.count; v++) {
      const joints = Array.from(outer.joints.subarray(v * 4, v * 4 + 4))
      const weights = Array.from(outer.weights.subarray(v * 4, v * 4 + 4))
      const sum = weights.reduce((a, b) => a + b, 0)
      expect(Math.abs(sum - 1)).toBeLessThan(1e-5)
      if (region.cls[v] === 1) for (let k = 0; k < 4; k++) if (weights[k]! > 0) expect(arm[joints[k]!]).toBe(false)
    }
    expect(outside(outer, region.cls)).toEqual(before)
  })

  it('binds the region to the four helpers', () => {
    const outer = outerGarment(s)
    const region = skirtRegion(outer, s, 0.5, 0.05)
    const legs = findLegs(s.names)!
    const helpers = [19, 20, 21, 22]
    const before = outside(outer, region.cls)
    reskinRegion(outer, region, helpers, skirtFrame(s, legs), 0.5)
    let onHelpers = 0
    for (let v = 0; v < outer.count; v++) {
      const joints = Array.from(outer.joints.subarray(v * 4, v * 4 + 4))
      const weights = Array.from(outer.weights.subarray(v * 4, v * 4 + 4))
      const helperWeight = weights.reduce((sum, w, k) => (helpers.includes(joints[k]!) ? sum + w : sum), 0)
      if (region.cls[v] !== 1) {
        expect(helperWeight).toBe(0)
        continue
      }
      if (helperWeight > 0.99) onHelpers++
      const y = outer.positions[v * 3 + 1]!
      if (y < 0.3) expect(helperWeight).toBeGreaterThan(0.99)
      if (y > 0.47) expect(helperWeight).toBeLessThan(0.5)
    }
    expect(onHelpers).toBeGreaterThan(100)
    expect(outside(outer, region.cls)).toEqual(before)
  })

  it('finds the helpers in FL, FR, BL, BR order', () => {
    expect(findSkirtHelpers([...skeleton().names, ...SKIRT_HELPER_NAMES])).toEqual([19, 20, 21, 22])
    expect(findSkirtHelpers([...skeleton().names, 'SkirtRoot_FL'])).toBeNull()
  })
})

describe('skirt helper drive', () => {
  const identity: Quat = [0, 0, 0, 1]
  const down: Vec3 = [0, -1, 0]
  const rest = skirtRestPose(identity, identity, [identity, identity], [[-0.06, 0.28, 0], [0.06, 0.28, 0]], [[-0.06, 0.16, 0], [0.06, 0.16, 0]])

  it('keeps the helpers at identity in the rest pose', () => {
    for (const q of skirtHelperRotations(rest, identity, identity, [identity, identity])) expect(q.map((x) => Math.round(x * 1e6) / 1e6)).toEqual([0, 0, 0, 1])
  })

  it('keeps the helpers hanging straight when the hips pitch', () => {
    const pitched = qFromAxisAngle([1, 0, 0], 0.5)
    const local = skirtHelperRotations(rest, identity, pitched, [identity, identity])
    for (const q of local) {
      const world = qRotateQuat(pitched, q)
      const hang = qRotate(world, down)
      expect(hang[1]).toBeLessThan(-0.99)
    }
  })

  it('turns the helpers with the hips yaw', () => {
    const yawed = qFromAxisAngle([0, 1, 0], 1.2)
    const local = skirtHelperRotations(rest, identity, yawed, [yawed, yawed])
    for (const q of local) {
      const world = qRotateQuat(yawed, q)
      const forward = qRotate(world, [0, 0, 1])
      expect(forward[0]).toBeCloseTo(Math.sin(1.2), 5)
      expect(forward[2]).toBeCloseTo(Math.cos(1.2), 5)
    }
  })

  it('tilts one front quarter when its thigh swings forward', () => {
    const swing = qFromAxisAngle([1, 0, 0], -0.6)
    const [fl, fr, bl, br] = skirtHelperRotations(rest, identity, identity, [swing, identity])
    const tiltOf = (q: Quat): number => Math.asin(Math.max(-1, Math.min(1, qRotate(q, down)[2]!)))
    expect(tiltOf(fl!)).toBeGreaterThan(0.2)
    expect(Math.abs(tiltOf(fr!))).toBeLessThan(1e-6)
    expect(Math.abs(tiltOf(bl!))).toBeLessThan(1e-6)
    expect(Math.abs(tiltOf(br!))).toBeLessThan(1e-6)
  })
})

/** hips world x helper local */
function qRotateQuat(a: Quat, b: Quat): Quat {
  return [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]]
}
