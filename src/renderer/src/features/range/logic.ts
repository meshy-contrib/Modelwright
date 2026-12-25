// 靶场 rules without WebGL: weapons, arena layout, hits, bots, health.

import type { LocalizedText } from '@shared/common'
import type { Vec3 } from '@shared/motion/math'
import { vCross, vUnit } from '@shared/motion/math'

export type WeaponId = 'pistol' | 'smg' | 'rifle' | 'shotgun' | 'sniper' | 'knife' | 'katana'
type WeaponKind = 'gun' | 'melee'

export interface WeaponSpec {
  id: WeaponId
  kind: WeaponKind
  label: LocalizedText
  /** Per pellet or swing. */
  damage: number
  /** Shots or swings a minute. */
  rate: number
  auto: boolean
  pellets: number
  /** Cone half-angle in degrees, standing and not aiming. */
  spread: number
  /** Degrees added by each quick consecutive shot. */
  kick: number
  /** Camera kick per shot, degrees. */
  recoil: number
  magazine: number
  reserve: number
  reloadMs: number
  /** Metres. */
  range: number
  /** Melee: half-angle of the swing, degrees. */
  arc: number
  /** Field of view factor while aiming (0.5 = twice as close). */
  zoom: number
  barrel: number
  body: [number, number, number]
  colour: number
}

export const WEAPONS: readonly WeaponSpec[] = [
  { id: 'pistol', kind: 'gun', label: { zh: '手枪', en: 'Pistol', ja: 'ハンドガン' }, damage: 25, rate: 300, auto: false, pellets: 1, spread: 1.2, kick: 1.1, recoil: 0.9, magazine: 12, reserve: 60, reloadMs: 1100, range: 60, arc: 0, zoom: 0.85, barrel: 0.16, body: [0.035, 0.11, 0.18], colour: 0x4a4f58 },
  { id: 'smg', kind: 'gun', label: { zh: '冲锋枪', en: 'SMG', ja: 'SMG' }, damage: 14, rate: 780, auto: true, pellets: 1, spread: 2.2, kick: 0.45, recoil: 0.35, magazine: 30, reserve: 120, reloadMs: 1500, range: 50, arc: 0, zoom: 0.8, barrel: 0.24, body: [0.045, 0.13, 0.34], colour: 0x3b3f47 },
  { id: 'rifle', kind: 'gun', label: { zh: '突击步枪', en: 'Assault rifle', ja: 'アサルトライフル' }, damage: 22, rate: 600, auto: true, pellets: 1, spread: 1.4, kick: 0.5, recoil: 0.55, magazine: 30, reserve: 150, reloadMs: 1800, range: 90, arc: 0, zoom: 0.7, barrel: 0.42, body: [0.05, 0.14, 0.46], colour: 0x5a5347 },
  { id: 'shotgun', kind: 'gun', label: { zh: '霰弹枪', en: 'Shotgun', ja: 'ショットガン' }, damage: 12, rate: 70, auto: false, pellets: 8, spread: 5.5, kick: 0.8, recoil: 2.2, magazine: 6, reserve: 36, reloadMs: 2400, range: 25, arc: 0, zoom: 0.9, barrel: 0.5, body: [0.05, 0.12, 0.5], colour: 0x6b4a2b },
  { id: 'sniper', kind: 'gun', label: { zh: '狙击步枪', en: 'Sniper rifle', ja: 'スナイパーライフル' }, damage: 100, rate: 45, auto: false, pellets: 1, spread: 0.15, kick: 0.6, recoil: 3, magazine: 5, reserve: 25, reloadMs: 2600, range: 200, arc: 0, zoom: 0.3, barrel: 0.7, body: [0.045, 0.14, 0.6], colour: 0x2f3a46 },
  { id: 'knife', kind: 'melee', label: { zh: '匕首', en: 'Knife', ja: 'ナイフ' }, damage: 35, rate: 150, auto: false, pellets: 1, spread: 0, kick: 0, recoil: 0, magazine: 0, reserve: 0, reloadMs: 0, range: 1.6, arc: 50, zoom: 1, barrel: 0.22, body: [0.01, 0.03, 0.22], colour: 0xb8c0c8 },
  { id: 'katana', kind: 'melee', label: { zh: '武士刀', en: 'Katana', ja: '日本刀' }, damage: 60, rate: 80, auto: false, pellets: 1, spread: 0, kick: 0, recoil: 0, magazine: 0, reserve: 0, reloadMs: 0, range: 2.4, arc: 70, zoom: 1, barrel: 0.75, body: [0.008, 0.03, 0.75], colour: 0xd8dde3 }
]
export const WEAPON_IDS: readonly WeaponId[] = WEAPONS.map((w) => w.id)

