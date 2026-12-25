// Plays the clips of the 靶场 and the 试机场 on one AnimationMixer. With `setLayers` base clips play as a lower and an
// upper body part, and overlays (fire, reload) take the upper one. Weights are set per frame: three averages two
// weight-1 actions on a bone, and its fadeIn / fadeOut start at 0 or 1.

import * as THREE from 'three'

export interface PlayOptions {
  once?: boolean
  immediate?: boolean
  handOver?: boolean
  /** Cross-fade seconds (default 0.14), scaled by the share still to move. */
  fade?: number
  /** Start second of a loop that joins the blend, to match strides on walk ↔ run (gaitPhase.ts). */
  startAt?: number
}

export type UpperPhase = 'base' | 'entering' | 'owned' | 'returning'

export interface Evaluated {
  /** Shares of the body. The upper body plays at share × (1 − ownership). */
  base: Array<{ name: string; share: number }>
  ownership: number
  phase: UpperPhase
  lead: string | null
}

/** Lower and upper body part of a clip, null = it plays whole. */
export type LayerSplit = (clip: THREE.AnimationClip) => { lower: THREE.AnimationClip; upper: THREE.AnimationClip } | null

const UPPER_RETURN_SEC = 0.12
const OVERLAY_REPLACE_SEC = 0.1
export const FADE_SEC = 0.14
/** From standing into a stride. Stops and walk ↔ run use FADE_SEC. */
export const START_FADE_SEC = 0.2

interface Entry {
  name: string
  body: THREE.AnimationAction
  upper: THREE.AnimationAction | null
  once: boolean
  share: number
  from: number
}

interface Overlay {
  name: string
  action: THREE.AnimationAction
  share: number
  from: number
}

interface Ramp {
  from: number
  to: number
  elapsed: number
  duration: number
}

function rampValue(ramp: Ramp): number {
  const p = ramp.duration > 0 ? Math.min(1, ramp.elapsed / ramp.duration) : 1
  return ramp.from + (ramp.to - ramp.from) * p
}

export class ClipPlayer {
  readonly mixer: THREE.AnimationMixer
  private readonly actions = new Map<string, THREE.AnimationAction>()
  /** Clips made here (upper-body cuts, layer parts), not listed as the model's. */
  private readonly derived = new Set<string>()
  private readonly parts = new Map<string, { lower: THREE.AnimationAction; upper: THREE.AnimationAction }>()
  private entries: Entry[] = []
  private current: Entry | null = null
  private crossFade: Ramp | null = null
  private overlays: Overlay[] = []
  private lead: Overlay | null = null
  private overlayFade: Ramp | null = null
  private ownership = 0
  private ownershipRamp: Ramp | null = null
  private last: Evaluated = { base: [], ownership: 0, phase: 'base', lead: null }

  constructor(root: THREE.Object3D, clips: readonly THREE.AnimationClip[]) {
    this.mixer = new THREE.AnimationMixer(root)
    for (const clip of clips) {
      const action = this.mixer.clipAction(clip)
      action.enabled = true
      this.actions.set(clip.name, action)
    }
  }

  get names(): string[] {
    return [...this.actions.keys()].filter((name) => !this.derived.has(name))
  }

  addClip(clip: THREE.AnimationClip): void {
    if (this.actions.has(clip.name)) return
    const action = this.mixer.clipAction(clip)
    action.enabled = true
    this.actions.set(clip.name, action)
    this.derived.add(clip.name)
  }

  /** Splits the current clips into layer parts. Clips added later play whole. */
  setLayers(split: LayerSplit): void {
    for (const name of this.names) {
      if (this.parts.has(name)) continue
      const clip = this.actions.get(name)?.getClip()
      if (clip === undefined) continue
      const halves = split(clip)
      if (halves === null) continue
      const lower = this.mixer.clipAction(halves.lower)
      const upper = this.mixer.clipAction(halves.upper)
      lower.enabled = true
      upper.enabled = true
      this.derived.add(halves.lower.name)
      this.derived.add(halves.upper.name)
      this.parts.set(name, { lower, upper })
    }
  }

