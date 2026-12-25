import * as THREE from 'three'
import type { Quat, Vec3 } from '@shared/motion/math'
import { CALF_NAMES, SKIRT_HELPER_NAME, SKIRT_HINGE, SKIRT_SECTOR_SUFFIXES, THIGH_NAMES, blendIntoHelpers, cleanBoneName, findLegs as findLegJoints, skirtHelperRotations, skirtRestPose } from '@shared/mesh/skirtFix'
import type { SkirtRestPose } from '@shared/mesh/skirtFix'

/**
 * - `auto`: drives the four helper joints of a 权重整理 file, other files stay as loaded
 * - `legacy`: detects the skirt in the mesh and re-skins it (diagnosis)
 * - `off`: nothing attached, baked helpers stay at rest
 */
export type SkirtPolicy = 'auto' | 'off' | 'legacy'

// Same algorithm and constants as the Unity plugin (SkirtStabiliser.cs, ClothUpright.cs). Rigging services weight a
// skirt's hem to the thighs, so it flips up in a run cycle. The skirt moves to helper bones that follow the hips'
// position and yaw.

/** In calf radii: thigh vertices this far from the leg skeleton mean a dress without legs under it. */
const HOLLOW_MIN_DISTANCE = 1.5
const HEIGHT_CAP = 0.05
const FALLBACK_CALF_RADIUS = 0.1
const BINS = 80
const PEAK_SHARE = 0.02
const SECOND_MODE = 1.5
const MIN_SKIRT_VERTICES = 150
const MIN_SKIRT_SHARE = 0.01
const SECTORS = 12
const MIN_SECTORS = 8
const MIN_SECTOR_SHARE = 0.005

const SPINE = /^(?:spine|spine[_ .]?0?1)$/i
const loose = (names: string): RegExp => new RegExp(`^(?:(?:l|r|left|right)[_ .]?)?(?:${names})(?:twist)?\\d*(?:[_ .]?(?:l|r|left|right))?$`, 'i')
const ANY_THIGH = loose(THIGH_NAMES)
const ANY_CALF = loose(CALF_NAMES)
const ANY_FOOT = loose('foot|ankle|toe|toes|toebase|ball')

interface Legs {
  hips: THREE.Bone
  spine: THREE.Bone | null
  thighL: THREE.Bone
  thighR: THREE.Bone
  calfL: THREE.Bone
  calfR: THREE.Bone
  footL: THREE.Bone | null
  footR: THREE.Bone | null
}

function findLegs(root: THREE.Object3D): Legs | null {
  const bones: THREE.Bone[] = []
  root.traverse((o) => {
    if ((o as THREE.Bone).isBone) bones.push(o as THREE.Bone)
  })
  const found = findLegJoints(bones.map((b) => b.name))
  if (found === null) return null
  return {
    hips: bones[found.hips]!,
    spine: bones.find((b) => SPINE.test(cleanBoneName(b.name))) ?? null,
    thighL: bones[found.thighL]!,
    thighR: bones[found.thighR]!,
    calfL: bones[found.calfL]!,
    calfR: bones[found.calfR]!,
    footL: bones[found.footL] ?? null,
    footR: bones[found.footR] ?? null
  }
}

function under(bone: THREE.Object3D, ancestor: THREE.Object3D | null): boolean {
  if (!ancestor) return false
  for (let o: THREE.Object3D | null = bone; o; o = o.parent) if (o === ancestor) return true
  return false
}

/** 0 = other bone or foot, 1 = hips / lower spine, 2 = thigh (with twist bones), 3 = calf */
function classOf(bone: THREE.Object3D | undefined, legs: Legs): number {
  if (!bone) return 0
  if (under(bone, legs.footL) || under(bone, legs.footR)) return 0
  if (under(bone, legs.calfL) || under(bone, legs.calfR)) return 3
  if (under(bone, legs.thighL) || under(bone, legs.thighR)) return 2
  if (bone === legs.hips || bone === legs.spine) return 1
  const name = cleanBoneName(bone.name)
  if (ANY_FOOT.test(name)) return 0
  if (ANY_CALF.test(name)) return 3
  if (ANY_THIGH.test(name)) return 2
  return 0
}

