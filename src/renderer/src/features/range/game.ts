// 靶场: third-person shooting range on three.js. Moving freely the character turns to where it walks; aiming or
// firing turns it to the camera and it strafes.

import * as THREE from 'three'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import type { MotionsFile } from '@shared/motion/recipe'
import { disposeObjectTree, loadModel } from '@/viewer'
import type { LoadedModel, ModelFormat } from '@/viewer'
import { createStudioEnvironment } from '@/viewer/environment'
import { SkirtUpright } from '@/viewer/skirtUpright'
import { resolveCollisions, walkSpeedFor } from '../playground/engine'
import type { Box } from '../playground/engine'
import { ClipPlayer, FADE_SEC, START_FADE_SEC } from '../playground/clipPlayer'
import { inStep, readGaitPhases } from '../playground/gaitPhase'
import type { GaitPhase } from '../playground/gaitPhase'
import { BODY_SPEED_SHARE, ContactFloor, LIFT_SPEED_SHARE, MAX_LIFT_SHARE, floorClips, solePoints } from '../playground/contactFloor'
import { FrameStats } from '../playground/frameStats'
import type { FrameTiming } from '../playground/frameStats'
import { LockInput } from '../playground/lockInput'
import { releaseContext } from '../playground/stageLife'
import { bodyLayerSplit, handBone, hipsBone, locomotionNaturalSpeed, preparePlayer, removeRootTravel, upperBodyClip } from '../playground/player'
import { paceLocomotion } from '../playground/pace'
import type { NaturalSpeed } from '../playground/pace'
import { windowState } from '@/lib/windowState'
import type { PreparedPlayer } from '../playground/player'
import { BOT, PLAYER_HP, TRIGGER_FREE, WEAPONS, WEAPON_IDS, accuracy, clampToArena, emptyScore, moveTrigger, newWeaponState, pelletDirections, popupIsUp, pullTrigger, rangeLayout, readButtons, rayBox, rayCylinder, rayDisc, rayRimExit, reloadPace, ringScore, spreadDegrees, startReload, stepBot, swingHits, targetPositionAt, tickWeapon, triggerHeld, tryFire, weaponSpec } from './logic'
import type { RangeBox, RangeScore, TargetSpec, TriggerSources, WeaponId, WeaponSpec, WeaponState } from './logic'
import { foreEndPoint, reachElbow, stockReach } from './supportArm'
import { CLIP_WORDS, guessableClips, isOneShot } from '@shared/motion/clipWords'

export type RangeRole = 'idle' | 'walk' | 'run' | 'back' | 'strafeLeft' | 'strafeRight' | 'jump' | 'aim' | 'fire' | 'reload' | 'melee' | 'hit' | 'death'

export const RANGE_ROLES: readonly RangeRole[] = ['idle', 'walk', 'run', 'back', 'strafeLeft', 'strafeRight', 'jump', 'aim', 'fire', 'reload', 'melee', 'hit', 'death']

// Priority order, first match wins. Death and hit come before the attacks ("Headshot Death"), and a melee clip needs
// an attack word ("Katana Idle" is an idle).
const RANGE_WORDS: ReadonlyArray<readonly [RangeRole, RegExp]> = [
  ['reload', CLIP_WORDS.reload],
  ['death', CLIP_WORDS.death],
  ['hit', CLIP_WORDS.hit],
  ['fire', CLIP_WORDS.fire],
  ['melee', CLIP_WORDS.melee],
  ['jump', CLIP_WORDS.jump],
  ['strafeLeft', /strafe.*left|left.*strafe|左侧?([移走]|平移|横移|移動)/i],
  ['strafeRight', /strafe.*right|right.*strafe|右侧?([移走]|平移|横移|移動)/i],
  ['back', /backward|back\b|reverse|后[退走撤]|後退|後ろ|倒[退走]|向后/i],
  ['run', CLIP_WORDS.run],
  ['walk', CLIP_WORDS.walk],
  ['walk', /strafe|侧移|平移|横移/i],
  ['aim', /\baim|瞄准|照準|エイム/i],
  ['aim', /rifle|pistol|gun|crouch|枪|銃|ライフル|ピストル|蹲|しゃがみ/i],
  ['idle', CLIP_WORDS.idle],
  ['idle', CLIP_WORDS.stand]
]

const ONCE_ROLES: ReadonlySet<RangeRole> = new Set(['reload', 'death', 'hit', 'fire', 'melee', 'jump'])

/**
 * Maps clips to roles by name, each clip used once. run and walk stand in for each other, aim for a missing idle,
 * other roles stay empty. Without any match the first neutral clips become idle and walk.
 */
function classifyRangeClips(names: readonly string[]): Partial<Record<RangeRole, string>> {
  const roles: Partial<Record<RangeRole, string>> = {}
  const taken = new Set<string>()
  const armed = /rifle|pistol|gun|shoot|aim|枪|銃|射|瞄准|照準|ライフル|ピストル/i
  for (const [role, re] of RANGE_WORDS) {
    if (roles[role] !== undefined) continue
    const free = names.filter((name) => re.test(name) && !taken.has(name) && (ONCE_ROLES.has(role) || !isOneShot(name)))
    const hit = free.find((name) => armed.test(name)) ?? free[0]
    if (hit !== undefined) {
      roles[role] = hit
      taken.add(hit)
    }
  }
  if (names.length > 0 && roles.idle === undefined && roles.aim === undefined && roles.walk === undefined) {
    const free = guessableClips(names, taken)
    if (free[0] !== undefined) roles.idle = free[0]
    if (free[1] !== undefined) roles.walk = free[1]
  }
  if (roles.idle === undefined && roles.aim !== undefined) roles.idle = roles.aim
  if (roles.walk === undefined && roles.run !== undefined) roles.walk = roles.run
  if (roles.run === undefined && roles.walk !== undefined) roles.run = roles.walk
  return roles
}

export interface RangeStats {
  loading: boolean
  /** The wanted model is on stage. */
  ready: boolean
  /** What the last load threw, null = no error. */
  error: unknown
  clips: string[]
  roles: Partial<Record<RangeRole, string>>
  standIns: string[]
  clip: string | null
  weapon: WeaponId
  ammo: number
  reserve: number
  reloading: boolean
  score: RangeScore
  accuracy: number
  targetsUp: number
  targetsTotal: number
  enemies: number
  hp: number
  maxHp: number
  /** Game clock (ms) of the last damage taken, 0 = none. */
  hurtAt: number
  dead: boolean
  /** Game clock (ms) of the last hit, 0 = none, and its score. */
  lastHitAt: number
  lastHitScore: number
  /** Locomotion pace of this frame; null when standing. `max-rate`: the clip cannot play fast enough. */
  pace: { clip: string; limited: 'max-rate' | null; plannedSpeed: number } | null
  /** Cone half-angle of the next shot and vertical field of view, degrees. */
  spread: number
  fov: number
  fps: number
  timing: FrameTiming
  locked: boolean
  lockPending: boolean
  lockRefused: boolean
  runMode: boolean
  aiming: boolean
  aimMode: boolean
  height: number
  fitScale: number
  /** Game clock in ms, stops while paused. */
  clockMs: number
  started: boolean
  paused: boolean
}

export interface RangeOptions {
  onStats: (stats: RangeStats) => void
  faceSmoothing: boolean
  training: RangeTraining
}

/** Roles that `locomotionRole` picks. */
type GroundRole = Exclude<RangeRole, 'jump' | 'fire' | 'melee' | 'hit' | 'reload' | 'death'>

export interface RangeTraining {
  bots: boolean
  invincible: boolean
}

// constants

const GRAVITY = 20
const KEYS_FORWARD = new Set(['KeyW', 'ArrowUp'])
const KEYS_BACK = new Set(['KeyS', 'ArrowDown'])
const KEYS_LEFT = new Set(['KeyA', 'ArrowLeft'])
const KEYS_RIGHT = new Set(['KeyD', 'ArrowRight'])
const LOOK_SPEED = 0.0022
const TRACER_MS = 90
const FLASH_MS = 55
const SWING_DELAY_MS = 130
const AIM_HOLD_MS = 1400
const PARTICLES = 420
const FOV = 60
const RESPAWN_MS = 3000
/** Clips that move the arms off the gun. The procedural aim fades out by their weight. */
const ARMS_TAKEN_BY: readonly RangeRole[] = ['reload', 'hit', 'death', 'melee']
/** Shortest return of the arms to the procedural aim. */
const ARMS_RETURN_SEC = 0.1
const RELOAD_ENTER_SEC = 0.12
/** Fade-in of the firing pose from the hip. */
const FIRE_ENTER_SEC = 0.14
/** Height of the arena wall, m. */
const RIM_TOP = 8
const ACCENT = 0x3fd0ff
const ACCENT_WARM = 0xff7a3d
const BOT_EYE = 0xff3355

interface Target {
  spec: TargetSpec
  group: THREE.Group
  body: THREE.Object3D
  hp: number
  down: boolean
  downAt: number
  respawnAt: number
  centre: THREE.Vector3
  glow: THREE.MeshStandardMaterial | null
}

interface Bot {
  index: number
  group: THREE.Group
  body: THREE.MeshStandardMaterial
  materials: THREE.MeshStandardMaterial[]
  x: number
  z: number
  hp: number
  down: boolean
  downAt: number
  /** Respawn time, 0 = up. */
  spawnAt: number
  nextSwingAt: number
  lungeAt: number
  hitAt: number
  phase: number
}

interface Tracer {
  line: THREE.Line
  until: number
}

interface Particle {
  life: number
  velocity: THREE.Vector3
}

interface Arm {
  upper: THREE.Object3D | null
  lower: THREE.Object3D | null
  hand: THREE.Object3D | null
}

function canvasTexture(size: number, draw: (context: CanvasRenderingContext2D, size: number) => void): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const context = canvas.getContext('2d')
  if (context) draw(context, size)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 4
  return texture
}

function floorTexture(): THREE.CanvasTexture {
  const texture = canvasTexture(512, (c, size) => {
    c.fillStyle = '#0a0e17'
    c.fillRect(0, 0, size, size)
    // grid lines about 1 m apart
    const cells = 4
    c.strokeStyle = 'rgba(63, 208, 255, 0.34)'
    c.lineWidth = 3
    for (let i = 0; i <= cells; i++) {
      const p = (i * size) / cells
      c.beginPath()
      c.moveTo(p, 0)
      c.lineTo(p, size)
      c.moveTo(0, p)
      c.lineTo(size, p)
      c.stroke()
    }
  })
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping
  texture.repeat.set(12, 12)
  texture.anisotropy = 8
  return texture
}

function plateTexture(): THREE.CanvasTexture {
  return canvasTexture(256, (c, size) => {
    const centre = size / 2
    const rings: Array<[number, string]> = [
      [1, '#f3f4f6'],
      [0.75, '#111827'],
      [0.5, '#f3f4f6'],
      [0.25, '#ff3b3b']
    ]
    for (const [share, colour] of rings) {
      c.fillStyle = colour
      c.beginPath()
      c.arc(centre, centre, centre * share, 0, Math.PI * 2)
      c.fill()
    }
  })
}

function silhouetteTexture(): THREE.CanvasTexture {
  return canvasTexture(256, (c, size) => {
    c.fillStyle = '#1a2130'
    c.fillRect(0, 0, size, size)
    c.strokeStyle = '#3fd0ff'
    c.lineWidth = 8
    c.strokeRect(4, 4, size - 8, size - 8)
    c.fillStyle = '#e5e7eb'
    c.beginPath()
    c.arc(size / 2, size * 0.24, size * 0.12, 0, Math.PI * 2)
    c.fill()
    c.beginPath()
    c.moveTo(size * 0.3, size * 0.38)
    c.lineTo(size * 0.7, size * 0.38)
    c.lineTo(size * 0.78, size)
    c.lineTo(size * 0.22, size)
    c.closePath()
    c.fill()
    c.strokeStyle = '#ff3b3b'
    c.lineWidth = 6
    c.beginPath()
    c.arc(size / 2, size * 0.56, size * 0.1, 0, Math.PI * 2)
    c.stroke()
  })
}

