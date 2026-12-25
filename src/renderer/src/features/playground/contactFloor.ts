// Keeps the feet above the floor while two grounded loops cross-fade (blended joint angles can reach lower than both).
// Each loop is sampled for the lowest height of a few hundred sole points. During a blend the model's holder is lifted
// until no point is below the lowest of the mix.
import * as THREE from 'three'
import type { RigGraph } from '@shared/motion/rigGraph'
import type { Evaluated } from './clipPlayer'

/** Share of the character's height. */
export const MAX_LIFT_SHARE = 0.03
/** Share of the height per second (0.53 m/s on a 1.75 m character). */
export const LIFT_SPEED_SHARE = 0.3
/** Limit for lift and pelvis together when both go the same way, share of the height per second. */
export const BODY_SPEED_SHARE = 0.6
const FLOOR_SAMPLES = 60
/** Cube size of the sole band, share of the height (7 mm at 1.75 m). One point per cube. */
const SOLE_GRID_SHARE = 0.004
const MAX_POINTS_PER_FOOT = 400
/** Bottom of the foot at rest, share of the height. */
const SOLE_BAND_SHARE = 0.012
const IN_MIX = 1e-4

export function floorClips(standing: ReadonlyArray<string | undefined>, locomotion: ReadonlyArray<string | undefined>, declared: (name: string) => boolean): Set<string> {
  const out = new Set<string>()
  for (const name of standing) if (name !== undefined) out.add(name)
  for (const name of locomotion) if (name !== undefined && declared(name)) out.add(name)
  return out
}

export interface SolePoint {
  mesh: THREE.SkinnedMesh
  index: number
}

/**
 * Per foot, the lowest vertex at rest in each cube of the sole band, from vertices at least half bound to foot or toes.
 * Empty when either foot has none.
 */
export function solePoints(root: THREE.Object3D, frame: THREE.Object3D, graph: RigGraph | null, bones: readonly THREE.Object3D[] | null, height: number): SolePoint[] {
  if (graph === null || bones === null) return []
  const side = new Map<THREE.Object3D, 'L' | 'R'>()
  for (const joint of graph.joints) {
    if ((joint.role !== 'foot' && joint.role !== 'toes') || (joint.side !== 'L' && joint.side !== 'R')) continue
    const bone = bones[joint.index]
    if (bone !== undefined) side.set(bone, joint.side)
  }
  if (side.size === 0) return []
  frame.updateMatrixWorld(true)
  const inverse = new THREE.Matrix4().copy(frame.matrixWorld).invert()
  const found: Record<'L' | 'R', Array<{ point: SolePoint; at: THREE.Vector3 }>> = { L: [], R: [] }
  const v = new THREE.Vector3()
  root.traverse((object) => {
    const mesh = object as THREE.SkinnedMesh
    if (!mesh.isSkinnedMesh || !mesh.visible) return
    const index = mesh.geometry.getAttribute('skinIndex')
    const weight = mesh.geometry.getAttribute('skinWeight')
    if (index === undefined || weight === undefined) return
    for (let i = 0; i < index.count; i++) {
      const sums = { L: 0, R: 0 }
      for (let k = 0; k < index.itemSize; k++) {
        const s = side.get(mesh.skeleton.bones[index.getComponent(i, k)]!)
        if (s !== undefined) sums[s] += weight.getComponent(i, k)
      }
      const s = sums.L >= 0.5 ? 'L' : sums.R >= 0.5 ? 'R' : null
      if (s === null) continue
      mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld).applyMatrix4(inverse)
      found[s].push({ point: { mesh, index: i }, at: v.clone() })
    }
  })
  if (found.L.length === 0 || found.R.length === 0) return []
  const out: SolePoint[] = []
  for (const s of ['L', 'R'] as const) {
    const all = found[s]
    // spreading 100k+ vertices into Math.min throws a RangeError
    let low = Infinity
    for (const p of all) if (p.at.y < low) low = p.at.y
    const band = all.filter((p) => p.at.y <= low + SOLE_BAND_SHARE * height)
    let cell = SOLE_GRID_SHARE * height
    let cubes = new Map<string, { point: SolePoint; at: THREE.Vector3 }>()
    for (let pass = 0; pass < 12; pass++) {
      cubes = new Map()
      for (const p of band) {
        const key = `${Math.floor(p.at.x / cell)},${Math.floor(p.at.y / cell)},${Math.floor(p.at.z / cell)}`
        const had = cubes.get(key)
        if (had === undefined || p.at.y < had.at.y) cubes.set(key, p)
      }
      if (cubes.size <= MAX_POINTS_PER_FOOT) break
      cell *= Math.sqrt(cubes.size / MAX_POINTS_PER_FOOT) * 1.05
    }
    for (const p of cubes.values()) out.push(p.point)
  }
  return out
}