interface Target {
  mesh: THREE.SkinnedMesh
  hips: number
  cls: Uint8Array
  /** To the leg skeleton, in leg lengths. */
  dist: Float32Array
  /** Above the hips joint, in leg lengths. */
  height: Float32Array
  /** Bind space */
  positions: Float32Array
  centre: THREE.Vector3
  lateral: THREE.Vector3
  forward: THREE.Vector3
  examined: number
  far: number
}

const _p = new THREE.Vector3()
const _a = new THREE.Vector3()
const _ab = new THREE.Vector3()
const _m = new THREE.Matrix4()

function distanceToSegment(p: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3): number {
  _ab.subVectors(b, a)
  const len2 = _ab.lengthSq()
  if (len2 < 1e-12) return p.distanceTo(a)
  const u = THREE.MathUtils.clamp(_a.subVectors(p, a).dot(_ab) / len2, 0, 1)
  return p.distanceTo(_a.copy(a).addScaledVector(_ab, u))
}

function dominant(skinIndex: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, skinWeight: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, v: number): number {
  let best = skinWeight.getX(v)
  let index = skinIndex.getX(v)
  for (let k = 1; k < 4; k++) {
    const w = skinWeight.getComponent(v, k)
    if (w > best) {
      best = w
      index = skinIndex.getComponent(v, k)
    }
  }
  return index
}

function measure(mesh: THREE.SkinnedMesh, legs: Legs): Target | null {
  const skeleton = mesh.skeleton
  const bones = skeleton.bones
  const indexOf = (bone: THREE.Bone | null): number => (bone ? bones.indexOf(bone) : -1)
  const hips = indexOf(legs.hips)
  const thighL = indexOf(legs.thighL)
  const thighR = indexOf(legs.thighR)
  const calfL = indexOf(legs.calfL)
  const calfR = indexOf(legs.calfR)
  const footL = indexOf(legs.footL)
  const footR = indexOf(legs.footR)
  if (hips < 0 || thighL < 0 || thighR < 0 || calfL < 0 || calfR < 0) return null
  const position = mesh.geometry.attributes.position
  const skinIndex = mesh.geometry.attributes.skinIndex
  const skinWeight = mesh.geometry.attributes.skinWeight
  if (!position || !skinIndex || !skinWeight || position.count === 0) return null

  const bindPos = skeleton.boneInverses.map((inv) => new THREE.Vector3().setFromMatrixPosition(_m.copy(inv).invert()))
  const at = (i: number): THREE.Vector3 => bindPos[i] ?? new THREE.Vector3()
  const pHips = at(hips)
  const pThighL = at(thighL)
  const pThighR = at(thighR)
  const pCalfL = at(calfL)
  const pCalfR = at(calfR)
  const pFootL = footL >= 0 ? at(footL) : pCalfL.clone().add(pCalfL.clone().sub(pThighL).multiplyScalar(0.8))
  const pFootR = footR >= 0 ? at(footR) : pCalfR.clone().add(pCalfR.clone().sub(pThighR).multiplyScalar(0.8))
  const legLen = 0.5 * (pThighL.distanceTo(pCalfL) + pCalfL.distanceTo(pFootL) + pThighR.distanceTo(pCalfR) + pCalfR.distanceTo(pFootR))
  if (legLen < 1e-6) return null
  const up = pThighL.clone().add(pThighR).multiplyScalar(0.5).sub(pFootL.clone().add(pFootR).multiplyScalar(0.5))
  if (up.lengthSq() < 1e-12) return null
  up.normalize()
  const lateral = pThighR.clone().sub(pThighL)
  lateral.addScaledVector(up, -lateral.dot(up))
  if (lateral.lengthSq() < 1e-12) lateral.crossVectors(up, Math.abs(up.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1))
  lateral.normalize()
  const forward = new THREE.Vector3().crossVectors(up, lateral)
  const segA = [pHips, pHips, pThighL, pThighR, pCalfL, pCalfR]
  const segB = [pThighL, pThighR, pCalfL, pCalfR, pFootL, pFootR]
  const boneClass = bones.map((b) => classOf(b, legs))

  const n = position.count
  const target: Target = {
    mesh,
    hips,
    cls: new Uint8Array(n),
    dist: new Float32Array(n),
    height: new Float32Array(n),
    positions: new Float32Array(n * 3),
    centre: pThighL.clone().add(pThighR).multiplyScalar(0.5),
    lateral,
    forward,
    examined: 0,
    far: 0
  }
  for (let v = 0; v < n; v++) {
    _p.fromBufferAttribute(position, v).applyMatrix4(mesh.bindMatrix)
    target.positions[v * 3] = _p.x
    target.positions[v * 3 + 1] = _p.y
    target.positions[v * 3 + 2] = _p.z
    const c = boneClass[dominant(skinIndex, skinWeight, v)] ?? 0
    if (c === 0) continue
    const h = _a.subVectors(_p, pHips).dot(up) / legLen
    if (h > HEIGHT_CAP) continue
    let d = Infinity
    for (let s = 0; s < segA.length; s++) {
      const a = segA[s]
      const b = segB[s]
      if (!a || !b) continue
      const ds = distanceToSegment(_p, a, b)
      if (ds < d) d = ds
    }
    target.cls[v] = c
    target.dist[v] = d / legLen
    target.height[v] = h
    target.examined++
  }
  return target.examined > 0 ? target : null
}