export function weaponSpec(id: WeaponId): WeaponSpec {
  return WEAPONS.find((w) => w.id === id)!
}

// ammunition and timing

export interface WeaponState {
  ammo: number
  reserve: number
  reloadingUntil: number | null
  nextShotAt: number
  /** Adds to the spread, decays over time. */
  heat: number
  cooledAt: number
}

export function newWeaponState(spec: WeaponSpec): WeaponState {
  return { ammo: spec.magazine, reserve: spec.reserve, reloadingUntil: null, nextShotAt: 0, heat: 0, cooledAt: 0 }
}

export function tickWeapon(spec: WeaponSpec, state: WeaponState, now: number): void {
  if (state.reloadingUntil !== null && now >= state.reloadingUntil) {
    const wanted = spec.magazine - state.ammo
    const taken = Math.min(wanted, state.reserve)
    state.ammo += taken
    state.reserve -= taken
    state.reloadingUntil = null
  }
  if (state.heat > 0 && now > state.cooledAt) state.heat = Math.max(0, state.heat - (now - state.cooledAt) / 1000)
  state.cooledAt = Math.max(state.cooledAt, now)
}

export function startReload(spec: WeaponSpec, state: WeaponState, now: number): boolean {
  if (spec.kind !== 'gun' || state.reloadingUntil !== null || state.ammo >= spec.magazine || state.reserve <= 0) return false
  state.reloadingUntil = now + spec.reloadMs
  return true
}

export type Trigger = 'press' | 'hold'

/** Number of shots that go out now. An empty magazine with reserve left starts a reload. */
export function tryFire(spec: WeaponSpec, state: WeaponState, now: number, trigger: Trigger): number {
  tickWeapon(spec, state, now)
  if (state.reloadingUntil !== null) return 0
  if (trigger === 'hold' && !spec.auto) return 0
  if (now < state.nextShotAt) return 0
  if (spec.kind === 'gun') {
    if (state.ammo <= 0) {
      startReload(spec, state, now)
      return 0
    }
    state.ammo -= 1
  }
  state.nextShotAt = now + 60_000 / spec.rate
  state.heat = Math.min(6, state.heat + 1)
  state.cooledAt = now
  return spec.kind === 'gun' ? spec.pellets : 1
}

export interface TriggerOutcome {
  pellets: number
  reloadStarted: boolean
}

export function pullTrigger(spec: WeaponSpec, state: WeaponState, now: number, trigger: Trigger): TriggerOutcome {
  tickWeapon(spec, state, now)
  const reloading = state.reloadingUntil !== null
  const pellets = tryFire(spec, state, now, trigger)
  return { pellets, reloadStarted: !reloading && state.reloadingUntil !== null }
}

export interface MouseButtons {
  aiming: boolean
  held: boolean
}

/** From the `buttons` mask: a second button pressed while another is held arrives as a pointermove. */
export function readButtons(wasHeld: boolean, buttons: number, live: boolean): MouseButtons {
  const left = (buttons & 1) !== 0
  const right = (buttons & 2) !== 0
  return { aiming: right, held: left && (wasHeld || live) }
}

export interface TriggerSources {
  mouse: boolean
  keys: readonly string[]
}

export const TRIGGER_FREE: TriggerSources = { mouse: false, keys: [] }

export function triggerHeld(sources: TriggerSources): boolean {
  return sources.mouse || sources.keys.length > 0
}

/** `source`: 'mouse' or a key code. `pressed`: no other source held the trigger before. */
export function moveTrigger(sources: TriggerSources, source: string, down: boolean): { sources: TriggerSources; pressed: boolean } {
  const wasHeld = triggerHeld(sources)
  let next: TriggerSources
  if (source === 'mouse') next = { mouse: down, keys: sources.keys }
  else if (down) next = sources.keys.includes(source) ? sources : { mouse: sources.mouse, keys: [...sources.keys, source] }
  else next = { mouse: sources.mouse, keys: sources.keys.filter((k) => k !== source) }
  return { sources: next, pressed: down && !wasHeld && triggerHeld(next) }
}

export const RELOAD_PACE = { min: 0.5, max: 2.5 } as const

/** Playback rate that ends the reload clip after `reloadMs`, within RELOAD_PACE; 1 when a duration is unknown. */
export function reloadPace(clipSeconds: number, reloadMs: number): number {
  if (!(clipSeconds > 0) || !(reloadMs > 0)) return 1
  return Math.min(RELOAD_PACE.max, Math.max(RELOAD_PACE.min, clipSeconds / (reloadMs / 1000)))
}