// weapon meshes

/** Stock of a long gun: where it runs behind the grip, `front` to `full` in gun units. */
export interface WeaponStock {
  mesh: THREE.Mesh
  front: number
  full: number
}

function fitStock(stock: WeaponStock, reach: number): void {
  const rear = Math.min(stock.full, Math.max(stock.front + 1e-4, reach))
  stock.mesh.scale.z = (rear - stock.front) / (stock.full - stock.front)
  stock.mesh.position.z = -(stock.front + rear) / 2
}

/** Points along +Z with the grip at the origin; `muzzle` marks the tip. */
function buildWeapon(spec: WeaponSpec): { group: THREE.Group; muzzle: THREE.Object3D; stock: WeaponStock | null; disposables: Array<{ dispose(): void }> } {
  const group = new THREE.Group()
  group.name = `weapon:${spec.id}`
  const disposables: Array<{ dispose(): void }> = []
  const metal = new THREE.MeshStandardMaterial({ color: spec.colour, roughness: 0.45, metalness: 0.75 })
  const dark = new THREE.MeshStandardMaterial({ color: 0x1b1e24, roughness: 0.6, metalness: 0.5 })
  const grip = new THREE.MeshStandardMaterial({ color: 0x2a2320, roughness: 0.9, metalness: 0.05 })
  const glow = new THREE.MeshStandardMaterial({ color: ACCENT, emissive: ACCENT, emissiveIntensity: 2.2, roughness: 0.4 })
  disposables.push(metal, dark, grip, glow)
  const add = (geometry: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, z: number, rx = 0): THREE.Mesh => {
    const mesh = new THREE.Mesh(geometry, material)
    mesh.position.set(x, y, z)
    mesh.rotation.x = rx
    mesh.castShadow = true
    group.add(mesh)
    disposables.push(geometry)
    return mesh
  }
  const [w, h, d] = spec.body
  const muzzle = new THREE.Object3D()
  let stock: WeaponStock | null = null
  if (spec.kind === 'gun') {
    add(new THREE.BoxGeometry(w, h, d), metal, 0, h / 2 + 0.03, d / 2)
    add(new THREE.CylinderGeometry(w * 0.35, w * 0.35, spec.barrel, 10), dark, 0, h * 0.75 + 0.03, d + spec.barrel / 2, Math.PI / 2)
    add(new THREE.BoxGeometry(w * 0.8, h * 1.1, w * 1.2), grip, 0, -h * 0.3, d * 0.25)
    if (spec.magazine > 6) add(new THREE.BoxGeometry(w * 0.7, h * 0.9, w * 1.1), dark, 0, -h * 0.25, d * 0.6)
    add(new THREE.BoxGeometry(w * 0.4, h * 0.35, w * 0.4), dark, 0, h + 0.05, d * 0.8)
    add(new THREE.BoxGeometry(w * 1.04, h * 0.12, d * 0.6), glow, 0, h * 0.5 + 0.03, d * 0.55)
    if (spec.id === 'sniper') add(new THREE.CylinderGeometry(w * 0.5, w * 0.5, d * 0.5, 10), dark, 0, h + 0.06, d * 0.5, Math.PI / 2)
    if (spec.id === 'shotgun' || spec.id === 'rifle' || spec.id === 'sniper') {
      // the stock: from 0.05 d to 0.55 d behind the grip
      stock = { mesh: add(new THREE.BoxGeometry(w * 0.9, h * 0.8, d * 0.5), grip, 0, h * 0.4, -d * 0.3), front: d * 0.05, full: d * 0.55 }
    }
    muzzle.position.set(0, h * 0.75 + 0.03, d + spec.barrel)
  } else {
    // handle, guard, blade with a glowing edge
    add(new THREE.CylinderGeometry(0.012, 0.014, 0.12, 8), grip, 0, 0, 0, Math.PI / 2)
    add(new THREE.BoxGeometry(0.05, 0.05, 0.008), dark, 0, 0, 0.06)
    add(new THREE.BoxGeometry(w, h, spec.barrel), metal, 0, 0, 0.065 + spec.barrel / 2)
    add(new THREE.BoxGeometry(w * 1.2, h * 0.25, spec.barrel * 0.96), glow, 0, h * 0.45, 0.065 + spec.barrel / 2)
    muzzle.position.set(0, 0, 0.065 + spec.barrel)
  }
  group.add(muzzle)
  return { group, muzzle, stock, disposables }
}

// the game

/** Turns +Z onto `direction`, keeping +Y up. */
function lookAlong(direction: THREE.Vector3): THREE.Quaternion {
  const up = Math.abs(direction.y) > 0.98 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0)
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(direction, new THREE.Vector3(0, 0, 0), up))
}

export class RangeGame {
  readonly scene = new THREE.Scene()
  readonly camera: THREE.PerspectiveCamera
  private readonly renderer: THREE.WebGLRenderer
  private readonly composer: EffectComposer
  private readonly bloom: UnrealBloomPass
  private readonly player = new THREE.Group()
  private readonly holder = new THREE.Group()
  private readonly ring: THREE.Mesh
  private readonly sun: THREE.DirectionalLight
  private readonly flash: THREE.PointLight
  private readonly flashMesh: THREE.Mesh
  private readonly layout = rangeLayout()
  private readonly boxes: Box[]
  private readonly targets: Target[] = []
  private readonly bots: Bot[] = []
  private readonly tracers: Tracer[] = []
  private readonly particles: Particle[] = []
  private readonly particleGeometry: THREE.BufferGeometry
  private readonly particlePositions: Float32Array
  private readonly disposables: Array<{ dispose(): void }> = []
  private readonly host: HTMLElement
  private readonly observer: ResizeObserver
  private readonly onStats: (stats: RangeStats) => void
  private readonly faceSmoothing: boolean
  private readonly weaponStates = new Map<WeaponId, WeaponState>()
  private readonly random = Math.random
  private readonly botBody: THREE.MeshStandardMaterial
  private readonly botEye: THREE.MeshStandardMaterial
  private readonly botRing: THREE.MeshStandardMaterial
  private model: PreparedPlayer | null = null
  private clips: ClipPlayer | null = null
  /** Authored speed of the locomotion clips, m/s. */
  private clipSpeeds = new Map<string, NaturalSpeed>()
  private pace: RangeStats['pace'] = null
  /** role → name of the upper-body cut of its clip */
  private overlayNames = new Map<RangeRole, string>()
  private skirt: SkirtUpright | null = null
  private contact: ContactFloor | null = null
  private gait = new Map<string, GaitPhase>()
  private roles: Partial<Record<RangeRole, string>> = {}
  private arms: { R: Arm; L: Arm } = { R: { upper: null, lower: null, hand: null }, L: { upper: null, lower: null, hand: null } }
  private socket: THREE.Group | null = null
  private socketRest = new THREE.Quaternion()
  private readonly restDirection = new THREE.Vector3()
  private weaponGroup: THREE.Group | null = null
  private weaponMuzzle: THREE.Object3D | null = null
  private weaponDisposables: Array<{ dispose(): void }> = []
  private weaponStock: WeaponStock | null = null
  private weaponId: WeaponId = 'rifle'
  private radius = 0.3
  private height = 1.7
  private fitScale = 1
  private velocityY = 0
  private grounded = true
  private jumpQueued = false
  private camYaw = 0
  private camPitch = 0.04
  private recoilKick = 0
  private trigger: TriggerSources = TRIGGER_FREE
  private triggerPressed = false
  private meleeQueued = false
  private swingDueAt = 0
  private aiming = false
  private aimHoldUntil = 0
  private aimPose = 0
  /** Weight of the procedural aim, less what other clips take of the arms. */
  private armsAim = 0
  // three skips bones whose mixed value did not change, so the turned arm bones are reset before each mixer step
  private readonly turned = new Map<THREE.Object3D, THREE.Quaternion>()
  private moving = false
  private running = false
  private readonly input: LockInput
  private readonly frames = new FrameStats()
  /** Draw one frame while paused (resize, changed setting). */
  private dirty = true
  private botsEnabled = false
  private invincible = true
  /** 0 = free camera, 1 = over the shoulder */
  private aimBlend = 0
  private actionUntil = 0
  private flashUntil = 0
  private loadToken = 0
  private loadController: AbortController | null = null
  private lastTime = 0
  /** Game seconds, stops while paused. */
  private clock = 0
  private gameMs = 0
  private started = false
  private paused = false
  private startAt = 0
  private statsDue = 0
  private score = emptyScore()
  private lastHitAt = 0
  private lastHitScore = 0
  private hp = PLAYER_HP
  private hurtAt = 0
  private botScale = 1
  private dead = false
  private respawnAt = 0
  private stats: RangeStats
  private readonly plateMaterial: THREE.MeshStandardMaterial
  private readonly silhouetteMaterial: THREE.MeshStandardMaterial
  private readonly aimDirection = new THREE.Vector3(0, 0, -1)