function median(values: number[]): number {
  values.sort((a, b) => a - b)
  return values[values.length >> 1] ?? 0
}

interface Detection {
  threshold: number
  top: number
  bottom: number
}

function detect(targets: Target[]): Detection | null {
  const calf: number[] = []
  const thigh: number[] = []
  let total = 0
  for (const t of targets) {
    total += t.cls.length
    for (let v = 0; v < t.cls.length; v++) {
      const c = t.cls[v]
      if (c === 3) calf.push(t.dist[v] ?? 0)
      else if (c === 2) thigh.push(t.dist[v] ?? 0)
    }
  }
  if (thigh.length < 50) return null
  let calfRadius = calf.length >= 30 ? median(calf) : FALLBACK_CALF_RADIUS
  if (calfRadius < 1e-4) calfRadius = FALLBACK_CALF_RADIUS
  const binW = calfRadius / 4
  const bins = new Float64Array(BINS)
  for (const d of thigh) {
    const b = THREE.MathUtils.clamp(Math.floor(d / binW), 0, BINS - 1)
    bins[b] = (bins[b] ?? 0) + 1
  }
  const at = (b: number): number => bins[b] ?? 0
  // skin: first peak with enough vertices. Skirt: a second mode after the first dip.
  const level = Math.max(10, PEAK_SHARE * thigh.length)
  let peak = -1
  for (let b = 1; b < BINS - 1; b++) {
    if (at(b) >= level && at(b) >= at(b - 1) && at(b) >= at(b + 1)) {
      peak = b
      break
    }
  }
  if (peak < 0) return null
  let valley = -1
  for (let b = peak + 1; b < BINS - 1; b++) {
    if (at(b) <= at(b + 1)) {
      valley = b
      break
    }
  }
  let second = 0
  if (valley >= 0) for (let b = valley + 1; b < BINS; b++) if (at(b) > second) second = at(b)
  let threshold: number
  if (valley >= 0 && second >= Math.max(level, SECOND_MODE * at(valley))) {
    threshold = (valley + 0.5) * binW
  } else if (calf.length < 30 && median(thigh.slice()) >= HOLLOW_MIN_DISTANCE * calfRadius) {
    // hollow dress: every thigh vertex is far from the skeleton, there is no skin peak
    threshold = 0.5 * median(thigh.slice())
  } else {
    return null
  }

  let far = 0
  const sectors = new Float64Array(SECTORS)
  let top = -Infinity
  let bottom = Infinity
  for (const t of targets) {
    t.far = 0
    for (let v = 0; v < t.cls.length; v++) {
      if (t.cls[v] === 0 || (t.dist[v] ?? 0) <= threshold) continue
      t.far++
      _p.set(t.positions[v * 3] ?? 0, t.positions[v * 3 + 1] ?? 0, t.positions[v * 3 + 2] ?? 0).sub(t.centre)
      const angle = Math.atan2(_p.dot(t.forward), _p.dot(t.lateral))
      const s = THREE.MathUtils.clamp(Math.floor(((angle + Math.PI) / (2 * Math.PI)) * SECTORS), 0, SECTORS - 1)
      sectors[s] = (sectors[s] ?? 0) + 1
      const h = t.height[v] ?? 0
      if (h > top) top = h
      if (h < bottom) bottom = h
    }
    far += t.far
  }
  if (far < Math.max(MIN_SKIRT_VERTICES, Math.round(MIN_SKIRT_SHARE * total))) return null
  const sectorLevel = Math.max(3, MIN_SECTOR_SHARE * far)
  let occupied = 0
  for (let s = 0; s < SECTORS; s++) if ((sectors[s] ?? 0) >= sectorLevel) occupied++
  if (occupied < MIN_SECTORS) return null
  return { threshold, top, bottom }
}

