import { describe, expect, it } from 'vitest'
import {
  BOT,
  WEAPONS,
  WEAPON_IDS,
  accuracy,
  clampToArena,
  emptyScore,
  newWeaponState,
  pelletDirections,
  popupIsUp,
  rangeLayout,
  rayBox,
  rayCylinder,
  rayDisc,
  ringScore,
  spreadDegrees,
  startReload,
  stepBot,
  swingHits,
  targetPositionAt,
  tickWeapon,
  tryFire,
  weaponSpec
} from '../../../src/renderer/src/features/range/logic'
import { RELOAD_PACE, TRIGGER_FREE, moveTrigger, pullTrigger, readButtons, reloadPace, triggerHeld } from '../../../src/renderer/src/features/range/logic'

describe('weapons', () => {
  it('lists five guns and two blades with valid values', () => {
    expect(WEAPON_IDS).toEqual(['pistol', 'smg', 'rifle', 'shotgun', 'sniper', 'knife', 'katana'])
    expect(WEAPONS.filter((w) => w.kind === 'gun')).toHaveLength(5)
    expect(WEAPONS.filter((w) => w.kind === 'melee')).toHaveLength(2)
    for (const w of WEAPONS) {
      expect(w.rate).toBeGreaterThan(0)
      expect(w.range).toBeGreaterThan(0)
      if (w.kind === 'gun') expect(w.magazine).toBeGreaterThan(0)
      else expect(w.arc).toBeGreaterThan(0)
    }
    expect(weaponSpec('shotgun').pellets).toBe(8)
  })

  it('fires semi-automatics per press and automatics while held', () => {
    const pistol = weaponSpec('pistol')
    const state = newWeaponState(pistol)
    expect(tryFire(pistol, state, 1000, 'press')).toBe(1)
    expect(state.ammo).toBe(11)
    expect(tryFire(pistol, state, 1010, 'press')).toBe(0) // 300 a minute = one per 200 ms
    expect(tryFire(pistol, state, 1250, 'hold')).toBe(0)
    expect(tryFire(pistol, state, 1250, 'press')).toBe(1)
    const smg = weaponSpec('smg')
    const auto = newWeaponState(smg)
    let shots = 0
    for (let t = 0; t <= 1000; t += 16) shots += tryFire(smg, auto, t, 'hold')
    expect(shots).toBeGreaterThanOrEqual(12)
    expect(shots).toBeLessThanOrEqual(14)
    expect(auto.ammo).toBe(30 - shots)
  })

  it('reloads an empty magazine from the reserve', () => {
    const pistol = weaponSpec('pistol')
    const state = newWeaponState(pistol)
    state.ammo = 1
    expect(tryFire(pistol, state, 0, 'press')).toBe(1)
    expect(state.ammo).toBe(0)
    expect(tryFire(pistol, state, 500, 'press')).toBe(0)
    expect(state.reloadingUntil).toBe(500 + pistol.reloadMs)
    expect(tryFire(pistol, state, 1000, 'press')).toBe(0)
    tickWeapon(pistol, state, 500 + pistol.reloadMs)
    expect(state.ammo).toBe(12)
    expect(state.reserve).toBe(60 - 12)
    expect(state.reloadingUntil).toBeNull()
    state.ammo = 10
    expect(startReload(pistol, state, 5000)).toBe(true)
    tickWeapon(pistol, state, 5000 + pistol.reloadMs)
    expect(state.ammo).toBe(12)
    expect(state.reserve).toBe(46)
    expect(startReload(pistol, state, 9000)).toBe(false)
    state.ammo = 3
    state.reserve = 0
    expect(startReload(pistol, state, 9000)).toBe(false)
    const knife = weaponSpec('knife')
    const blade = newWeaponState(knife)
    expect(startReload(knife, blade, 0)).toBe(false)
    expect(tryFire(knife, blade, 0, 'press')).toBe(1)
    expect(tryFire(knife, blade, 10_000, 'press')).toBe(1)
  })

  it('adjusts the spread to aiming, movement and recent shots', () => {
    const rifle = weaponSpec('rifle')
    const state = newWeaponState(rifle)
    const still = spreadDegrees(rifle, state, false, false)
    expect(spreadDegrees(rifle, state, false, true)).toBeLessThan(still)
    expect(spreadDegrees(rifle, state, true, false)).toBeGreaterThan(still)
    tryFire(rifle, state, 0, 'press')
    tryFire(rifle, state, 100, 'hold')
    tryFire(rifle, state, 200, 'hold')
    const hot = spreadDegrees(rifle, state, false, false)
    expect(hot).toBeGreaterThan(still)
    tickWeapon(rifle, state, 5000)
    expect(spreadDegrees(rifle, state, false, false)).toBeCloseTo(still, 6)
  })

  it('keeps pellets inside the cone', () => {
    let seed = 7
    const random = (): number => {
      seed = (seed * 48271) % 2147483647
      return seed / 2147483647
    }
    const forward = [0, 0, -1] as const
    const dirs = pelletDirections([...forward], [0, 1, 0], 5, 200, random)
    expect(dirs).toHaveLength(200)
    const limit = Math.cos((5 * Math.PI) / 180) - 1e-9
    for (const d of dirs) expect(d[0] * forward[0] + d[1] * forward[1] + d[2] * forward[2]).toBeGreaterThanOrEqual(limit)
    const spread = dirs.filter((d) => d[0] * forward[0] + d[1] * forward[1] + d[2] * forward[2] < Math.cos((2.5 * Math.PI) / 180)).length
    expect(spread).toBeGreaterThan(50)
    expect(pelletDirections([0, 0, -1], [0, 1, 0], 0, 1, random)[0]).toEqual([0, 0, -1])
  })
})