export class ContactFloor {
  /** By clip name: lowest height of each sole point over the cycle (player frame, metres). */
  private readonly floors = new Map<string, number[]>()
  private readonly scratch = new THREE.Vector3()
  private readonly inverse = new THREE.Matrix4()
  private last = 0
  private rawPelvis = Number.NaN

  constructor(
    private readonly points: readonly SolePoint[],
    /** The player: its local y is metres above the ground. */
    private readonly frame: THREE.Object3D,
    private readonly holder: THREE.Object3D,
    private readonly maxLift: number,
    private readonly maxSpeed: number,
    private readonly pelvis: THREE.Object3D | null,
    private readonly bodySpeed: number
  ) {}

  reset(): void {
    this.last = 0
    this.rawPelvis = Number.NaN
    this.holder.position.y = 0
  }

  sample(root: THREE.Object3D, clips: readonly THREE.AnimationClip[]): void {
    const liftBefore = this.holder.position.y
    this.holder.position.y = 0
    const mixer = new THREE.AnimationMixer(root)
    try {
      for (const clip of clips) {
        if (!(clip.duration > 0)) continue
        const action = mixer.clipAction(clip)
        action.setLoop(THREE.LoopRepeat, Infinity)
        action.play()
        const floor = this.points.map(() => Infinity)
        for (let i = 0; i < FLOOR_SAMPLES; i++) {
          mixer.setTime((i / FLOOR_SAMPLES) * clip.duration)
          this.heights(floor, true)
        }
        action.stop()
        if (floor.every((h) => Number.isFinite(h))) this.floors.set(clip.name, floor)
      }
    } finally {
      mixer.stopAllAction()
      mixer.uncacheRoot(root)
      this.holder.position.y = liftBefore
    }
  }

  update(evaluated: Evaluated, grounded: boolean, dt: number): void {
    let lift = 0
    // read the pose without the lift
    this.holder.position.y = 0
    const mix = evaluated.base.filter((entry) => entry.share > IN_MIX)
    if (grounded && mix.length >= 2) {
      const floors = mix.map((entry) => this.floors.get(entry.name))
      if (floors.every((floor) => floor !== undefined)) {
        const now = this.points.map(() => Infinity)
        this.heights(now, false)
        for (let i = 0; i < this.points.length; i++) {
          let allowed = Infinity
          for (const floor of floors) allowed = Math.min(allowed, floor![i]!)
          lift = Math.max(lift, allowed - now[i]!)
        }
        lift = Math.min(Math.max(0, lift), this.maxLift)
      }
    }
    const step = this.maxSpeed * Math.max(0, dt)
    lift = Math.min(this.last + step, Math.max(this.last - step, lift))
    if (this.pelvis !== null) {
      this.frame.updateWorldMatrix(true, false)
      this.inverse.copy(this.frame.matrixWorld).invert()
      const raw = this.pelvis.getWorldPosition(this.scratch).applyMatrix4(this.inverse).y
      const pose = Number.isNaN(this.rawPelvis) ? 0 : raw - this.rawPelvis
      this.rawPelvis = raw
      // shared budget when lift and pelvis move the same way
      const budget = this.bodySpeed * Math.max(0, dt)
      let move = lift - this.last
      if (move * pose > 0 && Math.abs(move + pose) > budget) move = Math.sign(move) * Math.max(0, budget - Math.abs(pose))
      lift = this.last + move
    }
    this.holder.position.y = lift
    this.last = lift
  }

  private heights(into: number[], keepLowest: boolean): void {
    this.frame.updateMatrixWorld(true)
    this.inverse.copy(this.frame.matrixWorld).invert()
    for (let i = 0; i < this.points.length; i++) {
      const { mesh, index } = this.points[i]!
      const y = mesh.getVertexPosition(index, this.scratch).applyMatrix4(mesh.matrixWorld).applyMatrix4(this.inverse).y
      into[i] = keepLowest ? Math.min(into[i]!, y) : y
    }
  }
}
