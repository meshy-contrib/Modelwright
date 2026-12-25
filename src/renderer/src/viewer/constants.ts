import type { Object3D } from 'three'

/** Grid, ground shadow, wires, skeleton and colliders. Capture, thumbnail and shadow cameras see layer 0 only. */
export const HELPER_LAYER = 1

/** 组装台's pick pass: part meshes join this layer for one draw with index colours. */
export const PICK_LAYER = 2

const HELPER_FLAG = 'm3dHelper'

export const COLLIDER_FLAG = 'm3dCollider'

export const DEFAULT_BACKGROUND = '#15171c'

/** Degrees: azimuth from +Z towards +X, elevation above the horizon. */
export const THREE_QUARTER_AZIMUTH = 35
export const THREE_QUARTER_ELEVATION = 20

/** RoomEnvironment's key panel gives about 1.5x the albedo; 0.8 keeps base colours close to the authored ones. */
export const STUDIO_INTENSITY = 0.8

/** Room around the model in captures and thumbnails (1 = touches the frame edges). */
export const FIT_PADDING = 1.18

export const VIEW_PADDING = 1.45

export function isHelper(object: Object3D): boolean {
  return object.userData[HELPER_FLAG] === true
}

export function isCollider(object: Object3D): boolean {
  return object.userData[COLLIDER_FLAG] === true
}

export function markHelper<T extends Object3D>(object: T): T {
  object.userData[HELPER_FLAG] = true
  object.layers.set(HELPER_LAYER)
  return object
}