describe('range layout and hits', () => {
  it('places targets, pillars and spawns in a round arena', () => {
    const layout = rangeLayout()
    const kinds = (kind: string) => layout.targets.filter((t) => t.kind === kind)
    expect(kinds('plate')).toHaveLength(7)
    expect(kinds('popup')).toHaveLength(4)
    expect(kinds('mover')).toHaveLength(2)
    expect(kinds('cell')).toHaveLength(4)
    expect(new Set(layout.targets.map((t) => t.id)).size).toBe(layout.targets.length)
    for (const t of layout.targets) {
      expect(Math.hypot(t.x, t.z)).toBeLessThan(layout.radius - 1)
      if (t.kind !== 'cell') expect(t.z).toBeLessThan(layout.start[1])
    }
    expect(layout.boxes.filter((b) => b.hh > 2 && b.lit)).toHaveLength(4)
    expect(layout.spawns).toHaveLength(8)
    for (const [x, z] of layout.spawns) expect(Math.hypot(x, z)).toBeCloseTo(layout.radius - 2, 6)
  })

  it('hits bots, steps them to the player and clamps to the arena', () => {
    expect(rayCylinder([0, 1, 0], [0, 0, -1], [0, 0, -5], 0.45, 1.8, 100)).toBeCloseTo(4.55, 6)
    expect(rayCylinder([0, 1, 0], [0, 0, -1], [2, 0, -5], 0.45, 1.8, 100)).toBeNull()
    expect(rayCylinder([0, 3, 0], [0, 0, -1], [0, 0, -5], 0.45, 1.8, 100)).toBeNull()
    expect(rayCylinder([0, 1, 0], [0, 0, -1], [0, 0, -5], 0.45, 1.8, 3)).toBeNull()
    expect(rayCylinder([0, 1, 0], [0, 0, 1], [0, 0, -5], 0.45, 1.8, 100)).toBeNull()
    const identity = (x: number, z: number): [number, number] => [x, z]
    const bot = { x: 0, z: -10, hp: BOT.hp, down: false }
    const step = stepBot(bot, { x: 0, z: 0 }, 1, identity)
    expect(step.z).toBeCloseTo(-10 + BOT.speed, 6)
    expect(step.inReach).toBe(false)
    const near = stepBot({ ...bot, z: -1.5 }, { x: 0, z: 0 }, 1, identity)
    expect(near.inReach).toBe(true)
    expect(near.z).toBeCloseTo(-BOT.reach, 6)
    expect(stepBot({ ...bot, z: -1 }, { x: 0, z: 0 }, 1, identity)).toEqual({ x: 0, z: -1, inReach: true })
    expect(clampToArena(3, 4, 24, 1)).toEqual([3, 4])
    const [cx, cz] = clampToArena(30, 40, 24, 1)
    expect(Math.hypot(cx, cz)).toBeCloseTo(23, 6)
  })

  it('moves movers and popups while plates stay in place', () => {
    const layout = rangeLayout()
    const mover = layout.targets.find((t) => t.id === 'mover-0')!
    const a = targetPositionAt(mover, 0)
    const b = targetPositionAt(mover, 1.5)
    expect(a[0]).toBeCloseTo(mover.x, 6)
    expect(Math.abs(b[0] - mover.x)).toBeGreaterThan(1)
    expect(b[2]).toBe(mover.z)
    const popup = layout.targets.find((t) => t.id === 'popup-0')!
    expect(popupIsUp(popup, 0.5)).toBe(true)
    let down: number | null = null
    for (let t = 0; t < 6; t += 0.1) if (!popupIsUp(popup, t)) down = t
    expect(down).not.toBeNull()
    // the board is 2.6 radii high
    expect(targetPositionAt(popup, down!)[1] + popup.radius * 2.6).toBeLessThan(0)
    const plate = layout.targets.find((t) => t.id === 'plate-0')!
    expect(targetPositionAt(plate, 3)).toEqual([plate.x, plate.y, plate.z])
    expect(popupIsUp(plate, 3)).toBe(true)
  })

  it('scores a plate by ring and hits discs and crates with a ray', () => {
    expect(ringScore(0, 1)).toBe(10)
    expect(ringScore(0.3, 1)).toBe(8)
    expect(ringScore(0.6, 1)).toBe(5)
    expect(ringScore(0.9, 1)).toBe(2)
    expect(ringScore(1.1, 1)).toBe(0)
    const hit = rayDisc([0, 1.4, 0], [0, 0, -1], [0.2, 1.4, -10], 0.5, 100)!
    expect(hit.distance).toBeCloseTo(10, 6)
    expect(hit.off).toBeCloseTo(0.2, 6)
    expect(rayDisc([0, 1.4, 0], [0, 0, -1], [0.8, 1.4, -10], 0.5, 100)).toBeNull()
    expect(rayDisc([0, 1.4, 0], [0, 0, 1], [0, 1.4, -10], 0.5, 100)).toBeNull()
    expect(rayDisc([0, 1.4, 0], [0, 0, -1], [0, 1.4, -10], 0.5, 5)).toBeNull()
    const crate = { x: 0, y: 0.6, z: -5, hw: 0.6, hh: 0.6, hd: 0.6 }
    expect(rayBox([0, 0.5, 0], [0, 0, -1], crate, 100)).toBeCloseTo(4.4, 6)
    expect(rayBox([2, 0.5, 0], [0, 0, -1], crate, 100)).toBeNull()
    expect(rayBox([0, 0.5, 0], [0, 0, -1], crate, 3)).toBeNull()
  })

  it('hits targets that are close and in front of a swing', () => {
    const targets = [
      { id: 'front', x: 0, z: 1.2, radius: 0.3 },
      { id: 'far', x: 0, z: 4, radius: 0.3 },
      { id: 'behind', x: 0, z: -1.2, radius: 0.3 },
      { id: 'side', x: 1.5, z: 0.2, radius: 0.3 }
    ]
    expect(swingHits({ x: 0, z: 0, yaw: 0 }, targets, 1.6, 50)).toEqual(['front'])
    expect(swingHits({ x: 0, z: 0, yaw: Math.PI / 2 }, targets, 1.6, 50)).toEqual(['side'])
    expect(swingHits({ x: 0, z: 0, yaw: Math.PI / 4 }, targets, 2.4, 70)).toEqual(expect.arrayContaining(['front', 'side']))
  })

  it('computes the accuracy as hits per shot, 0 before the first', () => {
    expect(accuracy(emptyScore())).toBe(0)
    expect(accuracy({ ...emptyScore(), shots: 10, hits: 7 })).toBeCloseTo(0.7, 6)
  })
})