function collectTargets(root: THREE.Object3D, legs: Legs): Target[] {
  const targets: Target[] = []
  root.traverse((o) => {
    const mesh = o as THREE.SkinnedMesh
    if (!mesh.isSkinnedMesh || !mesh.skeleton) return
    const t = measure(mesh, legs)
    if (t) targets.push(t)
  })
  return targets
}

function reskin(t: Target, helpers: readonly THREE.Bone[], d: Detection): void {
  const mesh = t.mesh
  const skeleton = mesh.skeleton
  const first = skeleton.bones.length
  const geometry = mesh.geometry
  let skinIndex = geometry.attributes.skinIndex
  const skinWeight = geometry.attributes.skinWeight
  if (!skinIndex || !skinWeight) return
  if (first + 3 > 255 && skinIndex.array instanceof Uint8Array) {
    // byte indices are too small for the helpers
    const wide = new THREE.BufferAttribute(Uint16Array.from(skinIndex.array), skinIndex.itemSize)
    geometry.setAttribute('skinIndex', wide)
    skinIndex = wide
  }
  const span = (d.top - d.bottom) * SKIRT_HINGE
  const joints = [0, 0, 0, 0]
  const weights = [0, 0, 0, 0]
  const helperIndices = [first, first + 1, first + 2, first + 3]
  const lateral = t.lateral.toArray()
  const forward = t.forward.toArray()
  for (let v = 0; v < t.cls.length; v++) {
    if (t.cls[v] === 0 || (t.dist[v] ?? 0) <= d.threshold) continue
    const blend = span > 1e-6 ? THREE.MathUtils.clamp((d.top - (t.height[v] ?? 0)) / span, 0, 1) : 1
    _p.set(t.positions[v * 3] ?? 0, t.positions[v * 3 + 1] ?? 0, t.positions[v * 3 + 2] ?? 0).sub(t.centre)
    for (let k = 0; k < 4; k++) {
      joints[k] = skinIndex.getComponent(v, k)
      weights[k] = skinWeight.getComponent(v, k)
    }
    blendIntoHelpers(joints, weights, 0, helperIndices, blend, _p.toArray(), lateral, forward)
    skinIndex.setXYZW(v, joints[0]!, joints[1]!, joints[2]!, joints[3]!)
    skinWeight.setXYZW(v, weights[0]!, weights[1]!, weights[2]!, weights[3]!)
  }
  skinIndex.needsUpdate = true
  skinWeight.needsUpdate = true
  const hipsInverse = skeleton.boneInverses[t.hips]
  const inverses = skeleton.boneInverses.map((m) => m.clone())
  for (let s = 0; s < 4; s++) inverses.push(hipsInverse ? hipsInverse.clone() : new THREE.Matrix4())
  mesh.bind(new THREE.Skeleton([...skeleton.bones, ...helpers], inverses), mesh.bindMatrix)
}

const _q = new THREE.Quaternion()
const _v = new THREE.Vector3()

export class SkirtUpright {
  private readonly skeletons: THREE.Skeleton[]
  private readonly rest: SkirtRestPose
  private readonly thighs: THREE.Bone[]

  private constructor(
    private readonly reference: THREE.Object3D,
    private readonly hips: THREE.Bone,
    private readonly helpers: readonly THREE.Bone[],
    legs: Legs,
    skeletons: THREE.Skeleton[]
  ) {
    this.skeletons = skeletons
    reference.updateWorldMatrix(true, true)
    this.thighs = [legs.thighL, legs.thighR]
    const calves = [legs.calfL, legs.calfR]
    const q = (o: THREE.Object3D): Quat => o.getWorldQuaternion(_q).toArray() as Quat
    const p = (o: THREE.Object3D): Vec3 => o.getWorldPosition(_v).toArray() as Vec3
    this.rest = skirtRestPose(
      q(reference),
      q(hips),
      this.thighs.map(q),
      this.thighs.map(p),
      calves.map(p)
    )
  }

  private static bakedHelpers(legs: Legs): THREE.Bone[] | null {
    const out: THREE.Bone[] = []
    for (const suffix of SKIRT_SECTOR_SUFFIXES) {
      const name = SKIRT_HELPER_NAME + suffix
      const helper = legs.hips.children.find((c): c is THREE.Bone => (c as THREE.Bone).isBone && c.name === name) ?? null
      if (helper === null) return null
      out.push(helper)
    }
    return out
  }