/** Cone half-angle in degrees: tighter when aiming, wider when moving and after quick shots. */
export function spreadDegrees(spec: WeaponSpec, state: WeaponState, moving: boolean, aiming: boolean): number {
  const base = spec.spread * (aiming ? 0.45 : 1) * (moving ? 1.6 : 1)
  return base + state.heat * spec.kick
}

/** Directions in a cone of `spreadDeg` half-angle; a single pellet without spread goes dead centre. `random` in [0, 1). */
export function pelletDirections(forward: Vec3, up: Vec3, spreadDeg: number, count: number, random: () => number): Vec3[] {
  const f = vUnit(forward) ?? [0, 0, -1]
  let right = vUnit(vCross(f, up))
  if (right === null) right = vUnit(vCross(f, [1, 0, 0])) ?? [1, 0, 0]
  const u = vUnit(vCross(right, f)) ?? [0, 1, 0]
  const out: Vec3[] = []
  const limit = (spreadDeg * Math.PI) / 180
  for (let i = 0; i < count; i++) {
    const centre = count === 1 && spreadDeg < 0.05
    const radius = centre ? 0 : limit * Math.sqrt(random())
    const angle = random() * Math.PI * 2
    const dx = Math.sin(radius) * Math.cos(angle)
    const dy = Math.sin(radius) * Math.sin(angle)
    const dz = Math.cos(radius)
    out.push(vUnit([f[0] * dz + right[0] * dx + u[0] * dy, f[1] * dz + right[1] * dx + u[1] * dy, f[2] * dz + right[2] * dx + u[2] * dy]) ?? f)
  }
  return out
}

// the arena and its targets

export type TargetKind = 'plate' | 'popup' | 'mover' | 'cell'

export interface TargetSpec {
  id: string
  kind: TargetKind
  /** Plate centre, or foot of the cell. */
  x: number
  y: number
  z: number
  /** Plate radius, or half width of the cell. */
  radius: number
  hp: number
  /** Factor on the ring score (10 / 8 / 5 / 2); a destroyed cell gives ten times this. */
  score: number
  respawnMs: number
  /** Movers: metres and rad/s. Popups: up for amplitude / speed seconds, down for 1.2 / speed. */
  amplitude: number
  speed: number
}

export interface RangeBox {
  x: number
  y: number
  z: number
  hw: number
  hh: number
  hd: number
  colour: number
  lit: boolean
}

export interface RangeLayout {
  radius: number
  start: [number, number]
  targets: TargetSpec[]
  boxes: RangeBox[]
  spawns: Array<[number, number]>
}

export function rangeLayout(): RangeLayout {
  const radius = 24
  const targets: TargetSpec[] = []
  const lanes = [-9, -6, -3, 0, 3, 6, 9]
  lanes.forEach((x, i) => {
    const distance = [10, 16, 22][i % 3]!
    targets.push({ id: `plate-${i}`, kind: 'plate', x, y: 1.5, z: -distance, radius: distance >= 22 ? 0.75 : 0.55, hp: 1, score: 1, respawnMs: 2200, amplitude: 0, speed: 0 })
  })
  for (let i = 0; i < 4; i++) targets.push({ id: `popup-${i}`, kind: 'popup', x: -10.5 + i * 7, y: 0, z: -13 - (i % 2) * 3, radius: 0.5, hp: 1, score: 2, respawnMs: 1500, amplitude: 2.2 + i * 0.35, speed: 1.6 + i * 0.2 })
  targets.push({ id: 'mover-0', kind: 'mover', x: -5, y: 2.2, z: -19, radius: 0.6, hp: 1, score: 3, respawnMs: 1800, amplitude: 5, speed: 0.6 })
  targets.push({ id: 'mover-1', kind: 'mover', x: 5, y: 1.2, z: -19, radius: 0.5, hp: 1, score: 4, respawnMs: 1800, amplitude: 6, speed: 1.1 })
  for (let i = 0; i < 4; i++) {
    const angle = Math.PI * 0.25 + (i * Math.PI) / 2
    targets.push({ id: `cell-${i}`, kind: 'cell', x: Math.cos(angle) * 8, y: 0, z: Math.sin(angle) * 8 - 4, radius: 0.4, hp: 40, score: 5, respawnMs: 5000, amplitude: 0, speed: 0 })
  }
  const boxes: RangeBox[] = [
    // pillars
    ...[[-12, -6], [12, -6], [-12, 8], [12, 8]].map(([x, z]) => ({ x: x!, y: 3, z: z!, hw: 0.7, hh: 3, hd: 0.7, colour: 0x1b2230, lit: true })),
    // low platforms
    { x: -6, y: 0.45, z: 1, hw: 2.2, hh: 0.45, hd: 1.2, colour: 0x222a38, lit: true },
    { x: 6, y: 0.45, z: 1, hw: 2.2, hh: 0.45, hd: 1.2, colour: 0x222a38, lit: true },
    { x: 0, y: 0.6, z: -7, hw: 3, hh: 0.6, hd: 0.8, colour: 0x222a38, lit: true },
    // crates
    { x: -3.5, y: 0.6, z: -3, hw: 0.6, hh: 0.6, hd: 0.6, colour: 0x3a3f4a, lit: false },
    { x: 4, y: 0.6, z: -4, hw: 0.6, hh: 0.6, hd: 0.6, colour: 0x3a3f4a, lit: false },
    { x: 4.6, y: 1.8, z: -4, hw: 0.5, hh: 0.6, hd: 0.5, colour: 0x454b57, lit: false }
  ]
  const spawns: Array<[number, number]> = []
  for (let i = 0; i < 8; i++) {
    const angle = (i / 8) * Math.PI * 2 + Math.PI / 8
    spawns.push([Math.cos(angle) * (radius - 2), Math.sin(angle) * (radius - 2)])
  }
  return { radius, start: [0, 7], targets, boxes, spawns }
}