describe('weapon heat', () => {
  it('cools by elapsed time at any frame rate', () => {
    const rifle = weaponSpec('rifle')
    const heats: number[] = []
    for (const hz of [30, 60, 120]) {
      const state = newWeaponState(rifle)
      expect(tryFire(rifle, state, 1000, 'press')).toBe(1)
      const step = 1000 / hz
      for (let t = 1000 + step; t <= 1100 + 1e-9; t += step) tickWeapon(rifle, state, t)
      heats.push(state.heat)
    }
    for (const h of heats) expect(h).toBeCloseTo(heats[0]!, 2)
    expect(heats[0]!).toBeCloseTo(0.9, 1)
    const state = newWeaponState(rifle)
    tryFire(rifle, state, 1000, 'press')
    tickWeapon(rifle, state, 1050)
    const once = state.heat
    tickWeapon(rifle, state, 1050)
    tickWeapon(rifle, state, 1050)
    expect(state.heat).toBe(once)
    tickWeapon(rifle, state, 1040)
    expect(state.heat).toBe(once)
  })
})

describe('reloading', () => {
  it('starts one reload while the trigger stays held', () => {
    const rifle = weaponSpec('rifle')
    const state = newWeaponState(rifle)
    let now = 1000
    let shots = 0
    const starts: number[] = []
    for (let frame = 0; frame < 360; frame++) {
      const outcome = pullTrigger(rifle, state, now, frame === 0 ? 'press' : 'hold')
      shots += outcome.pellets
      if (outcome.reloadStarted) starts.push(now)
      now += 1000 / 60
    }
    expect(starts).toHaveLength(1)
    expect(shots).toBeGreaterThan(rifle.magazine)
    const reloadAt = starts[0] ?? 0
    expect(reloadAt).toBeGreaterThan(1000 + (rifle.magazine - 1) * (60_000 / rifle.rate) - 1)
    expect(state.reserve).toBe(rifle.reserve - rifle.magazine)
  })

  it('ignores the trigger while a reload runs', () => {
    const rifle = weaponSpec('rifle')
    const state = newWeaponState(rifle)
    expect(pullTrigger(rifle, state, 0, 'press')).toEqual({ pellets: 1, reloadStarted: false })
    state.reloadingUntil = 10 + rifle.reloadMs
    for (let t = 20; t < rifle.reloadMs; t += 16) expect(pullTrigger(rifle, state, t, 'hold')).toEqual({ pellets: 0, reloadStarted: false })
    expect(pullTrigger(rifle, state, 20 + rifle.reloadMs, 'hold').reloadStarted).toBe(false)
  })

  it('paces the reload clip to the reload time of the weapon', () => {
    expect(reloadPace(3.3, 1800)).toBeCloseTo(3.3 / 1.8, 6)
    expect(reloadPace(10, 1000)).toBe(RELOAD_PACE.max)
    expect(reloadPace(0.2, 2000)).toBe(RELOAD_PACE.min)
    expect(reloadPace(0, 1800)).toBe(1)
    expect(reloadPace(3.3, 0)).toBe(1)
  })
})