  /** Plays `name` once over the base clips, coming in over `enter` s (default 0). A running entry keeps its pace. */
  playOverlay(name: string, options: { timeScale?: number; enter?: number }): void {
    const action = this.actions.get(name)
    if (action === undefined) return
    const showing = this.ownership > 1e-6
    let overlay = this.overlays.find((o) => o.action === action)
    if (overlay === undefined) {
      overlay = { name, action, share: 0, from: 0 }
      this.overlays.push(overlay)
    }
    action.reset()
    action.setLoop(THREE.LoopOnce, 1)
    // hold the last frame while the base returns: three blends a partial weight toward the bind pose
    action.clampWhenFinished = true
    action.timeScale = options.timeScale ?? 1
    action.play()
    this.lead = overlay
    if (!showing || this.overlays.length === 1) {
      for (const other of this.overlays) if (other !== overlay) other.action.stop()
      this.overlays = [overlay]
      overlay.share = 1
      this.overlayFade = null
    } else if (overlay.share < 1) {
      for (const o of this.overlays) o.from = o.share
      this.overlayFade = { from: 0, to: 1, elapsed: 0, duration: OVERLAY_REPLACE_SEC * (1 - overlay.share) }
    }
    const enter = options.enter ?? 0
    const entering = this.ownershipRamp !== null && this.ownershipRamp.to === 1
    if (this.ownership >= 1) {
      this.ownership = 1
      this.ownershipRamp = null
    } else if (entering) {
      // the running ramp goes on
    } else if (enter === 0) {
      this.ownership = 1
      this.ownershipRamp = null
    } else {
      this.ownershipRamp = { from: this.ownership, to: 1, elapsed: 0, duration: enter * (1 - this.ownership) }
    }
    this.apply()
  }

  /** Summed weight of the named clips on the upper body, fading and held ones included. */
  weightOf(names: Iterable<string>): number {
    let sum = 0
    const live = (action: THREE.AnimationAction | undefined): number => (action !== undefined && action.enabled && action.isScheduled() ? action.getEffectiveWeight() : 0)
    for (const name of names) {
      sum += live(this.actions.get(name))
      sum += live(this.parts.get(name)?.upper)
    }
    return sum
  }

  get currentName(): string | null {
    return this.current?.name ?? null
  }

  has(name: string): boolean {
    return this.actions.has(name)
  }

  duration(name: string): number {
    return this.actions.get(name)?.getClip().duration ?? 0
  }

  /**
   * A loop cross-fades, a one-shot starts over and cuts unless `handOver`. When the clip already plays, a loop goes on,
   * a one-shot restarts, and a one-shot asked for as a loop continues from its current time.
   */
  play(name: string, options: PlayOptions = {}): boolean {
    const full = this.actions.get(name)
    if (full === undefined) return false
    const once = options.once === true
    const cut = options.immediate === true || this.entries.length === 0 || (once && options.handOver !== true)
    // full-body one-shot: a cut takes the upper body at once, a hand-over fades the overlays out
    if (once) {
      if (cut) this.stopOverlays()
      else this.releaseOverlays()
    }
    if (this.current !== null && this.current.name === name) {
      const entry = this.current
      if (once) {
        this.start(entry, true)
        if (cut) this.cutTo(entry)
      } else if (entry.once) {
        this.loopOn(entry)
      }
      this.apply()
      return true
    }
    let entry = this.entries.find((e) => e.name === name)
    if (cut) {
      entry ??= this.entry(name, full)
      this.start(entry, once)
      this.cutTo(entry)
    } else {
      if (entry === undefined || entry.share <= 0 || once) {
        entry ??= this.entry(name, full)
        if (!this.entries.includes(entry)) this.entries.push(entry)
        this.start(entry, once)
        if (!once && options.startAt !== undefined) for (const action of this.actionsOf(entry)) action.time = options.startAt
      } else if (entry.once) {
        this.loopOn(entry)
      }
      for (const e of this.entries) e.from = e.share
      this.current = entry
      const duration = (options.fade ?? FADE_SEC) * (1 - entry.share)
      this.crossFade = duration > 1e-6 ? { from: 0, to: 1, elapsed: 0, duration } : null
      if (this.crossFade === null) this.endCrossFade()
    }
    this.apply()
    return true
  }

  stopAll(then?: string): void {
    this.mixer.stopAllAction()
    this.entries = []
    this.current = null
    this.crossFade = null
    this.overlays = []
    this.lead = null
    this.overlayFade = null
    this.ownership = 0
    this.ownershipRamp = null
    this.apply()
    if (then !== undefined && this.play(then, { immediate: true })) this.mixer.update(0)
  }

  stopBase(): void {
    for (const entry of this.entries) for (const action of this.actionsOf(entry)) action.stop()
    this.entries = []
    this.current = null
    this.crossFade = null
    this.apply()
  }

  playhead(name: string): { time: number; timeScale: number } | null {
    const action = this.parts.get(name)?.lower ?? this.actions.get(name)
    return action === undefined ? null : { time: action.time, timeScale: action.timeScale }
  }

  setTimeScale(name: string, scale: number): void {
    const action = this.actions.get(name)
    if (action !== undefined) action.timeScale = scale
    const parts = this.parts.get(name)
    if (parts !== undefined) {
      parts.lower.timeScale = scale
      parts.upper.timeScale = scale
    }
  }