export function targetPositionAt(spec: TargetSpec, t: number): Vec3 {
  if (spec.kind === 'mover') return [spec.x + Math.sin(t * spec.speed) * spec.amplitude, spec.y, spec.z]
  if (spec.kind === 'popup') {
    const cycle = spec.amplitude + 1.2
    const phase = ((t * spec.speed) % cycle + cycle) % cycle
    const up = phase < spec.amplitude
    // the board, 2.6 × radius high, stands on this point
    return [spec.x, up ? 1.2 : -1.4, spec.z]
  }
  return [spec.x, spec.y, spec.z]
}

export function popupIsUp(spec: TargetSpec, t: number): boolean {
  return spec.kind !== 'popup' || targetPositionAt(spec, t)[1] > 0.5
}

/** 10 / 8 / 5 / 2 for the quarters of the radius, 0 outside. */
export function ringScore(off: number, radius: number): number {
  if (off > radius) return 0
  const q = off / radius
  return q <= 0.25 ? 10 : q <= 0.5 ? 8 : q <= 0.75 ? 5 : 2
}

export interface DiscHit {
  point: Vec3
  distance: number
  off: number
}

/** Ray against a disc facing +Z; null on a miss. */
export function rayDisc(origin: Vec3, direction: Vec3, centre: Vec3, radius: number, maxDistance: number): DiscHit | null {
  const dz = direction[2]
  if (Math.abs(dz) < 1e-9) return null
  const distance = (centre[2] - origin[2]) / dz
  if (distance <= 0 || distance > maxDistance) return null
  const point: Vec3 = [origin[0] + direction[0] * distance, origin[1] + direction[1] * distance, centre[2]]
  const off = Math.hypot(point[0] - centre[0], point[1] - centre[1])
  return off <= radius ? { point, distance, off } : null
}

/** Entry distance into an axis-aligned box, or null. */
export function rayBox(origin: Vec3, direction: Vec3, box: { x: number; y: number; z: number; hw: number; hh: number; hd: number }, maxDistance: number): number | null {
  let tMin = 0
  let tMax = maxDistance
  const mins = [box.x - box.hw, box.y - box.hh, box.z - box.hd]
  const maxs = [box.x + box.hw, box.y + box.hh, box.z + box.hd]
  for (let axis = 0; axis < 3; axis++) {
    const d = direction[axis]!
    const o = origin[axis]!
    if (Math.abs(d) < 1e-9) {
      if (o < mins[axis]! || o > maxs[axis]!) return null
      continue
    }
    let t1 = (mins[axis]! - o) / d
    let t2 = (maxs[axis]! - o) / d
    if (t1 > t2) [t1, t2] = [t2, t1]
    tMin = Math.max(tMin, t1)
    tMax = Math.min(tMax, t2)
    if (tMin > tMax) return null
  }
  return tMin
}