  constructor(readonly canvas: HTMLCanvasElement, options: RangeOptions) {
    this.host = canvas.parentElement!
    this.onStats = options.onStats
    this.faceSmoothing = options.faceSmoothing
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5))
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFShadowMap
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.0
    this.scene.background = new THREE.Color(0x04060c)
    this.scene.fog = new THREE.Fog(0x04060c, 30, 90)
    this.camera = new THREE.PerspectiveCamera(FOV, 1, 0.05, 260)
    const environment = createStudioEnvironment(this.renderer)
    this.scene.environment = environment.texture
    this.scene.environmentIntensity = 0.3
    this.disposables.push(environment)
    this.composer = new EffectComposer(this.renderer)
    this.composer.addPass(new RenderPass(this.scene, this.camera))
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.32, 0.35, 0.9)
    this.composer.addPass(this.bloom)
    this.composer.addPass(new OutputPass())

    this.scene.add(new THREE.HemisphereLight(0x5a7fbf, 0x0c1018, 0.6))
    this.sun = new THREE.DirectionalLight(0xdfe9ff, 1.3)
    this.sun.position.set(6, 18, 10)
    this.sun.castShadow = true
    this.sun.shadow.mapSize.set(2048, 2048)
    this.sun.shadow.camera.near = 1
    this.sun.shadow.camera.far = 90
    this.sun.shadow.camera.left = this.sun.shadow.camera.bottom = -30
    this.sun.shadow.camera.right = this.sun.shadow.camera.top = 30
    this.sun.shadow.bias = -0.0004
    this.scene.add(this.sun, this.sun.target)
    this.flash = new THREE.PointLight(0xffb060, 0, 6, 2)
    this.scene.add(this.flash)
    const flashGeometry = new THREE.SphereGeometry(0.06, 8, 8)
    const flashMaterial = new THREE.MeshBasicMaterial({ color: 0xffd080 })
    this.flashMesh = new THREE.Mesh(flashGeometry, flashMaterial)
    this.flashMesh.visible = false
    this.scene.add(this.flashMesh)
    this.disposables.push(flashGeometry, flashMaterial)

    // arena
    const radius = this.layout.radius
    const floorGeometry = new THREE.CircleGeometry(radius + 1.5, 72)
    floorGeometry.rotateX(-Math.PI / 2)
    const floorTex = floorTexture()
    floorTex.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy())
    const floorMaterial = new THREE.MeshStandardMaterial({ map: floorTex, emissiveMap: floorTex, emissive: 0xffffff, emissiveIntensity: 0.32, roughness: 0.7, metalness: 0.2 })
    const floor = new THREE.Mesh(floorGeometry, floorMaterial)
    floor.receiveShadow = true
    this.scene.add(floor)
    this.disposables.push(floorGeometry, floorMaterial, floorTex)
    const wallGeometry = new THREE.CylinderGeometry(radius + 1.5, radius + 1.5, 8, 72, 1, true)
    const wallMaterial = new THREE.MeshStandardMaterial({ color: 0x0b0f1a, roughness: 0.9, metalness: 0.2, side: THREE.BackSide })
    const wall = new THREE.Mesh(wallGeometry, wallMaterial)
    wall.position.y = 4
    this.scene.add(wall)
    this.disposables.push(wallGeometry, wallMaterial)
    const ringMaterial = new THREE.MeshStandardMaterial({ color: ACCENT, emissive: ACCENT, emissiveIntensity: 1.5, roughness: 0.3 })
    const warmRingMaterial = new THREE.MeshStandardMaterial({ color: ACCENT_WARM, emissive: ACCENT_WARM, emissiveIntensity: 1.4, roughness: 0.3 })
    // ground ring under the player, below the bloom threshold
    const footRingMaterial = new THREE.MeshBasicMaterial({ color: 0x8a4a2a, transparent: true, opacity: 0.32, depthWrite: false })
    this.disposables.push(ringMaterial, warmRingMaterial, footRingMaterial)
    for (const [y, warm] of [[0.06, false], [3.2, true], [7.6, false]] as Array<[number, boolean]>) {
      const geometry = new THREE.TorusGeometry(radius + 1.45, 0.05, 8, 96)
      geometry.rotateX(Math.PI / 2)
      const ring = new THREE.Mesh(geometry, warm ? warmRingMaterial : ringMaterial)
      ring.position.y = y
      this.scene.add(ring)
      this.disposables.push(geometry)
    }
    const barGeometry = new THREE.BoxGeometry(0.08, 6.5, 0.08)
    this.disposables.push(barGeometry)
    for (let i = 0; i < 24; i++) {
      const angle = (i / 24) * Math.PI * 2
      const bar = new THREE.Mesh(barGeometry, i % 6 === 0 ? warmRingMaterial : ringMaterial)
      bar.position.set(Math.cos(angle) * (radius + 1.4), 3.4, Math.sin(angle) * (radius + 1.4))
      this.scene.add(bar)
    }
    this.boxes = []
    for (const box of this.layout.boxes) this.addBox(box, ringMaterial)
    for (const [x, z] of [[-12, -6], [12, -6], [-12, 8], [12, 8]]) {
      const lamp = new THREE.PointLight(ACCENT, 10, 20, 1.6)
      lamp.position.set(x!, 5.5, z!)
      this.scene.add(lamp)
    }
    const ringGeometry = new THREE.TorusGeometry(0.5, 0.009, 6, 64)
    ringGeometry.rotateX(Math.PI / 2)
    this.ring = new THREE.Mesh(ringGeometry, footRingMaterial)
    this.ring.position.y = 0.03
    this.scene.add(this.ring)
    this.disposables.push(ringGeometry)

    this.plateMaterial = new THREE.MeshStandardMaterial({ map: plateTexture(), roughness: 0.7, side: THREE.DoubleSide })
    this.silhouetteMaterial = new THREE.MeshStandardMaterial({ map: silhouetteTexture(), roughness: 0.8, side: THREE.DoubleSide })
    this.disposables.push(this.plateMaterial, this.silhouetteMaterial)
    for (const spec of this.layout.targets) this.addTarget(spec, ringMaterial)

    this.botBody = new THREE.MeshStandardMaterial({ color: 0x8e99ad, roughness: 0.35, metalness: 0.55 })
    this.botEye = new THREE.MeshStandardMaterial({ color: BOT_EYE, emissive: BOT_EYE, emissiveIntensity: 4, roughness: 0.3 })
    this.botRing = new THREE.MeshStandardMaterial({ color: BOT_EYE, emissive: BOT_EYE, emissiveIntensity: 1.8, roughness: 0.3 })
    this.disposables.push(this.botBody, this.botEye, this.botRing)
    for (let i = 0; i < BOT.alive; i++) this.addBot(i)

    this.particlePositions = new Float32Array(PARTICLES * 3)
    this.particleGeometry = new THREE.BufferGeometry()
    this.particleGeometry.setAttribute('position', new THREE.BufferAttribute(this.particlePositions, 3))
    const particleMaterial = new THREE.PointsMaterial({ color: 0xffc070, size: 0.07, transparent: true, opacity: 0.95, depthWrite: false })
    const points = new THREE.Points(this.particleGeometry, particleMaterial)
    points.frustumCulled = false
    this.scene.add(points)
    this.disposables.push(this.particleGeometry, particleMaterial)
    for (let i = 0; i < PARTICLES; i++) this.particles.push({ life: 0, velocity: new THREE.Vector3() })

    this.player.add(this.holder)
    this.scene.add(this.player)
    for (const spec of WEAPONS) this.weaponStates.set(spec.id, newWeaponState(spec))
    this.botsEnabled = options.training.bots
    this.invincible = options.training.invincible
    this.input = new LockInput(canvas, {
      onEngage: () => this.engage(),
      onRelease: () => this.release(),
      onLook: (dx, dy) => {
        this.camYaw -= dx * LOOK_SPEED
        this.camPitch = Math.min(1.1, Math.max(-0.5, this.camPitch + dy * LOOK_SPEED))
      },
      onChange: () => {
        this.dirty = true
        this.emit(this.makeStats(this.stats.loading, this.stats.error))
      }
    })
    this.stats = this.makeStats(false, null)
    this.reset()

    canvas.tabIndex = 0
    canvas.style.outline = 'none'
    canvas.addEventListener('keydown', this.onKeyDown)
    canvas.addEventListener('keyup', this.onKeyUp)
    canvas.addEventListener('pointerdown', this.onPointerDown)
    canvas.addEventListener('pointermove', this.onPointerMove)
    canvas.addEventListener('pointerup', this.onPointerUp)
    canvas.addEventListener('pointercancel', this.onPointerUp)
    canvas.addEventListener('wheel', this.onWheel, { passive: false })
    canvas.addEventListener('contextmenu', this.onContextMenu)
    this.observer = new ResizeObserver(() => this.resize())
    this.observer.observe(this.host)
    this.resize()
    this.placeCamera(true)
    this.renderer.setAnimationLoop(this.step)
  }

  // public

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
    this.adopt(loaded, motions)
  }

  private adopt(loaded: LoadedModel, motions: MotionsFile | null): void {
    this.unloadModel()
    this.actionUntil = 0
    const prepared = preparePlayer(loaded, { faceSmoothing: this.faceSmoothing, motions })
    this.model = prepared
    this.fitScale = prepared.fitScale
    this.holder.scale.setScalar(this.fitScale)
    this.holder.add(prepared.root)
    this.height = prepared.height
    this.radius = prepared.radius
    this.roles = classifyRangeClips(prepared.clips.map((clip) => clip.name))
    if (prepared.clips.length > 0) {
      // remove root travel from locomotion clips (Mixamo runs without In Place)
      const hips = hipsBone(prepared)
      this.clipSpeeds.clear()
      const locomotion: RangeRole[] = ['walk', 'run', 'back', 'strafeLeft', 'strafeRight']
      const clips = prepared.clips.map((clip) => {
        if (hips === null || !locomotion.some((role) => this.roles[role] === clip.name)) return clip
        const levelled = removeRootTravel(clip, hips, prepared.root, 0.02)
        const sideways = this.roles.strafeLeft === clip.name || this.roles.strafeRight === clip.name
        const speed = locomotionNaturalSpeed(clip, prepared, levelled?.travel ?? null, sideways ? 'lateral' : 'forward')
        if (speed !== null) this.clipSpeeds.set(clip.name, speed)
        return levelled === null ? clip : levelled.clip
      })
      this.clips = new ClipPlayer(prepared.root, clips)
      // base clips split into lower and upper body, so an overlay can own the arms
      const split = bodyLayerSplit(prepared)
      if (split !== null) this.clips.setLayers(split)
      this.overlayNames.clear()
      for (const role of ['fire', 'reload'] as const) {
        const name = this.roles[role]
        const source = name === undefined ? undefined : clips.find((clip) => clip.name === name)
        if (source === undefined) continue
        const upper = upperBodyClip(source, prepared, `${name}#upper`)
        if (upper === null) continue
        this.clips.addClip(upper)
        this.overlayNames.set(role, upper.name)
      }
      const points = solePoints(prepared.root, this.player, prepared.graph, prepared.rest?.bones ?? null, this.height)
      this.gait = readGaitPhases(prepared.root, this.player, prepared.graph, prepared.rest?.bones ?? null, this.height, clips.filter((clip) => clip.name === this.roles.walk || clip.name === this.roles.run))
      if (points.length > 0) {
        const ground = floorClips([this.roles.idle, this.roles.aim], (['walk', 'run', 'back', 'strafeLeft', 'strafeRight'] as const).map((role) => this.roles[role]), (name) => this.clipSpeeds.get(name)?.source === 'declared' || this.gait.has(name))
        this.contact = new ContactFloor(points, this.player, this.holder, MAX_LIFT_SHARE * this.height, LIFT_SPEED_SHARE * this.height, hipsBone(prepared), BODY_SPEED_SHARE * this.height)
        this.contact.sample(prepared.root, clips.filter((clip) => ground.has(clip.name)))
      }
      this.playRole('idle', true)
      this.skirt = SkirtUpright.attach(prepared.root)
    }
    this.findArms(prepared)
    this.attachSocket(prepared)
    this.setWeapon(this.weaponId)
    const ringScale = Math.max(0.5, this.radius + 0.2) / 0.5
    this.ring.scale.set(ringScale, 1, ringScale)
    this.botScale = Math.min(1.2, Math.max(0.55, this.height / 1.7))
    this.player.position.y = 0
    this.velocityY = 0
    this.grounded = true
    // the pose of a paused stage
    this.clips?.update(0)
    this.orientWeapon()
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
    this.contact?.reset()
    const [x, z] = this.layout.start
    this.player.position.set(x, 0, z)
    this.player.rotation.y = Math.PI
    this.velocityY = 0
    this.grounded = true
    this.camYaw = 0
    this.camPitch = 0.04
    this.recoilKick = 0
    this.aimHoldUntil = 0
    this.aimBlend = 0
    this.input.resetRun()
    this.score = emptyScore()
    this.startAt = this.gameMs
    this.actionUntil = 0
    this.restoreTurned()
    this.clips?.stopAll(this.clipFor('idle'))
    this.lastHitAt = 0
    this.lastHitScore = 0
    this.hp = PLAYER_HP
    this.hurtAt = 0
    this.dead = false
    this.respawnAt = 0
    this.holder.rotation.set(0, 0, 0)
    for (const spec of WEAPONS) this.weaponStates.set(spec.id, newWeaponState(spec))
    for (const target of this.targets) this.raise(target)
    const nowMs = this.clock * 1000
    this.benchBots(nowMs, 2500, 1800)
    this.placeCamera(true)
    this.dirty = true
    this.emit(this.makeStats(this.stats.loading, this.stats.error))
  }

  setTraining(training: RangeTraining): void {
    const botsChanged = training.bots !== this.botsEnabled
    this.botsEnabled = training.bots
    this.invincible = training.invincible
    if (botsChanged) this.benchBots(this.clock * 1000, 2500, 1800)
    this.dirty = true
    this.emit(this.makeStats(this.stats.loading, this.stats.error))
  }

  /** Bots return after `base + index × step` ms when the sentries are on. */
  private benchBots(nowMs: number, base: number, step: number): void {
    for (const bot of this.bots) this.benchBot(bot, this.botsEnabled ? nowMs + base + bot.index * step : Number.POSITIVE_INFINITY)
  }

  resetFrames(): void {
    this.frames.reset()
    this.emit(this.makeStats(this.stats.loading, this.stats.error))
  }

  setWeapon(id: WeaponId): void {
    this.weaponId = id
    const spec = weaponSpec(id)
    if (this.weaponGroup !== null) {
      this.weaponGroup.parent?.remove(this.weaponGroup)
      for (const item of this.weaponDisposables) item.dispose()
      this.weaponGroup = null
      this.weaponMuzzle = null
      this.weaponStock = null
      this.weaponDisposables = []
    }
    if (this.socket === null) return
    const built = buildWeapon(spec)
    // undo the fit scale to size the weapon in metres, then scale it to the character (1.7 m = full size)
    const unit = (1 / Math.max(1e-6, this.fitScale * this.modelUnitScale())) * Math.min(1.3, Math.max(0.4, this.height / 1.7))
    built.group.scale.setScalar(unit)
    this.socket.add(built.group)
    this.weaponGroup = built.group
    this.weaponMuzzle = built.muzzle
    this.weaponDisposables = built.disposables
    this.weaponStock = built.stock
    this.orientWeapon()
    this.dirty = true
    this.emit(this.makeStats(this.stats.loading, this.stats.error))
  }

  focus(): void {
    this.canvas.focus()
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
    canvas.removeEventListener('pointerup', this.onPointerUp)
    canvas.removeEventListener('pointercancel', this.onPointerUp)
    canvas.removeEventListener('wheel', this.onWheel)
    canvas.removeEventListener('contextmenu', this.onContextMenu)
    this.input.dispose()
    this.unloadModel()
    for (const target of this.targets) disposeObjectTree(target.group)
    for (const bot of this.bots) disposeObjectTree(bot.group)
    for (const tracer of this.tracers) {
      tracer.line.geometry.dispose()
      ;(tracer.line.material as THREE.Material).dispose()
    }
    for (const item of this.disposables) item.dispose()
    // EffectComposer.dispose() (three r186) frees just its two buffers, the passes need their own dispose
    this.sun.dispose()
    for (const pass of this.composer.passes) pass.dispose()
    this.composer.dispose()
    this.renderer.dispose()
    releaseContext(this.renderer)
  }

  private abortLoad(): void {
    if (this.loadController === null) return
    this.loadController.abort()
    this.loadController = null
  }

  // scene building

  private addBox(box: RangeBox, strip: THREE.Material): void {
    const geometry = new THREE.BoxGeometry(box.hw * 2, box.hh * 2, box.hd * 2)
    const material = new THREE.MeshStandardMaterial({ color: box.colour, roughness: 0.6, metalness: 0.35 })
    const mesh = new THREE.Mesh(geometry, material)
    mesh.position.set(box.x, box.y, box.z)
    mesh.castShadow = mesh.receiveShadow = true
    this.scene.add(mesh)
    this.disposables.push(geometry, material)
    if (box.lit) {
      const capGeometry = new THREE.BoxGeometry(box.hw * 2 + 0.04, 0.04, box.hd * 2 + 0.04)
      const cap = new THREE.Mesh(capGeometry, strip)
      cap.position.set(box.x, box.y + box.hh + 0.02, box.z)
      this.scene.add(cap)
      this.disposables.push(capGeometry)
      if (box.hh > 2) {
        const barGeometry = new THREE.BoxGeometry(0.05, box.hh * 2, 0.05)
        this.disposables.push(barGeometry)
        for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
          const bar = new THREE.Mesh(barGeometry, strip)
          bar.position.set(box.x + sx! * box.hw, box.y, box.z + sz! * box.hd)
          this.scene.add(bar)
        }
      }
    }
    this.boxes.push({ x: box.x, z: box.z, hw: box.hw, hd: box.hd, h: box.hh * 2, color: box.colour })
  }

  private addTarget(spec: TargetSpec, strip: THREE.Material): void {
    const group = new THREE.Group()
    group.name = `target:${spec.id}`
    let body: THREE.Object3D
    let glow: THREE.MeshStandardMaterial | null = null
    if (spec.kind === 'plate' || spec.kind === 'mover') {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, spec.y, 8), new THREE.MeshStandardMaterial({ color: 0x3b4452, roughness: 0.7, metalness: 0.4 }))
      post.position.y = spec.y / 2
      post.castShadow = true
      group.add(post)
      const disc = new THREE.Mesh(new THREE.CircleGeometry(spec.radius, 40), this.plateMaterial)
      const rim = new THREE.Mesh(new THREE.TorusGeometry(spec.radius + 0.03, 0.025, 8, 48), strip)
      const pivot = new THREE.Group()
      pivot.position.y = spec.y - spec.radius
      disc.position.y = spec.radius
      rim.position.y = spec.radius
      disc.castShadow = true
      pivot.add(disc, rim)
      group.add(pivot)
      body = pivot
      if (spec.kind === 'mover') {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(spec.amplitude * 2 + 1, 0.06, 0.06), new THREE.MeshStandardMaterial({ color: 0x6b7280, roughness: 0.5, metalness: 0.6 }))
        rail.position.set(spec.x, 0.03, spec.z)
        this.scene.add(rail)
      }
    } else if (spec.kind === 'popup') {
      const board = new THREE.Mesh(new THREE.PlaneGeometry(spec.radius * 2, spec.radius * 2.6), this.silhouetteMaterial)
      board.position.y = spec.radius * 1.3
      board.castShadow = true
      group.add(board)
      body = board
    } else {
      glow = new THREE.MeshStandardMaterial({ color: ACCENT, emissive: ACCENT, emissiveIntensity: 2.6, roughness: 0.3 })
      const core = new THREE.Mesh(new THREE.CylinderGeometry(spec.radius * 0.7, spec.radius * 0.7, 1.1, 16), glow)
      core.position.y = 0.75
      const base = new THREE.Mesh(new THREE.CylinderGeometry(spec.radius, spec.radius, 0.2, 16), new THREE.MeshStandardMaterial({ color: 0x1b2230, roughness: 0.5, metalness: 0.6 }))
      base.position.y = 0.1
      const cap = base.clone()
      cap.position.y = 1.4
      const pivot = new THREE.Group()
      pivot.add(core, base, cap)
      group.add(pivot)
      body = pivot
    }
    group.position.set(spec.x, spec.kind === 'plate' || spec.kind === 'mover' ? 0 : spec.y, spec.z)
    this.scene.add(group)
    this.targets.push({ spec, group, body, hp: spec.hp, down: false, downAt: 0, respawnAt: 0, centre: new THREE.Vector3(spec.x, spec.y, spec.z), glow })
  }

  private addBot(index: number): void {
    const group = new THREE.Group()
    group.name = `bot:${index}`
    const body = this.botBody.clone()
    const eyeMaterial = this.botEye.clone()
    const ringMaterial = this.botRing.clone()
    for (const material of [body, eyeMaterial, ringMaterial]) material.transparent = true
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(BOT.radius * 0.75, 0.7, 4, 12), body)
    torso.position.y = 0.95
    torso.castShadow = true
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.22, 14, 10), body)
    head.position.y = 1.55
    head.castShadow = true
    const eye = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.05, 0.06), eyeMaterial)
    eye.position.set(0, 1.57, 0.2)
    const visor = new THREE.Mesh(new THREE.TorusGeometry(0.225, 0.02, 6, 32), eyeMaterial)
    visor.rotation.x = Math.PI / 2
    visor.position.y = 1.57
    group.add(visor)
    const core = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.2, 0.06), eyeMaterial)
    core.position.set(0, 1.05, BOT.radius * 0.75)
    const shoulders = new THREE.Mesh(new THREE.TorusGeometry(BOT.radius * 0.95, 0.025, 6, 32), ringMaterial)
    shoulders.rotation.x = Math.PI / 2
    shoulders.position.y = 1.32
    const ring = new THREE.Mesh(new THREE.TorusGeometry(BOT.radius + 0.08, 0.02, 6, 32), ringMaterial)
    ring.rotation.x = Math.PI / 2
    ring.position.y = 0.04
    const armGeometry = new THREE.BoxGeometry(0.12, 0.6, 0.12)
    for (const side of [-1, 1]) {
      const arm = new THREE.Mesh(armGeometry, body)
      arm.position.set(side * (BOT.radius * 0.75 + 0.1), 0.95, 0)
      arm.castShadow = true
      group.add(arm)
    }
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.05, 0.5), ringMaterial)
    blade.position.set(BOT.radius * 0.75 + 0.1, 0.65, 0.35)
    group.add(torso, head, eye, core, shoulders, ring, blade)
    group.visible = false
    this.scene.add(group)
    this.disposables.push(body, eyeMaterial, ringMaterial)
    this.bots.push({ index, group, body, materials: [body, eyeMaterial, ringMaterial], x: 0, z: 0, hp: BOT.hp, down: false, downAt: 0, spawnAt: 1e12, nextSwingAt: 0, lungeAt: 0, hitAt: 0, phase: this.random() * Math.PI * 2 })
  }

  private raise(target: Target): void {
    target.down = false
    target.hp = target.spec.hp
    target.body.rotation.set(0, 0, 0)
    target.body.scale.setScalar(1)
    target.group.visible = true
    if (target.glow !== null) target.glow.emissiveIntensity = 2.6
  }

  private knock(target: Target, now: number): void {
    target.down = true
    target.downAt = now
    target.respawnAt = now + target.spec.respawnMs
    this.score.downed++
  }

  private benchBot(bot: Bot, spawnAt: number): void {
    bot.down = false
    bot.hp = BOT.hp
    bot.spawnAt = spawnAt
    bot.group.visible = false
    bot.group.rotation.set(0, 0, 0)
    bot.group.position.y = 0
    const spawn = this.layout.spawns[(bot.index * 3 + Math.floor(this.random() * 2)) % this.layout.spawns.length] ?? [0, -20]
    bot.x = spawn[0]
    bot.z = spawn[1]
  }

  // the player

  private modelUnitScale(): number {
    // world scale of the hand bone relative to the holder (FBX armatures of 0.01, models in cm)
    if (this.socket === null) return 1
    const scale = new THREE.Vector3()
    this.socket.parent?.getWorldScale(scale)
    const holderScale = new THREE.Vector3()
    this.holder.getWorldScale(holderScale)
    return holderScale.x > 1e-9 ? scale.x / holderScale.x : 1
  }

  private findArms(player: PreparedPlayer): void {
    this.arms = { R: { upper: null, lower: null, hand: null }, L: { upper: null, lower: null, hand: null } }
    if (player.graph === null || player.rest === null) return
    for (const side of ['R', 'L'] as const) {
      const pick = (role: 'upperArm' | 'lowerArm' | 'hand'): THREE.Object3D | null => {
        const joint = player.graph!.joints.find((entry) => entry.role === role && entry.side === side && !entry.helper)
        return joint === undefined ? null : (player.rest!.bones[joint.index] ?? null)
      }
      this.arms[side] = { upper: pick('upperArm'), lower: pick('lowerArm'), hand: pick('hand') }
    }
  }

  private attachSocket(player: PreparedPlayer): void {
    const socket = new THREE.Group()
    socket.name = 'weapon-socket'
    const hand = handBone(player)
    if (hand !== null) {
      hand.bone.add(socket)
      hand.bone.updateWorldMatrix(true, false)
      // at rest the weapon lies along the forearm (wrist → fingers)
      const worldQuaternion = hand.bone.getWorldQuaternion(new THREE.Quaternion())
      const rootQuaternion = player.root.getWorldQuaternion(new THREE.Quaternion())
      const directionWorld = hand.direction.clone().applyQuaternion(rootQuaternion).normalize()
      const aim = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), directionWorld)
      socket.quaternion.copy(worldQuaternion.clone().invert().multiply(aim))
      this.socketRest.copy(socket.quaternion)
      const boneScale = hand.bone.getWorldScale(new THREE.Vector3()).x
      // grip a little past the wrist, or at the end of a forearm without a hand
      const rootScale = player.root.getWorldScale(new THREE.Vector3()).x
      const forward = (0.06 * this.height) / Math.max(1e-6, boneScale) + (hand.along * rootScale) / Math.max(1e-6, boneScale)
      socket.position.set(0, 0, 0).add(new THREE.Vector3(0, 0, forward).applyQuaternion(socket.quaternion))
    } else {
      // no hand (prop, 神经元 rig): in front of the chest
      this.holder.add(socket)
      socket.position.set(0.22 * this.height, 0.62 * this.height, 0.25 * this.height)
      socket.scale.setScalar(1 / Math.max(1e-6, this.fitScale))
      this.socketRest.identity()
    }
    this.socket = socket
  }

  private unloadModel(): void {
    this.skirt?.dispose()
    this.skirt = null
    this.contact = null
    this.gait = new Map()
    this.clips?.dispose()
    this.clips = null
    this.roles = {}
    this.pace = null
    this.turned.clear()
    this.overlayNames.clear()
    if (this.weaponGroup !== null) {
      this.weaponGroup.parent?.remove(this.weaponGroup)
      for (const item of this.weaponDisposables) item.dispose()
      this.weaponGroup = null
      this.weaponMuzzle = null
      this.weaponStock = null
      this.weaponDisposables = []
    }
    this.socket?.parent?.remove(this.socket)
    this.socket = null
    this.arms = { R: { upper: null, lower: null, hand: null }, L: { upper: null, lower: null, hand: null } }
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

  private clipFor(role: GroundRole | 'jump'): string | undefined {
    const own = this.roles[role]
    if (own !== undefined) return own
    switch (role) {
      case 'aim':
      case 'jump':
        return this.roles.idle
      case 'strafeLeft':
      case 'strafeRight':
      case 'back':
        return this.roles.walk
      default:
        return undefined
    }
  }

  /** `rate`: playback rate the walk / run will have, 1 = as authored. */
  private playRole(role: GroundRole | 'jump', immediate = false, rate = 1): void {
    const name = this.clipFor(role)
    if (this.clips === null) return
    if (name === undefined) {
      if ((role === 'idle' || role === 'aim') && this.clips.evaluated().base.length > 0) this.clips.stopBase()
      return
    }
    const once = role === 'jump' && this.roles.jump === name
    // a start from standing fades over START_FADE_SEC, a jump comes in from the run as it is
    const standing = [this.clipFor('idle'), this.clipFor('aim')].filter((n) => n !== undefined)
    const base = this.clips.evaluated().base.filter((entry) => entry.share > 1e-4)
    const start = (role === 'walk' || role === 'run') && base.length === 1 && standing.includes(base[0]!.name)
    this.clips.play(name, { once, immediate, handOver: role === 'jump', fade: start ? START_FADE_SEC : undefined, startAt: role === 'walk' || role === 'run' ? inStep(this.clips, this.gait, name, rate, FADE_SEC) : undefined })
  }

  /** Weight (0..1) of the character's own aim clip in the current pose. */
  private aimClipShare(): number {
    const aim = this.roles.aim
    if (aim === undefined || this.clips === null) return 0
    return this.clips.evaluated().base.find((b) => b.name === aim)?.share ?? 0
  }

  private playOnce(role: RangeRole, fallbackMs: number): void {
    const name = this.roles[role]
    if (this.clips === null || name === undefined || !this.clips.has(name)) {
      if (role !== 'death') this.holder.rotation.x = role === 'melee' ? 0.12 : role === 'hit' ? -0.1 : -0.04
      return
    }
    const overlay = this.overlayNames.get(role)
    if (overlay !== undefined || this.clips.evaluated().base.length === 0) this.restoreTurned()
    if (overlay !== undefined) {
      this.clips.playOverlay(overlay, role === 'fire' ? { enter: FIRE_ENTER_SEC * (1 - this.aimClipShare()) } : {})
      return
    }
    this.clips.play(name, { once: true, immediate: true })
    this.actionUntil = this.clock + Math.max(0.08, this.clips.duration(name) || fallbackMs / 1000)
  }

  private playReload(spec: WeaponSpec): void {
    const overlay = this.overlayNames.get('reload')
    if (overlay !== undefined && this.clips !== null) {
      this.restoreTurned()
      this.clips.playOverlay(overlay, { timeScale: reloadPace(this.clips.duration(overlay), spec.reloadMs), enter: RELOAD_ENTER_SEC })
      return
    }
    this.playOnce('reload', spec.reloadMs)
  }

  private inAimMode(nowMs: number): boolean {
    return this.aiming || nowMs < this.aimHoldUntil
  }

  // shooting

  private weaponState(): WeaponState {
    return this.weaponStates.get(this.weaponId)!
  }

  private muzzlePosition(out: THREE.Vector3): THREE.Vector3 {
    if (this.weaponMuzzle !== null) return this.weaponMuzzle.getWorldPosition(out)
    return out.set(this.player.position.x, this.player.position.y + this.height * 0.6, this.player.position.z)
  }

  private fire(trigger: 'press' | 'hold', nowMs: number): void {
    if (this.dead) return
    const spec = weaponSpec(this.weaponId)
    const state = this.weaponState()
    if (spec.kind === 'melee') {
      if (trigger !== 'press') return
      if (tryFire(spec, state, nowMs, 'press') === 0) return
      this.swingDueAt = nowMs + SWING_DELAY_MS
      this.aimHoldUntil = nowMs + AIM_HOLD_MS
      this.playOnce('melee', 500)
      return
    }
    const { pellets, reloadStarted } = pullTrigger(spec, state, nowMs, trigger)
    if (reloadStarted) this.playReload(spec)
    if (pellets === 0) return
    this.aimHoldUntil = nowMs + AIM_HOLD_MS
    this.score.shots++
    const spread = spreadDegrees(spec, state, this.moving, this.aiming)
    const forward = this.camera.getWorldDirection(new THREE.Vector3())
    const directions = pelletDirections([forward.x, forward.y, forward.z], [0, 1, 0], spread, pellets, this.random)
    const toPlayer = new THREE.Vector3(this.player.position.x, this.player.position.y + this.height * 0.75, this.player.position.z).sub(this.camera.position).dot(forward)
    const origin = this.camera.position.clone().add(forward.clone().multiplyScalar(Math.max(0, toPlayer)))
    const muzzle = this.muzzlePosition(new THREE.Vector3())
    let hitTarget = false
    for (const direction of directions) {
      const hit = this.resolveShot([origin.x, origin.y, origin.z], direction, spec, nowMs)
      const end = hit?.point ?? new THREE.Vector3(origin.x + direction[0] * spec.range, origin.y + direction[1] * spec.range, origin.z + direction[2] * spec.range)
      this.addTracer(muzzle, end, nowMs)
      if (hit !== null) {
        if (hit.target) hitTarget = true
        this.spark(end, hit.strong ? 36 : 8, hit.strong ? 4 : 2.2)
      }
    }
    if (hitTarget) this.score.hits++
    this.recoilKick += (spec.recoil * Math.PI) / 180
    this.flashUntil = nowMs + FLASH_MS
    this.flash.position.copy(muzzle)
    this.flashMesh.position.copy(muzzle)
    this.playOnce('fire', 250)
    this.emit(this.makeStats(this.stats.loading, this.stats.error))
  }

  private resolveShot(origin: [number, number, number], direction: [number, number, number], spec: WeaponSpec, nowMs: number): { point: THREE.Vector3; strong: boolean; target: boolean } | null {
    const at = (distance: number): THREE.Vector3 => new THREE.Vector3(origin[0] + direction[0] * distance, origin[1] + direction[1] * distance, origin[2] + direction[2] * distance)
    let best: { distance: number; target: Target | null; bot: Bot | null; point: THREE.Vector3; off: number } | null = null
    for (const box of this.layout.boxes) {
      const distance = rayBox(origin, direction, box, spec.range)
      if (distance !== null && (best === null || distance < best.distance)) best = { distance, target: null, bot: null, point: at(distance), off: 0 }
    }
    const rim = rayRimExit(origin, direction, this.layout.radius + 1.4, RIM_TOP, spec.range)
    if (rim !== null && (best === null || rim < best.distance)) best = { distance: rim, target: null, bot: null, point: at(rim), off: 0 }
    const seconds = nowMs / 1000
    for (const target of this.targets) {
      if (target.down) continue
      const spec2 = target.spec
      if (spec2.kind === 'popup' && !popupIsUp(spec2, seconds)) continue
      const centre = target.centre
      let candidate: { distance: number; point: THREE.Vector3; off: number } | null = null
      if (spec2.kind === 'plate' || spec2.kind === 'mover' || spec2.kind === 'popup') {
        const radius = spec2.kind === 'popup' ? spec2.radius * 1.3 : spec2.radius
        const centreY = spec2.kind === 'popup' ? centre.y + spec2.radius * 1.3 : centre.y
        const hit = rayDisc(origin, direction, [centre.x, centreY, centre.z], radius, spec.range)
        if (hit !== null) candidate = { distance: hit.distance, point: new THREE.Vector3(...hit.point), off: hit.off }
      } else {
        const distance = rayCylinder(origin, direction, [centre.x, centre.y, centre.z], spec2.radius, 1.5, spec.range)
        if (distance !== null) candidate = { distance, point: at(distance), off: 0 }
      }
      if (candidate !== null && (best === null || candidate.distance < best.distance)) best = { ...candidate, target, bot: null }
    }
    for (const bot of this.bots) {
      if (bot.down || bot.spawnAt !== 0) continue
      const distance = rayCylinder(origin, direction, [bot.x, 0, bot.z], BOT.radius * this.botScale, BOT.height * this.botScale, spec.range)
      if (distance !== null && (best === null || distance < best.distance)) best = { distance, target: null, bot, point: at(distance), off: 0 }
    }
    if (best === null) return null
    if (best.bot !== null) {
      const killed = this.hurtBot(best.bot, spec.damage, nowMs)
      return { point: best.point, strong: killed, target: true }
    }
    if (best.target === null) return { point: best.point, strong: false, target: false }
    const scored = this.damage(best.target, spec.damage, best.off, nowMs)
    return { point: best.point, strong: scored >= 5, target: true }
  }

  private damage(target: Target, amount: number, off: number, nowMs: number): number {
    const spec = target.spec
    let points = 0
    if (spec.kind === 'plate' || spec.kind === 'mover' || spec.kind === 'popup') {
      const ring = spec.kind === 'popup' ? 5 : ringScore(off, spec.radius)
      points = ring * spec.score
      if (ring > this.score.bestRing) this.score.bestRing = ring
      this.knock(target, nowMs)
    } else {
      target.hp -= amount
      if (target.glow !== null) target.glow.emissiveIntensity = 0.6 + 2 * Math.max(0, target.hp / spec.hp)
      if (target.hp <= 0) {
        points = spec.score * 10
        this.knock(target, nowMs)
        const centre = target.centre.clone().add(new THREE.Vector3(0, 0.75, 0))
        this.spark(centre, 140, 7)
        this.flash.position.copy(centre)
        this.flashUntil = nowMs + 140
        target.group.visible = false
      } else {
        points = 1
      }
    }
    this.score.score += points
    this.lastHitAt = nowMs
    this.lastHitScore = points
    return points
  }

  private hurtBot(bot: Bot, amount: number, nowMs: number): boolean {
    bot.hp -= amount
    bot.hitAt = nowMs
    let points = 2
    let killed = false
    if (bot.hp <= 0) {
      bot.down = true
      bot.downAt = nowMs
      bot.spawnAt = 0
      points = BOT.score
      killed = true
      this.score.kills++
      this.spark(new THREE.Vector3(bot.x, this.botScale, bot.z), 90, 5)
    }
    this.score.score += points
    this.lastHitAt = nowMs
    this.lastHitScore = points
    return killed
  }

  private swing(nowMs: number): void {
    const spec = weaponSpec(this.weaponId)
    const reach = (spec.kind === 'melee' ? spec.range : weaponSpec('knife').range) + this.radius
    const arc = spec.kind === 'melee' ? spec.arc : weaponSpec('knife').arc
    const damageDealt = spec.kind === 'melee' ? spec.damage : weaponSpec('knife').damage
    const yaw = this.player.rotation.y
    const things = [
      ...this.targets.filter((t) => !t.down && popupIsUp(t.spec, nowMs / 1000)).map((t) => ({ id: t.spec.id, x: t.centre.x, z: t.centre.z, radius: t.spec.radius })),
      ...this.bots.filter((b) => !b.down && b.spawnAt === 0).map((b) => ({ id: `bot:${b.index}`, x: b.x, z: b.z, radius: BOT.radius * this.botScale }))
    ]
    const hits = swingHits({ x: this.player.position.x, z: this.player.position.z, yaw }, things, reach, arc)
    let any = false
    for (const id of hits) {
      if (id.startsWith('bot:')) {
        const bot = this.bots[Number(id.slice(4))]
        if (bot === undefined) continue
        any = true
        this.hurtBot(bot, damageDealt, nowMs)
        this.spark(new THREE.Vector3(bot.x, 1.1 * this.botScale, bot.z), 14, 2.5)
        continue
      }
      const target = this.targets.find((t) => t.spec.id === id)
      if (target === undefined) continue
      any = true
      this.damage(target, damageDealt, 0, nowMs)
      this.spark(target.centre.clone().add(new THREE.Vector3(0, 1, 0)), 14, 2.5)
    }
    if (any) this.score.hits++
    this.score.shots++
  }

  private addTracer(from: THREE.Vector3, to: THREE.Vector3, nowMs: number): void {
    let tracer = this.tracers.find((t) => t.until <= nowMs)
    if (tracer === undefined) {
      if (this.tracers.length >= 24) tracer = this.tracers[0]!
      else {
        const geometry = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()])
        const material = new THREE.LineBasicMaterial({ color: 0xfff1b0, transparent: true, opacity: 0.9 })
        const line = new THREE.Line(geometry, material)
        line.frustumCulled = false
        this.scene.add(line)
        tracer = { line, until: 0 }
        this.tracers.push(tracer)
      }
    }
    const position = tracer.line.geometry.getAttribute('position') as THREE.BufferAttribute
    position.setXYZ(0, from.x, from.y, from.z)
    position.setXYZ(1, to.x, to.y, to.z)
    position.needsUpdate = true
    tracer.line.visible = true
    tracer.until = nowMs + TRACER_MS
  }

  private spark(at: THREE.Vector3, count: number, speed: number): void {
    let spawned = 0
    for (let i = 0; i < PARTICLES && spawned < count; i++) {
      const particle = this.particles[i]!
      if (particle.life > 0) continue
      particle.life = 0.35 + this.random() * 0.4
      particle.velocity.set(this.random() - 0.5, this.random() * 0.8 + 0.2, this.random() - 0.5).normalize().multiplyScalar(speed * (0.5 + this.random()))
      this.particlePositions[i * 3] = at.x
      this.particlePositions[i * 3 + 1] = at.y
      this.particlePositions[i * 3 + 2] = at.z
      spawned++
    }
  }

  // loop

  private readonly step = (time: number): void => {
    const seconds = time / 1000
    const running = this.started && !this.paused && this.model !== null && !this.stats.loading
    const minimised = windowState().minimized
    this.frames.frame(time, running && !minimised)
    if ((this.started && this.paused) || minimised) {
      this.lastTime = 0
      if (this.dirty && !minimised) {
        this.dirty = false
        this.placeCamera(true)
        this.draw(0)
      }
      if (seconds >= this.statsDue) {
        this.statsDue = seconds + 0.5
        this.emit(this.makeStats(this.stats.loading, this.stats.error))
      }
      return
    }
    const dt = this.lastTime === 0 ? 1 / 60 : Math.min(0.05, Math.max(0.001, seconds - this.lastTime))
    this.lastTime = seconds
    if (running) this.gameMs += dt * 1000
    this.clock = this.gameMs / 1000
    this.update(dt, this.clock, this.gameMs, running)
    this.draw(dt)
    this.dirty = false
    if (seconds >= this.statsDue) {
      this.statsDue = seconds + 0.25
      this.emit(this.makeStats(this.stats.loading, this.stats.error))
    }
  }

  private draw(dt: number): void {
    this.composer.render(dt)
  }

  private engage(): void {
    if (this.model === null) return
    if (!this.started) {
      this.started = true
      this.startAt = this.gameMs
    }
    this.paused = false
    this.lastTime = 0
    this.dirty = true
    this.canvas.focus()
  }

  private release(): void {
    this.trigger = TRIGGER_FREE
    this.triggerPressed = false
    this.meleeQueued = false
    this.jumpQueued = false
    this.aiming = false
    if (this.started) this.paused = true
    this.dirty = true
  }

  private update(dt: number, now: number, nowMs: number, running: boolean): void {
    if (!running) {
      this.input.keys.clear()
      this.trigger = TRIGGER_FREE
      this.triggerPressed = false
      this.meleeQueued = false
      this.jumpQueued = false
      this.moving = false
      this.restoreTurned()
      this.clips?.update(dt)
      if (this.clips !== null) this.contact?.update(this.clips.evaluated(), this.grounded && !this.dead, dt)
      this.skirt?.update()
      this.orientWeapon()
      this.fitWeaponStock()
      this.ring.position.x = this.player.position.x
      this.ring.position.z = this.player.position.z
      this.placeCamera(false, dt)
      return
    }
    // weapons: finish reloads, cool down, keep automatics firing
    const spec = weaponSpec(this.weaponId)
    tickWeapon(spec, this.weaponState(), nowMs)
    if (this.triggerPressed) {
      this.triggerPressed = false
      this.fire('press', nowMs)
    } else if (triggerHeld(this.trigger)) {
      this.fire('hold', nowMs)
    }
    if (this.meleeQueued) {
      this.meleeQueued = false
      if (spec.kind === 'melee') this.fire('press', nowMs)
      else if (!this.dead) {
        // melee with a gun in hand uses the knife's rules
        const knife = weaponSpec('knife')
        const state = this.weaponStates.get('knife')!
        if (tryFire(knife, state, nowMs, 'press') > 0) {
          this.swingDueAt = nowMs + SWING_DELAY_MS
          this.aimHoldUntil = nowMs + AIM_HOLD_MS
          this.playOnce('melee', 500)
        }
      }
    }
    if (this.swingDueAt > 0 && nowMs >= this.swingDueAt) {
      this.swingDueAt = 0
      this.swing(nowMs)
    }
    const aimMode = this.inAimMode(nowMs)
    // movement in the camera's frame
    let fwd = 0
    let side = 0
    if (!this.dead) {
      for (const key of this.input.keys) {
        if (KEYS_FORWARD.has(key)) fwd += 1
        if (KEYS_BACK.has(key)) fwd -= 1
        if (KEYS_LEFT.has(key)) side -= 1
        if (KEYS_RIGHT.has(key)) side += 1
      }
    }
    this.running = this.input.runMode && !aimMode
    const camForward = new THREE.Vector3(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw))
    // right = forward × up
    const camRight = new THREE.Vector3(-camForward.z, 0, camForward.x)
    const dir = camForward.clone().multiplyScalar(fwd).add(camRight.multiplyScalar(side))
    this.moving = dir.lengthSq() > 1e-6
    const walk = walkSpeedFor(this.height) * 1.15
    const wantedSpeed = this.moving ? (this.running ? walk * 2.2 : walk * (this.aiming ? 0.65 : aimMode ? 0.85 : 1)) : 0
    const facing = aimMode || !this.moving ? (aimMode ? this.camYaw + Math.PI : this.player.rotation.y) : Math.atan2(dir.x, dir.z)
    let delta = facing - this.player.rotation.y
    while (delta > Math.PI) delta -= 2 * Math.PI
    while (delta < -Math.PI) delta += 2 * Math.PI
    this.player.rotation.y += delta * Math.min(1, dt * (aimMode ? 20 : 11))
    // the ground clip playing this frame limits the speed (pace.ts); jumps and one-shots do not
    if (this.moving) dir.normalize()
    const groundRole = this.clips !== null && this.grounded && now > this.actionUntil && !this.dead ? this.locomotionRole(aimMode, dir) : null
    const paceClip = groundRole !== null && this.moving ? this.clipFor(groundRole) : undefined
    const decision = paceClip === undefined ? null : paceLocomotion(wantedSpeed, this.clipSpeeds.get(paceClip))
    const speed = decision !== null && decision.rate !== null ? decision.plannedSpeed : wantedSpeed
    this.pace = decision === null || paceClip === undefined ? null : { clip: paceClip, limited: decision.limited, plannedSpeed: decision.plannedSpeed }
    if (this.moving) {
      let x = this.player.position.x + dir.x * speed * dt
      let z = this.player.position.z + dir.z * speed * dt
      ;[x, z] = this.pushOut(x, z, this.radius)
      this.player.position.x = x
      this.player.position.z = z
    }
    this.restoreTurned()
    if (this.jumpQueued) {
      this.jumpQueued = false
      if (this.grounded && !this.dead) {
        this.velocityY = Math.sqrt(2 * GRAVITY * Math.max(0.3, 0.55 * this.height))
        this.grounded = false
        this.playRole('jump')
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
    const aimTarget = this.dead ? 0 : aimMode && spec.kind === 'gun' ? 1 : 0
    const aimBefore = this.aimPose
    this.aimPose += (aimTarget - this.aimPose) * Math.min(1, dt * 9)
    this.camera.getWorldDirection(this.aimDirection)
    if (this.clips !== null) {
      if (groundRole !== null && this.grounded && now > this.actionUntil && !this.dead) {
        this.playRole(groundRole, false, decision?.rate ?? 1)
        // after playRole, which resets the rate to 1
        if (paceClip !== undefined && decision !== null && decision.rate !== null) this.clips.setTimeScale(paceClip, decision.rate)
      }
      this.clips.update(dt)
      this.contact?.update(this.clips.evaluated(), this.grounded && !this.dead, dt)
      const evaluated = this.clips.evaluated()
      const fireOverlay = this.overlayNames.get('fire')
      if (evaluated.phase === 'entering' && fireOverlay !== undefined && evaluated.lead === fireOverlay && this.aimPose > evaluated.ownership) {
        this.aimPose = Math.max(aimBefore, evaluated.ownership)
      }
      this.armsAim = this.armsWeight(dt)
      if (this.armsAim > 0.01 && this.roles.aim === undefined) this.aimArms(this.armsAim, spec)
      this.skirt?.update()
    } else {
      this.armsAim = this.aimPose
      const bob = this.moving ? Math.abs(Math.sin(now * (this.running ? 14 : 9))) * 0.03 * this.height : 0
      this.holder.position.y += (bob - this.holder.position.y) * Math.min(1, dt * 12)
    }
    this.orientWeapon()
    this.supportOnGun(spec)
    this.fitWeaponStock()
    const lie = this.dead && this.roles.death === undefined ? -1.45 : 0
    this.holder.rotation.x += (lie - this.holder.rotation.x) * Math.min(1, dt * (this.dead ? 6 : 10))
    this.ring.position.x = this.player.position.x
    this.ring.position.z = this.player.position.z
    // targets: movers slide, popups rise, fallen ones come back
    for (const target of this.targets) {
      const spec2 = target.spec
      const at = targetPositionAt(spec2, now)
      if (spec2.kind === 'mover') target.group.position.x = at[0]
      if (spec2.kind === 'popup') target.group.position.y = at[1]
      target.centre.set(target.group.position.x, spec2.kind === 'plate' || spec2.kind === 'mover' ? spec2.y : target.group.position.y, target.group.position.z)
      if (spec2.kind === 'cell' && !target.down && target.glow !== null) target.glow.emissiveIntensity = (0.6 + 2 * target.hp / spec2.hp) * (0.85 + 0.15 * Math.sin(now * 3 + target.spec.x))
      if (target.down) {
        const fall = Math.min(1, (nowMs - target.downAt) / 180)
        if (spec2.kind !== 'cell') target.body.rotation.x = -(Math.PI / 2) * fall
        if (nowMs >= target.respawnAt) this.raise(target)
      }
    }
    this.updateBots(dt, now, nowMs)
    // death and respawn
    if (this.dead && nowMs >= this.respawnAt) this.respawn(nowMs)
    for (const tracer of this.tracers) {
      if (!tracer.line.visible) continue
      const left = tracer.until - nowMs
      if (left <= 0) tracer.line.visible = false
      else (tracer.line.material as THREE.LineBasicMaterial).opacity = Math.min(0.9, left / TRACER_MS)
    }
    const flashing = nowMs < this.flashUntil
    this.flash.intensity = flashing ? 9 : 0
    this.flashMesh.visible = flashing
    if (flashing) {
      const muzzle = this.muzzlePosition(new THREE.Vector3())
      this.flash.position.copy(muzzle)
      this.flashMesh.position.copy(muzzle)
    }
    for (let i = 0; i < PARTICLES; i++) {
      const particle = this.particles[i]!
      if (particle.life <= 0) {
        this.particlePositions[i * 3 + 1] = -100
        continue
      }
      particle.life -= dt
      particle.velocity.y -= 9.8 * dt
      const base = i * 3
      this.particlePositions[base] = this.particlePositions[base]! + particle.velocity.x * dt
      this.particlePositions[base + 1] = this.particlePositions[base + 1]! + particle.velocity.y * dt
      this.particlePositions[base + 2] = this.particlePositions[base + 2]! + particle.velocity.z * dt
    }
    ;(this.particleGeometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true
    this.recoilKick *= Math.exp(-dt * 9)
    this.sun.target.position.copy(this.player.position)
    this.sun.position.set(this.player.position.x + 6, 18, this.player.position.z + 10)
    this.placeCamera(false, dt)
  }

  private locomotionRole(aimMode: boolean, dir: THREE.Vector3): GroundRole {
    if (!this.moving) return aimMode ? 'aim' : 'idle'
    if (!aimMode) return this.running ? 'run' : 'walk'
    // movement in the body's frame
    const fx = Math.sin(this.player.rotation.y)
    const fz = Math.cos(this.player.rotation.y)
    const ahead = dir.x * fx + dir.z * fz
    // body right = (−fz, 0, fx)
    const sideways = -dir.x * fz + dir.z * fx
    if (Math.abs(sideways) > Math.abs(ahead) + 0.2) return sideways > 0 ? 'strafeRight' : 'strafeLeft'
    return ahead < -0.3 ? 'back' : 'walk'
  }

  private pushOut(x: number, z: number, radius: number): [number, number] {
    const [bx, bz] = resolveCollisions(x, z, radius, this.boxes, this.layout.radius + 10)
    return clampToArena(bx, bz, this.layout.radius, radius + 0.6)
  }

  /** Arms toward the aim for a model without an aim clip, in world directions. */
  private aimArms(weight: number, spec: WeaponSpec): void {
    const aim = this.aimDirection
    const point = (bone: THREE.Object3D, child: THREE.Object3D, direction: THREE.Vector3): void => {
      const bonePosition = bone.getWorldPosition(new THREE.Vector3())
      const childPosition = child.getWorldPosition(new THREE.Vector3())
      const current = childPosition.sub(bonePosition)
      if (current.lengthSq() < 1e-10) return
      current.normalize()
      const delta = new THREE.Quaternion().setFromUnitVectors(current, direction)
      const world = bone.getWorldQuaternion(new THREE.Quaternion())
      const wantedWorld = delta.multiply(world)
      const parentWorld = bone.parent === null ? new THREE.Quaternion() : bone.parent.getWorldQuaternion(new THREE.Quaternion())
      const local = parentWorld.invert().multiply(wantedWorld)
      this.rememberTurned(bone)
      bone.quaternion.slerp(local, weight)
      bone.updateWorldMatrix(false, false)
    }
    const right = this.arms.R
    if (right.upper !== null && right.lower !== null) {
      const upperDirection = aim.clone().add(new THREE.Vector3(0, -0.35, 0)).normalize()
      point(right.upper, right.lower, upperDirection)
      if (right.hand !== null) point(right.lower, right.hand, aim)
    }
    const left = this.arms.L
    const twoHanded = spec.kind === 'gun' && spec.id !== 'pistol'
    if (twoHanded && left.upper !== null && left.lower !== null && right.lower !== null) {
      const grip = (right.hand ?? right.lower).getWorldPosition(new THREE.Vector3()).add(aim.clone().multiplyScalar(0.3 * this.height))
      const upperPosition = left.upper.getWorldPosition(new THREE.Vector3())
      const upperDirection = grip.clone().sub(upperPosition).normalize()
      point(left.upper, left.lower, upperDirection)
      if (left.hand !== null) {
        const lowerPosition = left.lower.getWorldPosition(new THREE.Vector3())
        point(left.lower, left.hand, grip.clone().sub(lowerPosition).normalize())
      }
    }
  }

  /** Support hand onto a two-handed gun, for characters with an aim clip. */
  private supportOnGun(spec: WeaponSpec): void {
    const left = this.arms.L
    if (this.armsAim < 0.01 || this.roles.aim === undefined || spec.kind !== 'gun' || spec.id === 'pistol') return
    if (left.upper === null || left.lower === null || left.hand === null || this.socket === null || this.weaponMuzzle === null) return
    const grip = this.socket.getWorldPosition(new THREE.Vector3())
    const axis = new THREE.Vector3(0, 0, 1).applyQuaternion(this.socket.getWorldQuaternion(new THREE.Quaternion())).normalize()
    const gunLength = this.weaponMuzzle.getWorldPosition(new THREE.Vector3()).sub(grip).dot(axis)
    if (!(gunLength > 0)) return
    const shoulder = left.upper.getWorldPosition(new THREE.Vector3())
    const elbow = left.lower.getWorldPosition(new THREE.Vector3())
    const wrist = left.hand.getWorldPosition(new THREE.Vector3())
    const target = foreEndPoint(wrist, grip, axis, gunLength)
    const reached = reachElbow(shoulder, elbow, wrist, target)
    this.turnBoneToward(left.upper, left.lower, reached.elbow.sub(shoulder), this.armsAim)
    const elbowNow = left.lower.getWorldPosition(new THREE.Vector3())
    this.turnBoneToward(left.lower, left.hand, reached.wrist.sub(elbowNow), this.armsAim)
  }

  /** Aim pose less the mixer weight of the ARMS_TAKEN_BY clips. Drops at once, returns over ARMS_RETURN_SEC. */
  private armsWeight(dt: number): number {
    const owners = this.armsOwners()
    const taken = owners.size === 0 || this.clips === null ? 0 : Math.min(1, this.clips.weightOf(owners))
    const want = this.aimPose * (1 - taken)
    return want <= this.armsAim ? want : Math.min(want, this.armsAim + dt / ARMS_RETURN_SEC)
  }

  private armsOwners(): Set<string> {
    const holding = new Set<string>()
    for (const role of RANGE_ROLES) {
      if (ARMS_TAKEN_BY.includes(role)) continue
      for (const name of [this.roles[role], this.overlayNames.get(role)]) if (name !== undefined) holding.add(name)
    }
    const owners = new Set<string>()
    for (const role of ARMS_TAKEN_BY) {
      for (const name of [this.roles[role], this.overlayNames.get(role)]) if (name !== undefined && !holding.has(name)) owners.add(name)
    }
    return owners
  }

  /** Turns `bone` by `weight` so that `child` lies along `direction` (world). */
  private turnBoneToward(bone: THREE.Object3D, child: THREE.Object3D, direction: THREE.Vector3, weight: number): void {
    if (direction.lengthSq() < 1e-12) return
    const bonePosition = bone.getWorldPosition(new THREE.Vector3())
    const current = child.getWorldPosition(new THREE.Vector3()).sub(bonePosition)
    if (current.lengthSq() < 1e-10) return
    const delta = new THREE.Quaternion().setFromUnitVectors(current.normalize(), direction.clone().normalize())
    const wantedWorld = delta.multiply(bone.getWorldQuaternion(new THREE.Quaternion()))
    const parentWorld = bone.parent === null ? new THREE.Quaternion() : bone.parent.getWorldQuaternion(new THREE.Quaternion())
    this.rememberTurned(bone)
    bone.quaternion.slerp(parentWorld.invert().multiply(wantedWorld), weight)
    bone.updateWorldMatrix(false, false)
  }

  private rememberTurned(bone: THREE.Object3D): void {
    if (!this.turned.has(bone)) this.turned.set(bone, bone.quaternion.clone())
  }

  private restoreTurned(): void {
    for (const [bone, pose] of this.turned) bone.quaternion.copy(pose)
    this.turned.clear()
  }

  // at rest from the gun hand through the support hand, or along the forearm; turned onto the aim while aiming
  private orientWeapon(): void {
    if (this.socket === null || this.socket.parent === null) return
    const inverse = this.socket.parent.getWorldQuaternion(new THREE.Quaternion()).invert()
    const rest = this.restAim(this.restDirection) ? inverse.clone().multiply(lookAlong(this.restDirection)) : this.socketRest
    if (this.aimPose < 0.005) {
      this.socket.quaternion.copy(rest)
      return
    }
    const local = inverse.multiply(lookAlong(this.aimDirection))
    this.socket.quaternion.copy(rest).slerp(local, this.aimPose)
  }

  /** While aiming, the butt goes back as far as the gun shoulder's joint. */
  private fitWeaponStock(): void {
    const stock = this.weaponStock
    if (stock === null) return
    const shoulder = this.arms.R.upper
    if (this.socket === null || this.weaponGroup === null || shoulder === null || this.aimPose < 0.005) {
      fitStock(stock, stock.full)
      return
    }
    this.weaponGroup.updateWorldMatrix(true, false)
    const grip = this.weaponGroup.getWorldPosition(new THREE.Vector3())
    const axis = new THREE.Vector3(0, 0, 1).applyQuaternion(this.weaponGroup.getWorldQuaternion(new THREE.Quaternion())).normalize()
    const unit = this.weaponGroup.getWorldScale(new THREE.Vector3()).z
    if (!(unit > 1e-9)) return
    const stub = stock.front + 0.3 * (stock.full - stock.front)
    const reach = stockReach(grip, axis, shoulder.getWorldPosition(new THREE.Vector3()), stock.full * unit, stub * unit) / unit
    fitStock(stock, stock.full + (reach - stock.full) * Math.min(1, this.aimPose))
  }

  /** World direction of the weapon at rest; false without an arm. */
  private restAim(out: THREE.Vector3): boolean {
    const hand = this.arms.R.hand
    const lower = this.arms.R.lower
    if (hand === null || lower === null) return false
    const grip = hand.getWorldPosition(new THREE.Vector3())
    const support = this.arms.L.hand
    if (support !== null && weaponSpec(this.weaponId).kind === 'gun') {
      const other = support.getWorldPosition(new THREE.Vector3())
      const span = other.distanceTo(grip)
      if (span > 0.08 * this.height && span < 0.5 * this.height) {
        out.copy(other).sub(grip).normalize()
        return true
      }
    }
    out.copy(grip).sub(lower.getWorldPosition(new THREE.Vector3()))
    if (out.lengthSq() < 1e-10) return false
    out.normalize()
    return true
  }

  private updateBots(dt: number, now: number, nowMs: number): void {
    if (!this.botsEnabled) return
    const player = { x: this.player.position.x, z: this.player.position.z }
    for (const bot of this.bots) {
      if (bot.spawnAt !== 0) {
        if (nowMs >= bot.spawnAt) {
          bot.spawnAt = 0
          bot.group.visible = true
          bot.group.scale.setScalar(this.botScale)
          bot.group.position.set(bot.x, 0, bot.z)
          this.spark(new THREE.Vector3(bot.x, 0.8, bot.z), 30, 3)
        }
        continue
      }
      if (bot.down) {
        const fall = Math.min(1, (nowMs - bot.downAt) / 350)
        bot.group.rotation.x = -(Math.PI / 2) * fall
        bot.group.position.y = -fall * 0.3
        bot.body.emissive.setHex(0x000000)
        if (nowMs >= bot.downAt + BOT.respawnMs) this.benchBot(bot, nowMs + 400)
        for (const material of bot.materials) material.opacity = 1
        continue
      }
      let inReach = false
      if (!this.dead) {
        const stepped = stepBot(bot, player, dt, (x, z) => this.pushOut(x, z, BOT.radius))
        bot.x = stepped.x
        bot.z = stepped.z
        inReach = stepped.inReach
      }
      // bots keep apart
      for (const other of this.bots) {
        if (other === bot || other.down || other.spawnAt !== 0) continue
        const dx = bot.x - other.x
        const dz = bot.z - other.z
        const distance = Math.hypot(dx, dz)
        const minimum = BOT.radius * 2.2
        if (distance > 1e-6 && distance < minimum) {
          const push = (minimum - distance) / 2
          bot.x += (dx / distance) * push
          bot.z += (dz / distance) * push
        }
      }
      bot.group.position.set(bot.x, 0.05 + Math.sin(now * 4 + bot.phase) * 0.04, bot.z)
      bot.group.rotation.y = Math.atan2(player.x - bot.x, player.z - bot.z)
      if (inReach && !this.dead && nowMs >= bot.nextSwingAt) {
        bot.nextSwingAt = nowMs + BOT.swingMs
        bot.lungeAt = nowMs
        this.hurtPlayer(BOT.damage, nowMs)
      }
      const lunge = Math.max(0, 1 - (nowMs - bot.lungeAt) / 220)
      const s = this.botScale
      bot.group.scale.set(s, s * (1 - lunge * 0.08), s * (1 + lunge * 0.25))
      const flash = Math.max(0, 1 - (nowMs - bot.hitAt) / 90)
      bot.body.emissive.setRGB(flash, flash * 0.8, flash * 0.7)
      // fade a bot between the camera and the shooter
      const ax = this.camera.position.x
      const az = this.camera.position.z
      const bx = this.player.position.x - ax
      const bz = this.player.position.z - az
      const segment = bx * bx + bz * bz
      const along = segment < 1e-9 ? 0 : Math.max(0, Math.min(1, ((bot.x - ax) * bx + (bot.z - az) * bz) / segment))
      const offLine = Math.hypot(bot.x - (ax + bx * along), bot.z - (az + bz * along))
      const toCamera = Math.hypot(bot.x - ax, bot.z - az)
      const opacity = toCamera < 1.2 + s || (along < 0.85 && offLine < 0.9 + BOT.radius * s) ? 0.18 : 1
      for (const material of bot.materials) material.opacity += (opacity - material.opacity) * Math.min(1, dt * 12)
    }
  }

  private hurtPlayer(amount: number, nowMs: number): void {
    if (this.dead) return
    if (this.invincible) return
    this.hp = Math.max(0, this.hp - amount)
    this.hurtAt = nowMs
    this.recoilKick += 0.03
    if (this.hp <= 0) {
      this.dead = true
      this.respawnAt = nowMs + RESPAWN_MS
      this.score.deaths++
      this.trigger = TRIGGER_FREE
      this.aiming = false
      this.playOnce('death', 1200)
      this.actionUntil = this.clock + RESPAWN_MS / 1000
    } else {
      if (this.clock > this.actionUntil) this.playOnce('hit', 300)
    }
    this.emit(this.makeStats(this.stats.loading, this.stats.error))
  }

  private respawn(nowMs: number): void {
    const [x, z] = this.layout.start
    this.player.position.set(x, 0, z)
    this.contact?.reset()
    this.hp = PLAYER_HP
    this.dead = false
    this.actionUntil = 0
    this.hurtAt = 0
    this.holder.rotation.set(0, 0, 0)
    // the finished death action is still in the mix
    this.restoreTurned()
    this.clips?.stopAll(this.clipFor('idle'))
    for (const bot of this.bots) if (!bot.down) this.benchBot(bot, this.botsEnabled ? nowMs + 1500 + bot.index * 1200 : Number.POSITIVE_INFINITY)
    this.spark(new THREE.Vector3(x, 0.8, z), 40, 3)
  }

  /** `from + leg`, cut short 0.2 before the first box (grown by 0.25), at least `min` from `from`. */
  private clearLeg(from: THREE.Vector3, leg: THREE.Vector3, min: number): THREE.Vector3 {
    const length = leg.length()
    if (length < 1e-6) return from.clone()
    const unit = leg.clone().divideScalar(length)
    let nearest = length
    for (const box of this.layout.boxes) {
      const hit = rayBox([from.x, from.y, from.z], [unit.x, unit.y, unit.z], { x: box.x, y: box.y, z: box.z, hw: box.hw + 0.25, hh: box.hh + 0.25, hd: box.hd + 0.25 }, length)
      if (hit !== null && hit < nearest) nearest = hit
    }
    return from.clone().add(nearest < length ? unit.multiplyScalar(Math.max(min, nearest - 0.2)) : leg)
  }

  private placeCamera(snap: boolean, dt = 0): void {
    const aimMode = this.inAimMode(this.clock * 1000)
    const target = aimMode ? 1 : 0
    this.aimBlend = snap ? target : this.aimBlend + (target - this.aimBlend) * Math.min(1, dt * 10)
    const a = this.aimBlend
    const pivot = new THREE.Vector3(this.player.position.x, this.player.position.y + this.height * (0.9 - 0.18 * a), this.player.position.z)
    const right = new THREE.Vector3(Math.cos(this.camYaw), 0, -Math.sin(this.camYaw))
    const free = Math.max(3.4, this.height * 2.6, this.radius * 5.5)
    const close = Math.max(3.0, this.height * 2.3, this.radius * 5)
    const zoom = this.aiming ? weaponSpec(this.weaponId).zoom : 1
    const distance = (free + (close - free) * a) / Math.sqrt(zoom)
    const pitch = this.camPitch - this.recoilKick
    const back = new THREE.Vector3(Math.sin(this.camYaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(this.camYaw) * Math.cos(pitch)).multiplyScalar(distance)
    const shoulder = Math.max(this.height * 0.55, this.radius * 1.3)
    // free: far enough to the side for the crosshair to pass beside the character
    const freeSide = Math.min(shoulder, Math.max(this.height * 0.3, this.radius * 1.25))
    const sideways = right.multiplyScalar(freeSide + (shoulder - freeSide) * a)
    const wanted = pivot.clone().add(back).add(sideways)
    if (wanted.y < 0.3) wanted.y = 0.3
    // Boxes shorten the path in two legs, pivot → shoulder and shoulder → camera, which keeps the shoulder offset.
    // The 0.7 m minimum counts from the pivot.
    const shoulderPoint = this.clearLeg(pivot, sideways, 0)
    const secondMin = Math.max(0, 0.7 - shoulderPoint.distanceTo(pivot))
    const placed = this.clearLeg(shoulderPoint, wanted.sub(shoulderPoint), secondMin)
    if (snap) this.camera.position.copy(placed)
    else {
      const eased = this.camera.position.clone().lerp(placed, 1 - Math.exp(-(9 + 5 * a) * dt))
      this.camera.position.copy(this.clearLeg(shoulderPoint, eased.sub(shoulderPoint), secondMin))
    }
    const lookAt = shoulderPoint.clone().add(new THREE.Vector3(-Math.sin(this.camYaw) * Math.cos(pitch), -Math.sin(pitch), -Math.cos(this.camYaw) * Math.cos(pitch)).multiplyScalar(40))
    this.camera.lookAt(lookAt)
    const fov = FOV * (this.aiming ? weaponSpec(this.weaponId).zoom : 1)
    if (Math.abs(this.camera.fov - fov) > 0.01) {
      this.camera.fov += (fov - this.camera.fov) * (snap ? 1 : Math.min(1, dt * 12))
      this.camera.updateProjectionMatrix()
    }
  }

  private resize(): void {
    const width = Math.max(1, this.host.clientWidth)
    const height = Math.max(1, this.host.clientHeight)
    this.renderer.setSize(width, height, false)
    this.composer.setSize(width, height)
    this.dirty = true
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
  }

  // input

  private get live(): boolean {
    return this.input.locked && this.started && !this.paused
  }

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
    if (!this.live) return
    if (code === 'KeyT') {
      this.reset()
      event.preventDefault()
      return
    }
    if (code === 'KeyR') {
      const spec = weaponSpec(this.weaponId)
      if (!this.dead && startReload(spec, this.weaponState(), this.gameMs)) this.playReload(spec)
      event.preventDefault()
      return
    }
    if (code === 'KeyJ' || code === 'Enter') {
      if (!event.repeat) {
        const pulled = moveTrigger(this.trigger, code, true)
        this.trigger = pulled.sources
        if (pulled.pressed) this.triggerPressed = true
      }
      event.preventDefault()
      return
    }
    if (code === 'KeyK' || code === 'KeyF' || code === 'KeyV') {
      if (!event.repeat) this.meleeQueued = true
      event.preventDefault()
      return
    }
    if (code === 'Space') {
      if (!event.repeat) this.jumpQueued = true
      event.preventDefault()
      return
    }
    if (/^Digit[1-7]$/.test(code)) {
      const id = WEAPON_IDS[Number(code.slice(5)) - 1]
      if (id !== undefined) this.setWeapon(id)
      event.preventDefault()
      return
    }
    if (code === 'KeyQ') {
      this.cycleWeapon(-1)
      event.preventDefault()
      return
    }
    if (KEYS_FORWARD.has(code) || KEYS_BACK.has(code) || KEYS_LEFT.has(code) || KEYS_RIGHT.has(code)) {
      this.input.keys.add(code)
      event.preventDefault()
    }
  }

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    if (event.code === 'KeyJ' || event.code === 'Enter') this.trigger = moveTrigger(this.trigger, event.code, false).sources
    this.input.keys.delete(event.code)
  }

  private cycleWeapon(step: number): void {
    const index = WEAPON_IDS.indexOf(this.weaponId)
    const next = WEAPON_IDS[(index + step + WEAPON_IDS.length) % WEAPON_IDS.length]
    if (next !== undefined) this.setWeapon(next)
  }

  private readonly onPointerDown = (event: PointerEvent): void => {
    this.canvas.focus()
    if (!this.input.locked) {
      if (event.button === 0 && this.model !== null && !this.stats.loading) this.input.request()
      event.preventDefault()
      return
    }
    if (event.button === 2) event.preventDefault()
    this.applyButtons(event.buttons)
  }

  private readonly onPointerMove = (event: PointerEvent): void => {
    this.input.move(event)
    // a second button pressed or released arrives as a pointermove (`button` other than −1)
    if (event.button !== -1 && this.input.locked) this.applyButtons(event.buttons)
  }

  private readonly onPointerUp = (event: PointerEvent): void => {
    this.applyButtons(event.buttons)
  }

  private applyButtons(buttons: number): void {
    const next = readButtons(this.trigger.mouse, buttons, this.live)
    this.aiming = this.input.locked && next.aiming
    if (next.held !== this.trigger.mouse) {
      const pulled = moveTrigger(this.trigger, 'mouse', next.held)
      this.trigger = pulled.sources
      if (pulled.pressed) this.triggerPressed = true
    }
  }

  private readonly onWheel = (event: WheelEvent): void => {
    this.cycleWeapon(event.deltaY > 0 ? 1 : -1)
    event.preventDefault()
  }

  private readonly onContextMenu = (event: MouseEvent): void => event.preventDefault()

  // stats

  private makeStats(loading: boolean, error: unknown): RangeStats {
    const spec = weaponSpec(this.weaponId)
    const state = this.weaponState()
    const nowMs = this.clock * 1000
    return {
      loading,
      ready: !loading && this.model !== null,
      error,
      clips: loading ? [] : (this.clips?.names ?? []),
      roles: loading ? {} : this.roles,
      standIns: this.model?.standIns ?? [],
      clip: loading ? null : (this.clips?.currentName ?? null),
      weapon: this.weaponId,
      ammo: state.ammo,
      reserve: state.reserve,
      reloading: state.reloadingUntil !== null,
      score: { ...this.score, elapsedMs: this.started ? Math.max(0, nowMs - this.startAt) : 0 },
      accuracy: accuracy(this.score),
      targetsUp: this.targets.filter((t) => !t.down).length,
      targetsTotal: this.targets.length,
      enemies: this.bots.filter((b) => !b.down && b.spawnAt === 0).length,
      hp: this.hp,
      maxHp: PLAYER_HP,
      hurtAt: this.hurtAt,
      dead: this.dead,
      lastHitAt: this.lastHitAt,
      lastHitScore: this.lastHitScore,
      pace: this.pace,
      spread: spec.kind === 'gun' ? spreadDegrees(spec, state, this.moving, this.aiming) : 0,
      fov: this.camera.fov,
      fps: this.frames.fps,
      timing: this.frames.timing(),
      locked: this.input.locked,
      lockPending: this.input.pending,
      lockRefused: this.input.refused,
      runMode: this.input.runMode,
      aiming: this.aiming,
      aimMode: this.inAimMode(nowMs),
      height: this.height,
      fitScale: this.fitScale,
      clockMs: nowMs,
      started: this.started,
      paused: this.paused
    }
  }

  private emit(stats: RangeStats): void {
    this.stats = stats
    this.onStats(stats)
  }
}
