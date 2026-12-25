// 试机场: a small third-person game with the model as the player (WASD, Shift to run, Space to jump, mouse camera under
// pointer lock). Clips are assigned by name, and a model without clips leans and bobs.

import * as THREE from 'three'
import { CLIP_WORDS, guessableClips, isOneShot } from '@shared/motion/clipWords'
import type { MotionsFile } from '@shared/motion/recipe'
import { disposeObjectTree, loadModel } from '@/viewer'
import type { LoadedModel, ModelFormat } from '@/viewer'
import { createStudioEnvironment } from '@/viewer/environment'
import { SkirtUpright } from '@/viewer/skirtUpright'
import { windowState } from '@/lib/windowState'
import { ClipPlayer, FADE_SEC, START_FADE_SEC } from './clipPlayer'
import { BODY_SPEED_SHARE, ContactFloor, LIFT_SPEED_SHARE, MAX_LIFT_SHARE, floorClips, solePoints } from './contactFloor'
import { FrameStats } from './frameStats'
import type { FrameTiming } from './frameStats'
import { LockInput } from './lockInput'
import { releaseContext } from './stageLife'
import { hipsBone, locomotionNaturalSpeed, preparePlayer, removeRootTravel } from './player'
import { paceLocomotion } from './pace'
import type { NaturalSpeed } from './pace'
import type { PreparedPlayer } from './player'
import { inStep, readGaitPhases } from './gaitPhase'
import type { GaitPhase } from './gaitPhase'

export type ClipRole = 'idle' | 'walk' | 'run' | 'jump' | 'action'

export interface PlaygroundStats {
  loading: boolean
  /** The wanted model is on stage. */
  ready: boolean
  /** What the last load threw, null = no error. */
  error: unknown
  clips: string[]
  roles: Partial<Record<ClipRole, string>>
  /** File clips playing in place of a saved motion without a clip (PreparedPlayer.standIns). */
  standIns: string[]
  clip: string | null
  coins: number
  coinsTotal: number
  /** Metres walked since the last reset. */
  distance: number
  /** m/s */
  speed: number
  /** null when standing. `limited` = the clip is at its maximum playback rate. */
  pace: { clip: string; limited: 'max-rate' | null; plannedSpeed: number } | null
  fps: number
  timing: FrameTiming
  height: number
  /** 1 = shown as is */
  fitScale: number
  locked: boolean
  lockPending: boolean
  lockRefused: boolean
  runMode: boolean
  started: boolean
  paused: boolean
}

export interface PlaygroundOptions {
  onStats: (stats: PlaygroundStats) => void
  faceSmoothing: boolean
}

// pure helpers

// Priority order.
const ROLE_WORDS: ReadonlyArray<readonly [ClipRole, RegExp]> = [
  ['idle', CLIP_WORDS.idle],
  ['walk', CLIP_WORDS.walk],
  ['run', CLIP_WORDS.run],
  ['idle', CLIP_WORDS.stand],
  ['jump', CLIP_WORDS.jump],
  ['action', /action|attack|wave|hit|cheer|dance|emote|bow|greet|salute|动作|攻击|攻撃|挥手|手を振|舞|ダンス|欢呼|鞠躬|お辞儀|招呼|敬礼/i]
]

const NOT_FORWARD = /back|strafe|side|left|right|turn|crouch|jump|后|後|倒退|侧|横|左|右|转|蹲|しゃがみ|跳|ジャンプ/i

/** Weapon clips: last choice here, first choice in the 靶场. */
const ARMED = /rifle|pistol|gun|shoot|\baim|sword|blade|knife|katana|weapon|reload|\bfir(e|ing)\b|枪|銃|射|开火|瞄准|照準|装填|换弹|剑|剣|刀|ライフル|ピストル|リロード/i

