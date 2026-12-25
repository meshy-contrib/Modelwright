// 组装台 in the viewport. Ctrl snaps to 1 cm, 15° and 0.05 like in Unity, Alt switches the magnet off.
import * as THREE from 'three'
import type { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { TransformControls } from 'three/addons/controls/TransformControls.js'
import type { TransformControlsGizmo, TransformControlsPlane } from 'three/addons/controls/TransformControls.js'
import { HELPER_LAYER } from './constants'
import { PartPicker } from './partPicker'
import { snapSpan, worldPerPixel } from './snapping'

export type GizmoMode = 'translate' | 'rotate' | 'scale' | 'none'

export interface PartSelection {
  active: string | null
  names: string[]
}

export interface PartEditEvent {
  name: string
  names: string[]
  mode: Exclude<GizmoMode, 'none'>
  final: boolean
}

/** Axis-aligned bounds in the holders' parent space, like the placements. */
export interface PartBoundsInfo {
  name: string
  min: [number, number, number]
  max: [number, number, number]
  visible: boolean
}

export interface PartEditorHost {
  scene: THREE.Scene
  camera: THREE.PerspectiveCamera
  canvas: HTMLCanvasElement
  renderer: THREE.WebGLRenderer
  controls: OrbitControls
  holders(): THREE.Object3D[]
  invalidate(): void
  onSelect(selection: PartSelection): void
  onEdit(event: PartEditEvent): void
}

const SELECT_COLOR = 0xffc233
const SELECT_DIM_COLOR = 0xb08a2a
const HOVER_COLOR = 0x8fe8ff
const SNAP_COLOR = 0x5ce27a
const CLICK_SLOP_PX = 4
const SNAP_TRANSLATION = 0.01
const SNAP_ROTATION = (15 * Math.PI) / 180
const SNAP_SCALE = 0.05
const MAGNET_PX = 8
const AXES = ['X', 'Y', 'Z'] as const

interface DragStart {
  position: THREE.Vector3
  quaternion: THREE.Quaternion
  scale: number
}

interface Marquee {
  startX: number
  startY: number
  additive: boolean
  element: HTMLDivElement | null
}

export class PartEditor {
  private readonly transform: TransformControls
  private readonly helper: THREE.Object3D
  private readonly gizmo: TransformControlsGizmo
  private readonly selectionBoxes: THREE.BoxHelper[] = []
  private readonly hoverBox = new THREE.BoxHelper(new THREE.Object3D(), HOVER_COLOR)
  private readonly snapBox = new THREE.BoxHelper(new THREE.Object3D(), SNAP_COLOR)
  private readonly picker: PartPicker
  private readonly deltaTurn = new THREE.Quaternion()
  private readonly lastScale = new THREE.Vector3()
  private readonly scratchBox = new THREE.Box3()
  private readonly scratchVector = new THREE.Vector3()
  private selection: THREE.Object3D[] = []
  private active: THREE.Object3D | null = null
  private hovered: THREE.Object3D | null = null
  private mode: GizmoMode = 'translate'
  private snapping = true
  private magnetHeldOff = false
  private pointerDownX = 0
  private pointerDownY = 0
  private pressOnGizmo = false
  private dragChanged = false
  private readonly dragStarts = new Map<THREE.Object3D, DragStart>()
  private dragOthers: Array<{ holder: THREE.Object3D; box: THREE.Box3 }> = []
  private readonly parentInverse = new THREE.Matrix4()
  private magnetThreshold = 0
  private marquee: Marquee | null = null
  private hoverQueued = false
  private hoverX = 0
  private hoverY = 0
  private hoverPicking = false
  private hoverAgain = false
  private enabled = false
  private disposed = false

  constructor(private readonly host: PartEditorHost) {
    this.picker = new PartPicker(host.renderer, host.camera)
    this.transform = new TransformControls(host.camera, host.canvas)
    this.transform.setSize(0.9)
    this.helper = this.transform.getHelper()
    // pickers and drag plane stay on layer 0, the only one TransformControls' Raycaster sees
    this.helper.traverse((object) => object.layers.set(HELPER_LAYER))
    const gizmo = this.helper.children.find((child): child is TransformControlsGizmo => (child as Partial<TransformControlsGizmo>).isTransformControlsGizmo === true)
    if (gizmo === undefined) throw new Error('TransformControls without its gizmo')
    this.gizmo = gizmo
    for (const picker of Object.values(this.gizmo.picker)) picker.traverse((object) => object.layers.set(0))
    for (const child of this.helper.children) if ((child as Partial<TransformControlsPlane>).isTransformControlsPlane === true) child.layers.set(0)
    for (const box of [this.hoverBox, this.snapBox]) {
      box.layers.set(HELPER_LAYER)
      box.visible = false
      const material = box.material as THREE.LineBasicMaterial
      material.depthTest = false
      material.transparent = true
      material.opacity = 0.7
    }
    this.transform.addEventListener('dragging-changed', this.onDraggingChanged)
    this.transform.addEventListener('objectChange', this.onObjectChange)
    this.transform.addEventListener('change', this.onGizmoChange)
  }

  setEnabled(enabled: boolean): void {
    if (this.disposed || enabled === this.enabled) return
    this.enabled = enabled
    const { canvas, scene } = this.host
    if (enabled) {
      scene.add(this.helper, this.hoverBox, this.snapBox)
      canvas.addEventListener('pointerdown', this.onPointerDown)
      canvas.addEventListener('pointerup', this.onPointerUp)
      canvas.addEventListener('pointercancel', this.onPointerCancel)
      canvas.addEventListener('pointermove', this.onPointerMove)
      canvas.addEventListener('pointerleave', this.onPointerLeave)
      window.addEventListener('keydown', this.onKey)
      window.addEventListener('keyup', this.onKey)
      window.addEventListener('blur', this.onBlur)
      this.transform.enabled = true
      this.warmUp()
    } else {
      this.endMarquee()
      this.select(null)
      this.setHovered(null)
      canvas.removeEventListener('pointerdown', this.onPointerDown)
      canvas.removeEventListener('pointerup', this.onPointerUp)
      canvas.removeEventListener('pointercancel', this.onPointerCancel)
      canvas.removeEventListener('pointermove', this.onPointerMove)
      canvas.removeEventListener('pointerleave', this.onPointerLeave)
      window.removeEventListener('keydown', this.onKey)
      window.removeEventListener('keyup', this.onKey)
      window.removeEventListener('blur', this.onBlur)
      this.transform.enabled = false
      scene.remove(this.helper, this.hoverBox, this.snapBox, ...this.selectionBoxes)
      canvas.style.cursor = ''
    }
    this.host.invalidate()
  }

  /** For a model that goes away: a running drag ends without an edit. */
  detach(): void {
    this.endMarquee()
    this.dragChanged = false
    this.select(null)
    this.setHovered(null)
    this.snapBox.visible = false
  }

  setMode(mode: GizmoMode): void {
    if (mode !== this.mode) this.endDrag()
    this.mode = mode
    this.applyMode()
    this.host.invalidate()
  }

  setSnapping(enabled: boolean): void {
    this.snapping = enabled
    if (!enabled) this.snapBox.visible = false
    this.host.invalidate()
  }

  selectedNames(): string[] {
    return this.selection.map((holder) => holder.name)
  }

  select(name: string | null): void {
    this.setSelection(name === null ? [] : [name], name)
  }

  toggle(name: string): void {
    const names = this.selectedNames()
    if (names.includes(name)) this.setSelection(names.filter((entry) => entry !== name), this.active?.name === name ? null : this.active?.name)
    else this.setSelection([...names, name], name)
  }

  deselect(name: string): void {
    if (this.selectedNames().includes(name)) this.toggle(name)
  }

  setSelection(names: readonly string[], active?: string | null): void {
    const holders = this.host.holders()
    const next: THREE.Object3D[] = []
    for (const name of names) {
      const holder = holders.find((entry) => entry.name === name)
      if (holder !== undefined && !next.includes(holder)) next.push(holder)
    }
    const activeHolder = (active !== undefined && active !== null ? next.find((holder) => holder.name === active) : undefined) ?? next[next.length - 1] ?? null
    const same = next.length === this.selection.length && next.every((holder, index) => holder === this.selection[index]) && activeHolder === this.active
    if (same) return
    this.endDrag()
    this.selection = next
    this.active = activeHolder
    if (activeHolder === null) this.transform.detach()
    else {
      this.transform.attach(activeHolder)
      this.lastScale.copy(activeHolder.scale)
    }
    this.applyMode()
    this.syncSelectionBoxes()
    if (this.hovered !== null && next.includes(this.hovered)) this.setHovered(null)
    this.snapBox.visible = false
    this.host.invalidate()
    this.host.onSelect({ active: this.active?.name ?? null, names: this.selectedNames() })
  }

  selectedBounds(target: THREE.Box3): THREE.Box3 | null {
    if (this.selection.length === 0) return null
    target.makeEmpty()
    for (const holder of this.selection) target.union(this.scratchBox.setFromObject(holder, true))
    return target.isEmpty() ? null : target
  }

  partBounds(): PartBoundsInfo[] {
    const holders = this.host.holders()
    const parent = holders[0]?.parent ?? null
    if (parent === null) return []
    parent.updateMatrixWorld(true)
    const inverse = new THREE.Matrix4().copy(parent.matrixWorld).invert()
    const out: PartBoundsInfo[] = []
    for (const holder of holders) {
      if (holder.name === '') continue
      const box = new THREE.Box3().setFromObject(holder, true)
      if (box.isEmpty()) continue
      box.applyMatrix4(inverse)
      out.push({ name: holder.name, min: [box.min.x, box.min.y, box.min.z], max: [box.max.x, box.max.y, box.max.z], visible: holder.visible })
    }
    return out
  }

  private warmUp(): void {
    const holders = this.host.holders()
    if (holders.length === 0) return
    const rect = this.host.canvas.getBoundingClientRect()
    this.picker.warmUp(holders, rect.width, rect.height)
  }

  refresh(): void {
    this.warmUp()
    const holders = this.host.holders()
    if (this.selection.some((holder) => !holders.includes(holder))) {
      this.setSelection(this.selection.filter((holder) => holders.includes(holder)).map((holder) => holder.name), this.active?.name)
      return
    }
    if (this.active !== null) this.lastScale.copy(this.active.scale)
    this.syncSelectionBoxes()
    if (this.hovered !== null) this.hoverBox.setFromObject(this.hovered)
    this.snapBox.visible = false
  }

  dispose(): void {
    if (this.disposed) return
    this.setEnabled(false)
    this.disposed = true
    this.transform.removeEventListener('dragging-changed', this.onDraggingChanged)
    this.transform.removeEventListener('objectChange', this.onObjectChange)
    this.transform.removeEventListener('change', this.onGizmoChange)
    this.transform.dispose()
    this.picker.dispose()
    for (const box of [...this.selectionBoxes, this.hoverBox, this.snapBox]) {
      box.geometry.dispose()
      ;(box.material as THREE.Material).dispose()
    }
    this.selectionBoxes.length = 0
  }

  // outlines

  private syncSelectionBoxes(): void {
    while (this.selectionBoxes.length < this.selection.length) {
      const box = new THREE.BoxHelper(new THREE.Object3D(), SELECT_COLOR)
      box.layers.set(HELPER_LAYER)
      ;(box.material as THREE.LineBasicMaterial).depthTest = false
      this.selectionBoxes.push(box)
      if (this.enabled) this.host.scene.add(box)
    }
    this.selectionBoxes.forEach((box, index) => {
      const holder = this.selection[index]
      if (holder === undefined) {
        box.visible = false
        return
      }
      box.setFromObject(holder)
      ;(box.material as THREE.LineBasicMaterial).color.setHex(holder === this.active ? SELECT_COLOR : SELECT_DIM_COLOR)
      box.visible = true
    })
  }

  private setHovered(holder: THREE.Object3D | null): void {
    if (holder === this.hovered) return
    this.hovered = holder
    if (holder === null) this.hoverBox.visible = false
    else {
      this.hoverBox.setFromObject(holder)
      this.hoverBox.visible = true
    }
    this.host.invalidate()
  }

  // gizmo

  private applyMode(): void {
    const mode = this.mode
    if (mode === 'none' || this.active === null) {
      this.helper.visible = false
      this.transform.enabled = false
      return
    }
    this.helper.visible = true
    this.transform.enabled = this.enabled
    this.transform.setMode(mode)
  }

  /** Commits a drag whose button is still down. The orbit controls hold the same press and stay off until its release. */
  private endDrag(): void {
    if (!this.transform.dragging) return
    this.transform.pointerUp(null)
    const { controls } = this.host
    controls.enabled = false
    const release = (): void => {
      window.removeEventListener('pointerup', release)
      window.removeEventListener('pointercancel', release)
      controls.enabled = true
    }
    window.addEventListener('pointerup', release)
    window.addEventListener('pointercancel', release)
  }

  private readonly onDraggingChanged = (event: { value: unknown }): void => {
    const dragging = event.value === true
    this.host.controls.enabled = !dragging
    if (dragging) {
      this.dragChanged = false
      this.beginDrag()
      return
    }
    this.snapBox.visible = false
    if (!this.dragChanged || this.active === null || this.mode === 'none') return
    this.constrain(this.active)
    this.propagate()
    if (this.mode === 'translate') this.magnet()
    this.syncSelectionBoxes()
    this.host.invalidate()
    this.host.onEdit({ name: this.active.name, names: this.selectedNames(), mode: this.mode, final: true })
  }

  private readonly onObjectChange = (): void => {
    if (this.active === null || this.mode === 'none') return
    this.dragChanged = true
    this.constrain(this.active)
    this.propagate()
    if (this.mode === 'translate') this.magnet()
    this.syncSelectionBoxes()
    this.host.invalidate()
    this.host.onEdit({ name: this.active.name, names: this.selectedNames(), mode: this.mode, final: false })
  }

  private readonly onGizmoChange = (): void => {
    this.host.invalidate()
  }

  private beginDrag(): void {
    this.dragStarts.clear()
    for (const holder of this.selection) this.dragStarts.set(holder, { position: holder.position.clone(), quaternion: holder.quaternion.clone(), scale: holder.scale.x })
    this.dragOthers = []
    const parent = this.active?.parent ?? null
    if (parent === null) return
    parent.updateMatrixWorld(true)
    this.parentInverse.copy(parent.matrixWorld).invert()
    for (const holder of this.host.holders()) {
      if (this.selection.includes(holder) || !holder.visible || holder.name === '') continue
      const box = new THREE.Box3().setFromObject(holder, true)
      if (box.isEmpty()) continue
      this.dragOthers.push({ holder, box: box.applyMatrix4(this.parentInverse) })
    }
    // MAGNET_PX at the active part's depth, in the parent's units
    const active = this.active!
    const distance = active.getWorldPosition(this.scratchVector).distanceTo(this.host.camera.position)
    const parentScale = parent.getWorldScale(this.scratchVector).x || 1
    this.magnetThreshold = (worldPerPixel(distance, this.host.camera.fov, this.host.canvas.getBoundingClientRect().height) * MAGNET_PX) / parentScale
  }

  /** Unit quaternion and uniform scale, taken from the axis that was pulled. */
  private constrain(node: THREE.Object3D): void {
    if (this.mode === 'rotate') {
      node.quaternion.normalize()
    } else if (this.mode === 'scale') {
      const s = node.scale
      const changed = Math.abs(s.x - this.lastScale.x) >= Math.abs(s.y - this.lastScale.y) ? (Math.abs(s.x - this.lastScale.x) >= Math.abs(s.z - this.lastScale.z) ? s.x : s.z) : Math.abs(s.y - this.lastScale.y) >= Math.abs(s.z - this.lastScale.z) ? s.y : s.z
      const uniform = Math.max(0.01, changed)
      node.scale.setScalar(uniform)
      this.lastScale.copy(node.scale)
    }
    node.updateMatrixWorld(true)
  }

  private propagate(): void {
    const active = this.active
    if (active === null || this.selection.length < 2) return
    const activeStart = this.dragStarts.get(active)
    if (activeStart === undefined) return
    const pivot = activeStart.position
    const delta = this.deltaTurn.copy(active.quaternion).multiply(activeStart.quaternion.clone().invert())
    const factor = activeStart.scale === 0 ? 1 : active.scale.x / activeStart.scale
    for (const holder of this.selection) {
      if (holder === active) continue
      const start = this.dragStarts.get(holder)
      if (start === undefined) continue
      if (this.mode === 'translate') {
        holder.position.copy(start.position).add(this.scratchVector.copy(active.position).sub(pivot))
      } else if (this.mode === 'rotate') {
        holder.position.copy(start.position).sub(pivot).applyQuaternion(delta).add(pivot)
        holder.quaternion.copy(delta).multiply(start.quaternion)
      } else {
        holder.position.copy(start.position).sub(pivot).multiplyScalar(factor).add(pivot)
        holder.scale.setScalar(Math.max(0.01, start.scale * factor))
      }
      holder.updateMatrixWorld(true)
    }
  }

  private magnet(): void {
    if (!this.snapping || this.magnetHeldOff || this.dragOthers.length === 0 || this.active === null) {
      this.snapBox.visible = false
      return
    }
    const axisName = this.transform.axis ?? ''
    let met: THREE.Object3D | null = null
    for (const axis of AXES) {
      if (!axisName.includes(axis)) continue
      const k = axis === 'X' ? 'x' : axis === 'Y' ? 'y' : 'z'
      const group = this.selectionBox()
      if (group === null) break
      const match = snapSpan(
        { min: group.min[k], max: group.max[k] },
        this.dragOthers.map((other) => ({ name: other.holder.name, span: { min: other.box.min[k], max: other.box.max[k] } })),
        this.magnetThreshold
      )
      if (match === null) continue
      for (const holder of this.selection) {
        holder.position[k] += match.delta
        holder.updateMatrixWorld(true)
      }
      met = this.dragOthers.find((other) => other.holder.name === match.other)?.holder ?? met
    }
    if (met === null) this.snapBox.visible = false
    else {
      this.snapBox.setFromObject(met)
      this.snapBox.visible = true
    }
  }

  private selectionBox(): THREE.Box3 | null {
    const box = this.scratchBox.makeEmpty()
    const corner = new THREE.Box3()
    for (const holder of this.selection) box.union(corner.setFromObject(holder, true))
    if (box.isEmpty()) return null
    return box.applyMatrix4(this.parentInverse)
  }

  // pointer

  private readonly onPointerDown = (event: PointerEvent): void => {
    this.pointerDownX = event.clientX
    this.pointerDownY = event.clientY
    // TransformControls has already hit-tested this press
    this.pressOnGizmo = this.transform.axis !== null
    if (event.button === 0 && event.shiftKey && !this.pressOnGizmo && this.marquee === null) {
      this.marquee = { startX: event.clientX, startY: event.clientY, additive: event.ctrlKey || event.metaKey, element: null }
      this.host.controls.enabled = false
    }
  }

  private readonly onPointerUp = (event: PointerEvent): void => {
    if (event.button !== 0) return
    const marquee = this.marquee
    const moved = Math.hypot(event.clientX - this.pointerDownX, event.clientY - this.pointerDownY)
    if (marquee !== null) {
      this.endMarquee()
      if (moved > CLICK_SLOP_PX) {
        void this.holdersIn(marquee.startX, marquee.startY, event.clientX, event.clientY).then((names) => {
          if (!this.enabled || this.disposed) return
          const base = marquee.additive ? this.selectedNames().filter((name) => !names.includes(name)) : []
          this.setSelection([...base, ...names], names[names.length - 1] ?? this.active?.name ?? null)
        })
        return
      }
    }
    // the gizmo's axis is already cleared here
    if (this.pressOnGizmo || this.transform.dragging) return
    if (moved > CLICK_SLOP_PX) return
    const additive = event.ctrlKey || event.metaKey || event.shiftKey
    void this.holderAt(event.clientX, event.clientY).then((holder) => {
      if (!this.enabled || this.disposed) return
      if (holder === null) {
        if (!additive) this.select(null)
      } else if (additive) this.toggle(holder.name)
      else this.select(holder.name)
    })
  }

  private readonly onPointerCancel = (): void => {
    this.endMarquee()
  }

  private readonly onPointerMove = (event: PointerEvent): void => {
    this.hoverX = event.clientX
    this.hoverY = event.clientY
    const marquee = this.marquee
    if (marquee !== null) {
      if (Math.hypot(event.clientX - marquee.startX, event.clientY - marquee.startY) > CLICK_SLOP_PX) this.drawMarquee(marquee, event.clientX, event.clientY)
      return
    }
    if (this.hoverQueued) return
    this.hoverQueued = true
    requestAnimationFrame(() => {
      this.hoverQueued = false
      if (!this.enabled || this.disposed) return
      if (this.transform.dragging) return
      if (this.transform.axis !== null) {
        this.setHovered(null)
        this.host.canvas.style.cursor = 'pointer'
        return
      }
      this.hoverPick()
    })
  }

  private hoverPick(): void {
    if (this.hoverPicking) {
      this.hoverAgain = true
      return
    }
    this.hoverPicking = true
    void this.holderAt(this.hoverX, this.hoverY).then((over) => {
      this.hoverPicking = false
      if (!this.enabled || this.disposed || this.transform.dragging) return
      if (this.transform.axis === null) {
        this.setHovered(over !== null && this.selection.includes(over) ? null : over)
        this.host.canvas.style.cursor = over !== null ? 'pointer' : ''
      }
      if (this.hoverAgain) {
        this.hoverAgain = false
        this.hoverPick()
      }
    })
  }

  private readonly onPointerLeave = (): void => {
    this.setHovered(null)
    this.host.canvas.style.cursor = ''
  }

  private readonly onKey = (event: KeyboardEvent): void => this.holdKeys(event.ctrlKey || event.metaKey, event.altKey)

  /** Alt+Tab: the release of the key goes to the other window. */
  private readonly onBlur = (): void => this.holdKeys(false, false)

  private holdKeys(snap: boolean, magnetOff: boolean): void {
    this.transform.translationSnap = snap ? SNAP_TRANSLATION : null
    this.transform.rotationSnap = snap ? SNAP_ROTATION : null
    this.transform.scaleSnap = snap ? SNAP_SCALE : null
    this.magnetHeldOff = magnetOff
  }

  // marquee

  private drawMarquee(marquee: Marquee, clientX: number, clientY: number): void {
    if (marquee.element === null) {
      const element = document.createElement('div')
      element.setAttribute('data-assemble-marquee', '')
      element.style.cssText = 'position:fixed;z-index:60;pointer-events:none;box-sizing:border-box;border:1px solid var(--color-accent);background:color-mix(in srgb, var(--color-accent) 14%, transparent)'
      document.body.appendChild(element)
      marquee.element = element
    }
    const left = Math.min(marquee.startX, clientX)
    const top = Math.min(marquee.startY, clientY)
    marquee.element.style.left = `${left}px`
    marquee.element.style.top = `${top}px`
    marquee.element.style.width = `${Math.abs(clientX - marquee.startX)}px`
    marquee.element.style.height = `${Math.abs(clientY - marquee.startY)}px`
  }

  private endMarquee(): void {
    const marquee = this.marquee
    if (marquee === null) return
    this.marquee = null
    marquee.element?.remove()
    if (!this.transform.dragging) this.host.controls.enabled = true
  }

  private holderAt(clientX: number, clientY: number): Promise<THREE.Object3D | null> {
    const holders = this.host.holders()
    if (holders.length === 0) return Promise.resolve(null)
    const rect = this.host.canvas.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) return Promise.resolve(null)
    return this.picker.pick(holders, clientX - rect.left, clientY - rect.top, rect.width, rect.height)
  }

  private async holdersIn(x0: number, y0: number, x1: number, y1: number): Promise<string[]> {
    const holders = this.host.holders()
    if (holders.length === 0) return []
    const rect = this.host.canvas.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) return []
    const left = Math.max(0, Math.min(x0, x1) - rect.left)
    const top = Math.max(0, Math.min(y0, y1) - rect.top)
    const right = Math.min(rect.width, Math.max(x0, x1) - rect.left)
    const bottom = Math.min(rect.height, Math.max(y0, y1) - rect.top)
    if (right - left < 1 || bottom - top < 1) return []
    const seen = await this.picker.pickRect(holders, left, top, right - left, bottom - top, rect.width, rect.height)
    return holders.filter((holder) => seen.has(holder)).map((holder) => holder.name)
  }
}
