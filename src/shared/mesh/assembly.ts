// 拆件建模: types for putting the generated parts together on the whole-body model.

/** Starting place of a part for the ICP: band of the character's height (shares from the bottom), forward offset. */
export interface AssemblyNominal {
  y: [number, number]
  depth: 'centre' | 'back' | 'front'
}

export type AssemblyMethod = 'fit' | 'wrap' | 'region'
export type AssemblyOpening = 'bottom'

/** Translation in base units, yaw · pitch · roll in degrees (shared/mesh/partRotation.ts). */
export interface ManualPlacement {
  scale: number
  translation: [number, number, number]
  yaw: number
  pitch?: number
  roll?: number
  /** Quaternion (x, y, z, w) of a replayed placement, takes precedence over the angles. */
  rotation?: [number, number, number, number] | null
}

/** A replaced part: turned as recorded, then centred and scaled into the old model's box. */
export interface SlotPlacement {
  min: [number, number, number]
  max: [number, number, number]
  yaw: number
  pitch: number
  roll: number
}

export interface AssemblyFit {
  id: string
  scale: number
  /** RMS distance of the kept pairs after the last iteration in metres, -1 without an ICP. */
  rms: number
  method?: 'icp' | 'wrap' | 'region' | 'manual' | 'slot'
  /** Triangles removed at the bottom. */
  opened?: number
}

export interface AssemblyResult {
  fits: AssemblyFit[]
  sources?: Array<{ id: string; versionId: string; sha256: string }>
  baseSha256?: string
}