/** By name. A missing walk or run is replaced by the other one. */
function classifyClips(names: readonly string[]): Partial<Record<ClipRole, string>> {
  const roles: Partial<Record<ClipRole, string>> = {}
  for (const [role, words] of ROLE_WORDS) {
    if (roles[role] !== undefined) continue
    const once = role === 'jump' || role === 'action'
    const free = names.filter((name) => words.test(name) && !Object.values(roles).includes(name) && (once || !isOneShot(name)))
    const plain = once ? free : free.filter((name) => !ARMED.test(name))
    // forward first: a Mixamo set sorts "Backwards Rifle Walk" ahead of "Rifle Walk"
    const forward = (list: readonly string[]): string | undefined => list.find((name) => !NOT_FORWARD.test(name))
    const hit = role === 'walk' || role === 'run' ? (forward(plain) ?? forward(free) ?? plain[0] ?? free[0]) : (plain[0] ?? free[0])
    if (hit !== undefined) roles[role] = hit
  }
  if (names.length > 0 && roles.idle === undefined && roles.walk === undefined) {
    // no known names: first free clip = idle, second = walk
    const free = guessableClips(names, new Set(Object.values(roles)))
    if (free[0] !== undefined) roles.idle = free[0]
    if (free[1] !== undefined) roles.walk = free[1]
  }
  if (roles.walk === undefined && roles.run !== undefined) roles.walk = roles.run
  if (roles.run === undefined && roles.walk !== undefined) roles.run = roles.walk
  if (roles.action === undefined) {
    // an unclaimed clip with an unknown name ("CustomArm") becomes the action
    const taken = new Set(Object.values(roles))
    const other = names.find((name) => !taken.has(name) && !ARMED.test(name) && !NOT_ACTION.test(name))
    if (other !== undefined) roles.action = other
  }
  return roles
}

const NOT_ACTION = /t-?pose|a-?pose|bind|reference|rest\b|walk|run|idle|jump|strafe|turn|crouch|姿势|姿勢|走|跑|步|歩|待机|待機|跳(?!舞)|侧|横|转|蹲|しゃがみ|アイドル|ジャンプ/i

export interface Box {
  x: number
  z: number
  /** Half extents. */
  hw: number
  hd: number
  h: number
  color: number
}

export function walkSpeedFor(height: number): number {
  return 1.4 * Math.min(1.6, Math.max(0.45, height / 1.7))
}

/** Pushes a circle out of every box and keeps it inside the arena (`bounds` = half size). */
export function resolveCollisions(x: number, z: number, radius: number, boxes: readonly Box[], bounds: number): [number, number] {
  let px = x, pz = z
  for (const box of boxes) {
    const dx = px - box.x, dz = pz - box.z
    const overlapX = box.hw + radius - Math.abs(dx)
    const overlapZ = box.hd + radius - Math.abs(dz)
    if (overlapX <= 0 || overlapZ <= 0) continue
    // out along the shallower axis
    if (overlapX < overlapZ) px += (dx >= 0 ? 1 : -1) * overlapX
    else pz += (dz >= 0 ? 1 : -1) * overlapZ
  }
  const limit = bounds - radius
  px = Math.max(-limit, Math.min(limit, px))
  pz = Math.max(-limit, Math.min(limit, pz))
  return [px, pz]
}

function arenaLayout(): { boxes: Box[]; coins: Array<[number, number]> } {
  const boxes: Box[] = [
    { x: 4, z: 3, hw: 0.6, hd: 0.6, h: 1.2, color: 0xc08a4a },
    { x: 5.3, z: 3.2, hw: 0.6, hd: 0.6, h: 1.2, color: 0xb57b3f },
    { x: 4.6, z: 3.1, hw: 0.6, hd: 0.6, h: 2.4, color: 0xc9955a },
    { x: -5, z: 2, hw: 2, hd: 0.4, h: 1.1, color: 0x8d9aa8 },
    { x: -2, z: -6, hw: 0.4, hd: 2.2, h: 1.1, color: 0x8d9aa8 },
    { x: 7, z: -5, hw: 1.2, hd: 1.2, h: 3.2, color: 0x7a8fb0 },
    { x: -8, z: -3, hw: 0.8, hd: 0.8, h: 0.9, color: 0xa36d9a },
    { x: 0, z: 9, hw: 3, hd: 0.5, h: 0.6, color: 0x6ea36d },
    { x: 10, z: 2, hw: 0.5, hd: 0.5, h: 1.6, color: 0xc0574e },
    { x: -9, z: 8, hw: 1.5, hd: 1.5, h: 0.45, color: 0xd1b36a }
  ]
  const coins: Array<[number, number]> = []
  for (let k = 0; k < 8; k++) {
    const angle = (k / 8) * Math.PI * 2
    coins.push([Math.cos(angle) * 6.5, Math.sin(angle) * 6.5])
  }
  coins.push([4.6, 5.2], [-5, 3.6], [7, -8], [-9, 10.4])
  return { boxes, coins }
}