  /** Call on the rest pose, before any clip has played. null = nothing to do */
  static attach(root: THREE.Object3D, policy: SkirtPolicy = 'auto'): SkirtUpright | null {
    const legs = policy === 'off' ? null : findLegs(root)
    if (legs === null) return null
    const baked = SkirtUpright.bakedHelpers(legs)
    if (baked !== null) return new SkirtUpright(root, legs.hips, baked, legs, [])
    if (policy !== 'legacy') return null
    const targets = collectTargets(root, legs)
    if (targets.length === 0) return null
    const d = detect(targets)
    if (!d) return null
    const helpers = SKIRT_SECTOR_SUFFIXES.map((suffix) => {
      const name = SKIRT_HELPER_NAME + suffix
      let helper = legs.hips.children.find((c): c is THREE.Bone => (c as THREE.Bone).isBone && c.name === name) ?? null
      if (!helper) {
        helper = new THREE.Bone()
        helper.name = name
        legs.hips.add(helper)
        helper.updateMatrixWorld(true)
      }
      return helper
    })
    const skeletons: THREE.Skeleton[] = []
    for (const t of targets) {
      if (t.far === 0) continue
      reskin(t, helpers, d)
      skeletons.push(t.mesh.skeleton)
    }
    return new SkirtUpright(root, legs.hips, helpers, legs, skeletons)
  }

  update(): void {
    const q = (o: THREE.Object3D): Quat => o.getWorldQuaternion(_q).toArray() as Quat
    const rotations = skirtHelperRotations(this.rest, q(this.reference), q(this.hips), this.thighs.map(q))
    for (let s = 0; s < this.helpers.length; s++) {
      const helper = this.helpers[s]
      const rotation = rotations[s]
      if (!helper || !rotation) continue
      helper.quaternion.fromArray(rotation)
      helper.updateMatrixWorld(true)
    }
  }

  get helperBones(): readonly THREE.Bone[] {
    return this.helpers
  }

  dispose(): void {
    for (const s of this.skeletons) s.dispose()
    this.skeletons.length = 0
  }
}

export function bakeSkirtHelperTracks(root: THREE.Object3D, clips: readonly THREE.AnimationClip[]): THREE.AnimationClip[] {
  const skirt = SkirtUpright.attach(root)
  if (skirt === null) return [...clips]
  const helpers = skirt.helperBones
  const mixer = new THREE.AnimationMixer(root)
  const out: THREE.AnimationClip[] = []
  try {
    for (const clip of clips) {
      const existing = new Set(clip.tracks.map((t) => t.name))
      const times = new Set<number>()
      for (const t of clip.tracks) for (const time of t.times) times.add(time)
      const keys = [...times].sort((a, b) => a - b)
      // glTF forbids a second track on the same channel
      const free = helpers.map((h) => !existing.has(`${h.uuid}.quaternion`) && !existing.has(`${h.name}.quaternion`))
      if (keys.length === 0 || free.every((f) => !f)) {
        out.push(clip)
        continue
      }
      const values = helpers.map(() => new Float32Array(keys.length * 4))
      const action = mixer.clipAction(clip)
      // LoopOnce: a repeating action wraps time == duration to the first frame
      action.setLoop(THREE.LoopOnce, 1)
      action.clampWhenFinished = true
      action.play()
      for (let k = 0; k < keys.length; k++) {
        mixer.setTime(keys[k]!)
        root.updateMatrixWorld(true)
        skirt.update()
        for (let s = 0; s < helpers.length; s++) helpers[s]!.quaternion.toArray(values[s]!, k * 4)
      }
      action.stop()
      mixer.uncacheClip(clip)
      const added = helpers.flatMap((h, s) => (free[s] ? [new THREE.QuaternionKeyframeTrack(`${h.uuid}.quaternion`, keys, Array.from(values[s]!))] : []))
      const baked = new THREE.AnimationClip(clip.name, clip.duration, [...clip.tracks, ...added])
      baked.userData = { ...clip.userData }
      out.push(baked)
    }
  } finally {
    mixer.stopAllAction()
    mixer.uncacheRoot(root)
    skirt.update()
    skirt.dispose()
  }
  return out
}