/** Entry distance into a vertical cylinder standing on `centre`, caps included; 0 from inside, null on a miss. */
export function rayCylinder(origin: Vec3, direction: Vec3, centre: Vec3, radius: number, height: number, maxDistance: number): number | null {
  let entry = 0
  let exit = maxDistance
  const ox = origin[0] - centre[0]
  const oz = origin[2] - centre[2]
  const dx = direction[0]
  const dz = direction[2]
  const a = dx * dx + dz * dz
  const c = ox * ox + oz * oz - radius * radius
  if (a < 1e-12) {
    // vertical ray
    if (c > 0) return null
  } else {
    const b = 2 * (ox * dx + oz * dz)
    const disc = b * b - 4 * a * c
    if (disc < 0) return null
    const root = Math.sqrt(disc)
    entry = Math.max(entry, (-b - root) / (2 * a))
    exit = Math.min(exit, (-b + root) / (2 * a))
  }
  const oy = origin[1] - centre[1]
  const dy = direction[1]
  if (Math.abs(dy) < 1e-12) {
    // level ray
    if (oy < 0 || oy > height) return null
  } else {
    const t1 = -oy / dy
    const t2 = (height - oy) / dy
    entry = Math.max(entry, Math.min(t1, t2))
    exit = Math.min(exit, Math.max(t1, t2))
  }
  return entry <= exit ? entry : null
}

/** Distance to the rim wall (cylinder from the floor to `top`) for a ray from inside, null when it passes over. */
export function rayRimExit(origin: Vec3, direction: Vec3, radius: number, top: number, maxDistance: number): number | null {
  const dx = direction[0]
  const dz = direction[2]
  const a = dx * dx + dz * dz
  if (a < 1e-12) return null
  const b = 2 * (origin[0] * dx + origin[2] * dz)
  const c = origin[0] * origin[0] + origin[2] * origin[2] - radius * radius
  const disc = b * b - 4 * a * c
  if (disc < 0) return null
  const t = (-b + Math.sqrt(disc)) / (2 * a)
  if (!(t > 0) || t > maxDistance) return null
  const y = origin[1] + direction[1] * t
  return y >= 0 && y <= top ? t : null
}

/** Targets within `reach` metres and `arcDeg` of the facing (the model's +Z turned by `yaw`). */
export function swingHits(player: { x: number; z: number; yaw: number }, targets: ReadonlyArray<{ id: string; x: number; z: number; radius: number }>, reach: number, arcDeg: number): string[] {
  const fx = Math.sin(player.yaw)
  const fz = Math.cos(player.yaw)
  const cosArc = Math.cos((arcDeg * Math.PI) / 180)
  const out: string[] = []
  for (const target of targets) {
    const dx = target.x - player.x
    const dz = target.z - player.z
    const distance = Math.hypot(dx, dz)
    if (distance - target.radius > reach) continue
    if (distance < 1e-6) {
      out.push(target.id)
      continue
    }
    const cos = (dx * fx + dz * fz) / distance
    if (cos >= cosArc) out.push(target.id)
  }
  return out
}

// bots and the player

export const BOT = {
  hp: 60,
  speed: 1.6,
  radius: 0.45,
  height: 1.8,
  /** Distance to the player at which a bot swings. */
  reach: 1.4,
  damage: 8,
  swingMs: 1300,
  respawnMs: 7000,
  alive: 4,
  score: 25
} as const

export const PLAYER_HP = 100

export function stepBot(bot: { x: number; z: number }, player: { x: number; z: number }, dt: number, pushOut: (x: number, z: number) => [number, number]): { x: number; z: number; inReach: boolean } {
  const dx = player.x - bot.x
  const dz = player.z - bot.z
  const distance = Math.hypot(dx, dz)
  if (distance <= BOT.reach) return { x: bot.x, z: bot.z, inReach: true }
  const step = Math.min(BOT.speed * dt, distance - BOT.reach)
  const [x, z] = pushOut(bot.x + (dx / distance) * step, bot.z + (dz / distance) * step)
  return { x, z, inReach: Math.hypot(player.x - x, player.z - z) <= BOT.reach + 1e-6 }
}

export function clampToArena(x: number, z: number, radius: number, margin: number): [number, number] {
  const limit = radius - margin
  const d = Math.hypot(x, z)
  if (d <= limit) return [x, z]
  return [(x / d) * limit, (z / d) * limit]
}

// session score

export interface RangeScore {
  score: number
  shots: number
  hits: number
  downed: number
  kills: number
  bestRing: number
  /** Since the start or the last reset. */
  elapsedMs: number
  deaths: number
}

export function emptyScore(): RangeScore {
  return { score: 0, shots: 0, hits: 0, downed: 0, kills: 0, bestRing: 0, elapsedMs: 0, deaths: 0 }
}

export function accuracy(score: RangeScore): number {
  return score.shots === 0 ? 0 : score.hits / score.shots
}