// Pointer Events report a second button as a pointermove
describe('mouse buttons', () => {
  it('holds the trigger for a left click while aiming', () => {
    expect(readButtons(false, 2, true)).toEqual({ aiming: true, held: false })
    expect(readButtons(false, 3, true)).toEqual({ aiming: true, held: true })
    expect(readButtons(true, 3, true)).toEqual({ aiming: true, held: true })
    expect(readButtons(true, 2, true)).toEqual({ aiming: true, held: false })
  })

  it('keeps the trigger held when the right button is released', () => {
    expect(readButtons(true, 1, true)).toEqual({ aiming: false, held: true })
  })

  it('takes no new press while input is off', () => {
    expect(readButtons(false, 1, false)).toEqual({ aiming: false, held: false })
    expect(readButtons(false, 3, false)).toEqual({ aiming: true, held: false })
    expect(readButtons(true, 1, false)).toEqual({ aiming: false, held: true })
  })
})

describe('trigger sources', () => {
  it('stays held by the mouse when J is released', () => {
    let s = moveTrigger(TRIGGER_FREE, 'mouse', true)
    expect(s.pressed).toBe(true)
    const j = moveTrigger(s.sources, 'KeyJ', true)
    expect(j.pressed).toBe(false)
    s = moveTrigger(j.sources, 'KeyJ', false)
    expect(triggerHeld(s.sources)).toBe(true)
    expect(triggerHeld(moveTrigger(s.sources, 'mouse', false).sources)).toBe(false)
  })

  it('stays held by J when the left button is released', () => {
    let s = moveTrigger(TRIGGER_FREE, 'KeyJ', true)
    expect(s.pressed).toBe(true)
    s = moveTrigger(s.sources, 'mouse', true)
    expect(s.pressed).toBe(false)
    s = moveTrigger(s.sources, 'mouse', false)
    expect(triggerHeld(s.sources)).toBe(true)
  })

  it('stays held until the last key is released', () => {
    let s = moveTrigger(TRIGGER_FREE, 'KeyJ', true)
    s = moveTrigger(s.sources, 'Enter', true)
    s = moveTrigger(s.sources, 'Enter', false)
    expect(triggerHeld(s.sources)).toBe(true)
    s = moveTrigger(s.sources, 'KeyJ', false)
    expect(triggerHeld(s.sources)).toBe(false)
    expect(moveTrigger(s.sources, 'Enter', true).pressed).toBe(true)
  })

  it('frees the trigger with the left button only', () => {
    let trigger = TRIGGER_FREE
    let buttons = readButtons(trigger.mouse, 3, true)
    const pull = moveTrigger(trigger, 'mouse', buttons.held)
    trigger = pull.sources
    expect(pull.pressed).toBe(true)
    buttons = readButtons(trigger.mouse, 1, true)
    trigger = moveTrigger(trigger, 'mouse', buttons.held).sources
    expect(buttons.aiming).toBe(false)
    expect(triggerHeld(trigger)).toBe(true)
    buttons = readButtons(trigger.mouse, 0, true)
    trigger = moveTrigger(trigger, 'mouse', buttons.held).sources
    expect(triggerHeld(trigger)).toBe(false)
  })

  it('counts a repeated key as one source', () => {
    const once = moveTrigger(TRIGGER_FREE, 'KeyJ', true).sources
    const twice = moveTrigger(once, 'KeyJ', true)
    expect(twice.pressed).toBe(false)
    expect(twice.sources.keys).toEqual(['KeyJ'])
    expect(triggerHeld(moveTrigger(twice.sources, 'KeyJ', false).sources)).toBe(false)
  })
})