// the game

const ARENA_HALF = 18
const GRAVITY = 20
const COIN_RADIUS = 0.7
const KEYS_FORWARD = new Set(['KeyW', 'ArrowUp'])
const KEYS_BACK = new Set(['KeyS', 'ArrowDown'])
const KEYS_LEFT = new Set(['KeyA', 'ArrowLeft'])
const KEYS_RIGHT = new Set(['KeyD', 'ArrowRight'])
/** Radians per pixel of mouse motion. */
const LOOK_SPEED = 0.0024

function groundTexture(): THREE.CanvasTexture {
  const size = 512
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const context = canvas.getContext('2d')
  if (context) {
    const cells = 8
    const cell = size / cells
    for (let y = 0; y < cells; y++)
      for (let x = 0; x < cells; x++) {
        context.fillStyle = (x + y) % 2 === 0 ? '#9fb98a' : '#8faf7c'
        context.fillRect(x * cell, y * cell, cell, cell)
      }
    context.strokeStyle = 'rgba(40, 60, 40, 0.18)'
    context.lineWidth = 2
    for (let i = 0; i <= cells; i++) {
      context.beginPath()
      context.moveTo(i * cell, 0)
      context.lineTo(i * cell, size)
      context.moveTo(0, i * cell)
      context.lineTo(size, i * cell)
      context.stroke()
    }
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping
  texture.repeat.set(ARENA_HALF, ARENA_HALF)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 4
  return texture
}

export class PlaygroundGame {
  readonly scene = new THREE.Scene()
  readonly camera: THREE.PerspectiveCamera
  private readonly renderer: THREE.WebGLRenderer
  private readonly player = new THREE.Group()
  private readonly holder = new THREE.Group()
  private readonly sun: THREE.DirectionalLight
  private readonly coins: Array<{ mesh: THREE.Mesh; x: number; z: number; taken: boolean }> = []
  private readonly boxes: Box[]
  private readonly disposables: Array<{ dispose(): void }> = []
  private readonly host: HTMLElement
  private readonly observer: ResizeObserver
  private readonly onStats: (stats: PlaygroundStats) => void
  private readonly faceSmoothing: boolean
  private readonly input: LockInput
  private readonly frames = new FrameStats()
  private model: PreparedPlayer | null = null
  private clips: ClipPlayer | null = null
  private clipSpeeds = new Map<string, NaturalSpeed>()
  private pace: PlaygroundStats['pace'] = null
  private skirt: SkirtUpright | null = null
  private contact: ContactFloor | null = null
  private gait = new Map<string, GaitPhase>()
  private roles: Partial<Record<ClipRole, string>> = {}
  private radius = 0.3
  private height = 1.7
  private fitScale = 1
  private velocityY = 0
  private grounded = true
  /** Space tapped since the last frame (a tap can be shorter than a frame). */
  private jumpQueued = false
  private yaw = 0
  private camYaw = Math.PI
  private camPitch = 0.38
  private camZoom = 1
  private distance = 0
  private speedNow = 0
  private actionUntil = 0
  private loadToken = 0
  private loadController: AbortController | null = null
  private lastTime = 0
  /** Seconds of play, stopped while paused. */
  private clock = 0
  private started = false
  private paused = false
  private dirty = true
  private statsDue = 0
  private stats: PlaygroundStats

  constructor(readonly canvas: HTMLCanvasElement, options: PlaygroundOptions) {
    this.host = canvas.parentElement!
    this.onStats = options.onStats
    this.faceSmoothing = options.faceSmoothing
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFShadowMap
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1
    this.scene.background = new THREE.Color(0xbfe0f7)
    this.scene.fog = new THREE.Fog(0xbfe0f7, 30, 90)
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.05, 300)
    // metallic materials render black without an environment
    const environment = createStudioEnvironment(this.renderer)
    this.scene.environment = environment.texture
    this.scene.environmentIntensity = 0.55
    this.disposables.push(environment)

    // light
    const hemi = new THREE.HemisphereLight(0xdcefff, 0x6f7a5a, 0.9)
    this.scene.add(hemi)
    this.sun = new THREE.DirectionalLight(0xffffff, 2.2)
    this.sun.position.set(8, 14, 6)
    this.sun.castShadow = true
    this.sun.shadow.mapSize.set(2048, 2048)
    this.sun.shadow.camera.near = 1
    this.sun.shadow.camera.far = 60
    this.sun.shadow.camera.left = this.sun.shadow.camera.bottom = -22
    this.sun.shadow.camera.right = this.sun.shadow.camera.top = 22
    this.sun.shadow.bias = -0.0005
    this.scene.add(this.sun, this.sun.target)

    // ground
    const groundGeometry = new THREE.PlaneGeometry(ARENA_HALF * 2 + 4, ARENA_HALF * 2 + 4)
    groundGeometry.rotateX(-Math.PI / 2)
    const texture = groundTexture()
    const groundMaterial = new THREE.MeshStandardMaterial({ map: texture, roughness: 0.95, metalness: 0 })
    const ground = new THREE.Mesh(groundGeometry, groundMaterial)
    ground.receiveShadow = true
    this.scene.add(ground)
    this.disposables.push(groundGeometry, groundMaterial, texture)
    const rimGeometry = new THREE.BoxGeometry(ARENA_HALF * 2 + 4, 0.5, 0.5)
    const rimMaterial = new THREE.MeshStandardMaterial({ color: 0x7c8a9a, roughness: 0.8 })
    this.disposables.push(rimGeometry, rimMaterial)
    for (const [x, z, rot] of [[0, ARENA_HALF + 2, 0], [0, -ARENA_HALF - 2, 0], [ARENA_HALF + 2, 0, Math.PI / 2], [-ARENA_HALF - 2, 0, Math.PI / 2]] as const) {
      const rim = new THREE.Mesh(rimGeometry, rimMaterial)
      rim.position.set(x, 0.25, z)
      rim.rotation.y = rot
      rim.castShadow = rim.receiveShadow = true
      this.scene.add(rim)
    }

    // crates and coins
    const layout = arenaLayout()
    this.boxes = layout.boxes
    for (const box of this.boxes) {
      const geometry = new THREE.BoxGeometry(box.hw * 2, box.h, box.hd * 2)
      const material = new THREE.MeshStandardMaterial({ color: box.color, roughness: 0.85 })
      const mesh = new THREE.Mesh(geometry, material)
      mesh.position.set(box.x, box.h / 2, box.z)
      mesh.castShadow = mesh.receiveShadow = true
      this.scene.add(mesh)
      this.disposables.push(geometry, material)
    }
    const coinGeometry = new THREE.TorusGeometry(0.3, 0.09, 12, 28)
    const coinMaterial = new THREE.MeshStandardMaterial({ color: 0xffc83d, emissive: 0x7a5200, emissiveIntensity: 0.6, roughness: 0.3, metalness: 0.7 })
    this.disposables.push(coinGeometry, coinMaterial)
    for (const [x, z] of layout.coins) {
      const mesh = new THREE.Mesh(coinGeometry, coinMaterial)
      mesh.position.set(x, 0.7, z)
      mesh.castShadow = true
      this.scene.add(mesh)
      this.coins.push({ mesh, x, z, taken: false })
    }

    this.player.add(this.holder)
    this.scene.add(this.player)
    this.input = new LockInput(canvas, {
      onEngage: () => {
        if (this.model === null) return
        this.started = true
        this.paused = false
        this.lastTime = 0
        this.dirty = true
        this.canvas.focus()
      },
      onRelease: () => {
        this.jumpQueued = false
        if (this.started) this.paused = true
        this.dirty = true
      },
      onLook: (dx, dy) => {
        this.camYaw -= dx * LOOK_SPEED
        this.camPitch = Math.min(1.2, Math.max(-0.1, this.camPitch + dy * LOOK_SPEED))
      },
      onChange: () => {
        this.dirty = true
        this.emit(this.makeStats(this.stats.loading, this.stats.error))
      }
    })
    this.stats = this.makeStats(false, null)

    canvas.tabIndex = 0
    canvas.style.outline = 'none'
    canvas.addEventListener('keydown', this.onKeyDown)
    canvas.addEventListener('keyup', this.onKeyUp)
    canvas.addEventListener('pointerdown', this.onPointerDown)
    canvas.addEventListener('pointermove', this.onPointerMove)
    canvas.addEventListener('wheel', this.onWheel, { passive: false })
    canvas.addEventListener('contextmenu', this.onContextMenu)

    this.observer = new ResizeObserver(() => this.resize())
    this.observer.observe(this.host)
    this.resize()
    this.placeCamera(true)
    this.renderer.setAnimationLoop(this.step)
  }

  // public

  /** Replaces the player, `motions` first in the clip list. A failure empties the stage and sets `stats.error`. */
  async load(url: string, format: ModelFormat | undefined, motions: MotionsFile | null = null): Promise<void> {
    const token = ++this.loadToken
    if (this.input.locked || this.input.pending) this.input.release()
    this.emit(this.makeStats(true, null))
    this.abortLoad()
    const controller = new AbortController()
    this.loadController = controller
    let loaded: LoadedModel
    try {
      loaded = await loadModel(url, this.renderer, { ...(format ? { format } : {}), signal: controller.signal })
    } catch (thrown) {
      if (token !== this.loadToken) return
      this.loadController = null
      this.unloadModel()
      this.emit(this.makeStats(false, thrown))
      return
    }
    if (token !== this.loadToken) {
      disposeObjectTree(loaded.root)
      return
    }
    this.loadController = null
    this.unloadModel()
    this.actionUntil = 0
    const prepared = preparePlayer(loaded, { faceSmoothing: this.faceSmoothing, motions })
    this.model = prepared
    const root = prepared.root
    const clips = prepared.clips
    this.fitScale = prepared.fitScale
    this.holder.scale.setScalar(this.fitScale)
    this.holder.add(root)
    this.height = prepared.height
    this.radius = prepared.radius
    // clips
    this.roles = classifyClips(clips.map((clip) => clip.name))
    if (clips.length > 0) {
      // level a walk / run that carries its own travel, and measure its natural speed
      const hips = hipsBone(prepared)
      this.clipSpeeds.clear()
      const played = clips.map((clip) => {
        if (hips === null || (this.roles.walk !== clip.name && this.roles.run !== clip.name)) return clip
        const levelled = removeRootTravel(clip, hips, root, 0.02)
        const speed = locomotionNaturalSpeed(clip, prepared, levelled?.travel ?? null)
        if (speed !== null) this.clipSpeeds.set(clip.name, speed)
        return levelled === null ? clip : levelled.clip
      })
      this.clips = new ClipPlayer(root, played)
      // in this order: sole points at rest, stride phases, floors
      const points = solePoints(root, this.player, prepared.graph, prepared.rest?.bones ?? null, this.height)
      this.gait = readGaitPhases(root, this.player, prepared.graph, prepared.rest?.bones ?? null, this.height, played.filter((clip) => clip.name === this.roles.walk || clip.name === this.roles.run))
      if (points.length > 0) {
        // walk and run need a declared pace or a stride phase
        const ground = floorClips([this.roles.idle], [this.roles.walk, this.roles.run], (name) => this.clipSpeeds.get(name)?.source === 'declared' || this.gait.has(name))
        this.contact = new ContactFloor(points, this.player, this.holder, MAX_LIFT_SHARE * this.height, LIFT_SPEED_SHARE * this.height, hipsBone(prepared), BODY_SPEED_SHARE * this.height)
        this.contact.sample(root, played.filter((clip) => ground.has(clip.name)))
      }
      this.playRole('idle', true)
      this.clips.update(0)
      this.skirt = SkirtUpright.attach(root)
    }
    this.player.position.y = 0
    this.velocityY = 0
    this.grounded = true
    this.placeCamera(true)
    this.dirty = true
    this.emit(this.makeStats(false, null))
  }

  /** Empties the stage. */
  clear(): void {
    this.loadToken++
    this.abortLoad()
    if (this.input.locked || this.input.pending) this.input.release()
    this.unloadModel()
    this.emit(this.makeStats(false, null))
  }

  reset(): void {
    this.player.position.set(0, 0, 0)
    this.contact?.reset()
    this.velocityY = 0
    this.grounded = true
    this.distance = 0
    this.yaw = 0
    this.player.rotation.y = 0
    this.camYaw = Math.PI
    this.camPitch = 0.38
    this.camZoom = 1
    this.actionUntil = 0
    this.input.resetRun()
    this.clips?.stopAll(this.roles.idle)
    for (const coin of this.coins) {
      coin.taken = false
      coin.mesh.visible = true
    }
    this.placeCamera(true)
    this.dirty = true
    this.emit(this.makeStats(this.stats.loading, this.stats.error))
  }

  resetFrames(): void {
    this.frames.reset()
    this.emit(this.makeStats(this.stats.loading, this.stats.error))
  }

  dispose(): void {
    this.renderer.setAnimationLoop(null)
    this.abortLoad()
    this.loadToken++
    this.observer.disconnect()
    const canvas = this.canvas
    canvas.removeEventListener('keydown', this.onKeyDown)
    canvas.removeEventListener('keyup', this.onKeyUp)
    canvas.removeEventListener('pointerdown', this.onPointerDown)
    canvas.removeEventListener('pointermove', this.onPointerMove)
    canvas.removeEventListener('wheel', this.onWheel)
    canvas.removeEventListener('contextmenu', this.onContextMenu)
    this.input.dispose()
    this.unloadModel()
    for (const item of this.disposables) item.dispose()
    this.sun.dispose()
    this.renderer.dispose()
    releaseContext(this.renderer)
  }

  private abortLoad(): void {
    if (this.loadController === null) return
    this.loadController.abort()
    this.loadController = null
  }

  // model

  private unloadModel(): void {
    this.skirt?.dispose()
    this.skirt = null
    this.contact = null
    this.gait = new Map()
    this.clips?.dispose()
    this.clips = null
    this.roles = {}
    this.pace = null
    if (this.model !== null) {
      this.holder.remove(this.model.root)
      disposeObjectTree(this.model.root)
      this.model = null
    }
    this.fitScale = 1
    this.dirty = true
    this.holder.scale.setScalar(1)
    this.holder.rotation.set(0, 0, 0)
    this.holder.position.set(0, 0, 0)
  }

  private playRole(role: ClipRole, immediate = false, rate = 1): void {
    const own = this.roles[role]
    const name = own ?? (role === 'jump' || role === 'action' ? this.roles.idle : undefined)
    if (this.clips === null) return
    if (name === undefined) {
      if (role === 'idle' && this.clips.evaluated().base.length > 0) this.clips.stopAll()
      return
    }
    // without a clip of its own the idle stands in, as a loop
    const once = own !== undefined && (role === 'action' || role === 'jump')
    // a start from standing fades over START_FADE_SEC, a walk ↔ run switch starts in step
    const base = this.clips.evaluated().base.filter((entry) => entry.share > 1e-4)
    const start = (role === 'walk' || role === 'run') && this.roles.idle !== undefined && base.length === 1 && base[0]!.name === this.roles.idle
    this.clips.play(name, { once, immediate, handOver: once, fade: start ? START_FADE_SEC : undefined, startAt: role === 'walk' || role === 'run' ? inStep(this.clips, this.gait, name, rate, FADE_SEC) : undefined })
  }

  // loop

  private readonly step = (time: number): void => {
    const seconds = time / 1000
    const live = this.input.locked && this.started && !this.paused && this.model !== null && !this.stats.loading
    const minimised = windowState().minimized
    this.frames.frame(time, live && !minimised)
    if ((this.started && this.paused) || minimised) {
      this.lastTime = 0
      if (this.dirty && !minimised) {
        this.dirty = false
        this.placeCamera(true)
        this.draw()
      }
      if (seconds >= this.statsDue) {
        this.statsDue = seconds + 0.5
        this.emit(this.makeStats(this.stats.loading, this.stats.error))
      }
      return
    }
    const dt = this.lastTime === 0 ? 1 / 60 : Math.min(0.05, Math.max(0.001, seconds - this.lastTime))
    this.lastTime = seconds
    if (live) this.clock += dt
    this.update(dt, this.clock, live)
    this.draw()
    this.dirty = false
    if (seconds >= this.statsDue) {
      this.statsDue = seconds + 0.25
      this.emit(this.makeStats(this.stats.loading, this.stats.error))
    }
  }

  private draw(): void {
    this.renderer.render(this.scene, this.camera)
  }

  private update(dt: number, now: number, live: boolean): void {
    let fwd = 0, side = 0
    if (live) {
      for (const key of this.input.keys) {
        if (KEYS_FORWARD.has(key)) fwd += 1
        if (KEYS_BACK.has(key)) fwd -= 1
        if (KEYS_LEFT.has(key)) side -= 1
        if (KEYS_RIGHT.has(key)) side += 1
      }
    }
    const running = this.input.runMode
    const camForward = new THREE.Vector3(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw))
    // right = forward × up
    const camRight = new THREE.Vector3(-camForward.z, 0, camForward.x)
    const dir = camForward.multiplyScalar(fwd).add(camRight.multiplyScalar(side))
    const moving = dir.lengthSq() > 1e-6 && this.model !== null
    const walk = walkSpeedFor(this.height)
    const wanted = moving ? (running ? walk * 2.2 : walk) : 0
    // on the ground the walk / run clip limits the speed (pace.ts)
    const groundRole: ClipRole | null = this.clips !== null && this.grounded && now >= this.actionUntil ? (moving ? (running ? 'run' : 'walk') : 'idle') : null
    const paceClip = groundRole === 'walk' || groundRole === 'run' ? this.roles[groundRole] : undefined
    const decision = paceClip === undefined ? null : paceLocomotion(wanted, this.clipSpeeds.get(paceClip))
    const speed = decision !== null && decision.rate !== null ? decision.plannedSpeed : wanted
    this.pace = decision === null || paceClip === undefined ? null : { clip: paceClip, limited: decision.limited, plannedSpeed: decision.plannedSpeed }
    if (moving) {
      dir.normalize()
      const before = this.player.position.clone()
      let x = this.player.position.x + dir.x * speed * dt
      let z = this.player.position.z + dir.z * speed * dt
      ;[x, z] = resolveCollisions(x, z, this.radius, this.boxes, ARENA_HALF)
      this.player.position.x = x
      this.player.position.z = z
      this.distance += before.distanceTo(this.player.position)
      const wanted = Math.atan2(dir.x, dir.z)
      let delta = wanted - this.yaw
      while (delta > Math.PI) delta -= 2 * Math.PI
      while (delta < -Math.PI) delta += 2 * Math.PI
      this.yaw += delta * Math.min(1, dt * 14)
      this.player.rotation.y = this.yaw
    }
    this.speedNow = speed
    if (this.jumpQueued) {
      this.jumpQueued = false
      if (this.grounded && live) {
        this.velocityY = Math.sqrt(2 * GRAVITY * Math.max(0.3, 0.6 * this.height))
        this.grounded = false
        this.playRole('jump')
        this.actionUntil = now + Math.max(0.3, this.clips?.duration(this.roles.jump ?? '') ?? 0.5)
      }
    }
    if (!this.grounded) {
      this.velocityY -= GRAVITY * dt
      this.player.position.y += this.velocityY * dt
      if (this.player.position.y <= 0) {
        this.player.position.y = 0
        this.velocityY = 0
        this.grounded = true
      }
    }
    if (this.clips !== null) {
      if (groundRole !== null && this.grounded && now >= this.actionUntil) {
        this.playRole(groundRole, false, decision?.rate ?? 1)
        // after playRole, which resets the rate to 1
        if (paceClip !== undefined && decision !== null && decision.rate !== null) this.clips.setTimeScale(paceClip, decision.rate)
      }
      this.clips.update(dt)
      this.contact?.update(this.clips.evaluated(), this.grounded, dt)
      this.skirt?.update()
    } else if (this.model !== null) {
      const lean = moving ? -0.1 : 0
      this.holder.rotation.x += (lean - this.holder.rotation.x) * Math.min(1, dt * 8)
      const bob = moving ? Math.abs(Math.sin(now * (running ? 14 : 9))) * 0.03 * this.height : 0
      this.holder.position.y += (bob - this.holder.position.y) * Math.min(1, dt * 12)
    }
    // coins
    for (const coin of this.coins) {
      if (coin.taken) continue
      coin.mesh.rotation.y = now * 2
      coin.mesh.position.y = 0.7 + Math.sin(now * 3 + coin.x) * 0.08
      const dx = coin.x - this.player.position.x, dz = coin.z - this.player.position.z
      if (this.model !== null && dx * dx + dz * dz < (COIN_RADIUS + this.radius) ** 2 && this.player.position.y < 1.2) {
        coin.taken = true
        coin.mesh.visible = false
        this.emit(this.makeStats(this.stats.loading, this.stats.error))
      }
    }
    this.sun.target.position.copy(this.player.position)
    this.sun.position.set(this.player.position.x + 8, 14, this.player.position.z + 6)
    this.placeCamera(false, dt)
  }

  private placeCamera(snap: boolean, dt = 0): void {
    const target = new THREE.Vector3(this.player.position.x, this.player.position.y + this.height * 0.6, this.player.position.z)
    const distance = Math.min(16, Math.max(1.4, this.height * 3.2 * this.camZoom))
    const offset = new THREE.Vector3(Math.sin(this.camYaw) * Math.cos(this.camPitch), Math.sin(this.camPitch), Math.cos(this.camYaw) * Math.cos(this.camPitch)).multiplyScalar(distance)
    const wanted = target.clone().add(offset)
    if (wanted.y < 0.3) wanted.y = 0.3
    if (snap) this.camera.position.copy(wanted)
    else this.camera.position.lerp(wanted, 1 - Math.exp(-9 * dt))
    this.camera.lookAt(target)
  }

  private resize(): void {
    const width = Math.max(1, this.host.clientWidth)
    const height = Math.max(1, this.host.clientHeight)
    this.renderer.setSize(width, height, false)
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
    this.dirty = true
  }

  // input

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    const code = event.code
    if (code === 'Escape') {
      // keeps the shell from going back a page on Escape
      event.preventDefault()
      event.stopPropagation()
      this.input.release()
      return
    }
    if (code.startsWith('Shift')) {
      if (!event.repeat) this.input.toggleRun()
      event.preventDefault()
      return
    }
    if (!(this.input.locked && this.started && !this.paused)) return
    if (code === 'KeyR') {
      this.reset()
      event.preventDefault()
      return
    }
    if (code === 'KeyE' || code === 'KeyF') {
      if (this.clips !== null && this.roles.action !== undefined) {
        this.playRole('action')
        this.actionUntil = this.clock + this.clips.duration(this.roles.action)
      }
      event.preventDefault()
      return
    }
    if (code === 'Space') {
      if (!event.repeat) this.jumpQueued = true
      event.preventDefault()
      return
    }
    if (KEYS_FORWARD.has(code) || KEYS_BACK.has(code) || KEYS_LEFT.has(code) || KEYS_RIGHT.has(code)) {
      this.input.keys.add(code)
      event.preventDefault()
    }
  }

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    this.input.keys.delete(event.code)
  }

  private readonly onPointerDown = (event: PointerEvent): void => {
    this.canvas.focus()
    if (!this.input.locked && event.button === 0 && this.model !== null && !this.stats.loading) this.input.request()
    event.preventDefault()
  }

  private readonly onPointerMove = (event: PointerEvent): void => {
    this.input.move(event)
  }

  private readonly onWheel = (event: WheelEvent): void => {
    this.camZoom = Math.min(3, Math.max(0.45, this.camZoom * (event.deltaY > 0 ? 1.1 : 0.9)))
    this.dirty = true
    event.preventDefault()
  }

  private readonly onContextMenu = (event: MouseEvent): void => event.preventDefault()

  // stats

  private makeStats(loading: boolean, error: unknown): PlaygroundStats {
    return {
      loading,
      ready: !loading && this.model !== null,
      error,
      clips: loading ? [] : (this.clips?.names ?? []),
      roles: loading ? {} : this.roles,
      standIns: this.model?.standIns ?? [],
      clip: loading ? null : (this.clips?.currentName ?? null),
      coins: this.coins.filter((coin) => coin.taken).length,
      coinsTotal: this.coins.length,
      distance: this.distance,
      speed: this.speedNow,
      pace: this.pace,
      fps: this.frames.fps,
      timing: this.frames.timing(),
      height: this.height,
      fitScale: this.fitScale,
      locked: this.input.locked,
      lockPending: this.input.pending,
      lockRefused: this.input.refused,
      runMode: this.input.runMode,
      started: this.started,
      paused: this.paused
    }
  }

  private emit(stats: PlaygroundStats): void {
    this.stats = stats
    this.onStats(stats)
  }
}
