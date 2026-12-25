// @vitest-environment happy-dom

import * as THREE from 'three'
import type { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import type { TransformControls } from 'three/examples/jsm/controls/TransformControls.js'
import { afterEach, describe, expect, it } from 'vitest'
import { PartEditor } from '@/viewer/partEditor'
import type { PartEditEvent } from '@/viewer/partEditor'

let editor: PartEditor | null = null
afterEach(() => {
  editor?.dispose()
  editor = null
})

/** Selects `head` and pulls it along x, the button stays down. */
function dragged() {
  const scene = new THREE.Scene()
  const root = new THREE.Group()
  scene.add(root)
  for (const name of ['head', 'body']) {
    const holder = new THREE.Group()
    holder.name = name
    holder.add(new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2)))
    root.add(holder)
  }
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100)
  camera.position.set(0, 0, 5)
  const controls = { enabled: true } as OrbitControls
  const edits: PartEditEvent[] = []
  editor = new PartEditor({
    scene,
    camera,
    canvas: document.createElement('canvas'),
    renderer: {} as THREE.WebGLRenderer,
    controls,
    holders: () => root.children,
    invalidate: () => undefined,
    onSelect: () => undefined,
    onEdit: (event) => edits.push(event)
  })
  editor.setEnabled(true)
  editor.select('head')
  scene.updateMatrixWorld(true)
  const helper = scene.children.find((child) => 'isTransformControlsRoot' in child) as unknown as { controls: TransformControls }
  const gizmo = helper.controls
  const pointer = (x: number, button: number) => ({ x, y: 0, button }) as unknown as PointerEvent
  gizmo.axis = 'X'
  scene.updateMatrixWorld(true)
  gizmo.pointerDown(pointer(0, 0))
  gizmo.pointerMove(pointer(0.2, -1))
  return { editor, gizmo, controls, edits, finals: () => edits.filter((edit) => edit.final) }
}

describe('PartEditor', () => {
  it('commits the drag when the selection changes before the release', () => {
    const { editor, gizmo, controls, edits, finals } = dragged()
    expect(gizmo.dragging).toBe(true)
    expect(edits.length).toBeGreaterThan(0)
    expect(finals()).toEqual([])
    editor.select('body')
    expect(gizmo.dragging).toBe(false)
    expect(finals().map((edit) => edit.name)).toEqual(['head'])
    expect(controls.enabled).toBe(false)
    window.dispatchEvent(new Event('pointerup'))
    expect(controls.enabled).toBe(true)
  })

  it('stops snapping when the window loses the focus', () => {
    const { gizmo } = dragged()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Control', ctrlKey: true }))
    expect(gizmo.translationSnap).toBe(0.01)
    window.dispatchEvent(new Event('blur'))
    expect(gizmo.translationSnap).toBeNull()
  })

  it('ends the drag without an edit when the model goes away', () => {
    const { editor, gizmo, finals } = dragged()
    editor.detach()
    expect(gizmo.dragging).toBe(false)
    expect(finals()).toEqual([])
  })
})