  update(dt: number): void {
    const step = Math.max(0, dt)
    if (this.crossFade !== null) {
      this.crossFade.elapsed += step
      const p = rampValue(this.crossFade)
      for (const e of this.entries) e.share = e === this.current ? e.from + (1 - e.from) * p : e.from * (1 - p)
      if (p >= 1) this.endCrossFade()
    }
    if (this.overlayFade !== null) {
      this.overlayFade.elapsed += step
      const p = rampValue(this.overlayFade)
      for (const o of this.overlays) o.share = o === this.lead ? o.from + (1 - o.from) * p : o.from * (1 - p)
      if (p >= 1) this.endOverlayFade()
    }
    if (this.ownershipRamp !== null) {
      this.ownershipRamp.elapsed += step
      this.ownership = rampValue(this.ownershipRamp)
      if (this.ownershipRamp.elapsed >= this.ownershipRamp.duration) {
        this.ownership = this.ownershipRamp.to
        const givenBack = this.ownershipRamp.to === 0
        this.ownershipRamp = null
        if (givenBack) this.stopOverlays()
      }
    }
    this.apply()
    this.mixer.update(dt)
    if (this.lead !== null && !this.lead.action.isRunning() && (this.ownershipRamp === null || this.ownershipRamp.to !== 0)) {
      this.ownershipRamp = { from: this.ownership, to: 0, elapsed: 0, duration: UPPER_RETURN_SEC * this.ownership }
    }
  }

  evaluated(): Evaluated {
    return this.last
  }

  dispose(): void {
    this.stopAll()
    // the mixer's bindings and actions keep bones and clips alive
    this.mixer.uncacheRoot(this.mixer.getRoot())
    this.actions.clear()
    this.parts.clear()
  }

  // internals

  private entry(name: string, full: THREE.AnimationAction): Entry {
    const parts = this.parts.get(name)
    return { name, body: parts?.lower ?? full, upper: parts?.upper ?? null, once: false, share: 0, from: 0 }
  }

  private actionsOf(entry: Entry): THREE.AnimationAction[] {
    return entry.upper === null ? [entry.body] : [entry.body, entry.upper]
  }

  private start(entry: Entry, once: boolean): void {
    entry.once = once
    for (const action of this.actionsOf(entry)) {
      action.reset()
      action.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, Infinity)
      action.clampWhenFinished = once
      action.timeScale = 1
      action.play()
    }
  }

  /** Continues from the current time (three wraps a repeating action that is past its end). */
  private loopOn(entry: Entry): void {
    entry.once = false
    for (const action of this.actionsOf(entry)) {
      action.setLoop(THREE.LoopRepeat, Infinity)
      action.clampWhenFinished = false
      action.paused = false
      action.enabled = true
      if (!action.isScheduled()) action.play()
    }
  }

  private cutTo(entry: Entry): void {
    for (const e of this.entries) if (e !== entry) for (const action of this.actionsOf(e)) action.stop()
    entry.share = 1
    entry.from = 1
    this.entries = [entry]
    this.current = entry
    this.crossFade = null
  }

  private endCrossFade(): void {
    if (this.current !== null) this.cutTo(this.current)
    this.crossFade = null
  }

  private endOverlayFade(): void {
    for (const o of this.overlays) if (o !== this.lead) o.action.stop()
    if (this.lead !== null) {
      this.lead.share = 1
      this.overlays = [this.lead]
    }
    this.overlayFade = null
  }

  private releaseOverlays(): void {
    if (this.overlays.length === 0) return
    if (this.ownership <= 0) {
      this.stopOverlays()
      return
    }
    if (this.ownershipRamp !== null && this.ownershipRamp.to === 0) return
    this.ownershipRamp = { from: this.ownership, to: 0, elapsed: 0, duration: UPPER_RETURN_SEC * this.ownership }
  }

  private stopOverlays(): void {
    for (const o of this.overlays) o.action.stop()
    this.overlays = []
    this.lead = null
    this.overlayFade = null
    this.ownership = 0
    this.ownershipRamp = null
  }

  private apply(): void {
    const set = (action: THREE.AnimationAction, weight: number): void => {
      action.enabled = true
      action.setEffectiveWeight(weight)
    }
    const baseUpper = 1 - this.ownership
    for (const e of this.entries) {
      set(e.body, e.share)
      if (e.upper !== null) set(e.upper, e.share * baseUpper)
    }
    for (const o of this.overlays) set(o.action, this.ownership * o.share)
    const ramp = this.ownershipRamp
    const phase: UpperPhase =
      this.overlays.length === 0 ? 'base' : ramp !== null && ramp.to === 0 ? 'returning' : ramp !== null || this.overlayFade !== null || this.ownership < 1 ? 'entering' : 'owned'
    this.last = {
      base: this.entries.map((e) => ({ name: e.name, share: e.share })),
      ownership: this.ownership,
      phase,
      lead: this.lead?.name ?? null
    }
  }
}
