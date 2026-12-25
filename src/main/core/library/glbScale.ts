// Scales a GLB through one new parent node over the scene roots.
// Tripo returns rigs 1 m tall. Older tasks carry no `normalize_scale`.

export const SCALE_NODE_NAME = 'ModelwrightUnitScale'

const JSON_CHUNK = 0x4e4f534a
const BIN_CHUNK = 0x004e4942

interface GltfJson {
  scene?: number
  scenes?: Array<{ nodes?: number[] }>
  nodes?: Array<Record<string, unknown>>
  [key: string]: unknown
}

function chunks(bytes: Uint8Array): { json: GltfJson; bin: Uint8Array | null; version: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.byteLength < 20 || view.getUint32(0, true) !== 0x46546c67) throw new Error('not a GLB file')
  const version = view.getUint32(4, true)
  const length = Math.min(view.getUint32(8, true), bytes.byteLength)
  let offset = 12
  let json: GltfJson | null = null
  let bin: Uint8Array | null = null
  while (offset + 8 <= length) {
    const size = view.getUint32(offset, true)
    const type = view.getUint32(offset + 4, true)
    const body = bytes.subarray(offset + 8, offset + 8 + size)
    if (type === JSON_CHUNK && json === null) json = JSON.parse(new TextDecoder().decode(body)) as GltfJson
    else if (type === BIN_CHUNK && bin === null) bin = body
    offset += 8 + size
  }
  if (json === null) throw new Error('GLB has no JSON chunk')
  return { json, bin, version }
}

function pad4(data: Uint8Array, fill: number): Uint8Array {
  const padded = new Uint8Array(Math.ceil(data.byteLength / 4) * 4)
  padded.set(data)
  padded.fill(fill, data.byteLength)
  return padded
}

/** Throws when scenes share root nodes or `factor` is not positive. */
export function scaleGlbRoots(bytes: Uint8Array, factor: number): Uint8Array {
  if (!Number.isFinite(factor) || factor <= 0) throw new Error(`bad scale factor ${factor}`)
  const { json, bin, version } = chunks(bytes)
  const nodes = json.nodes ?? []
  const scenes = json.scenes ?? []
  if (scenes.length === 0) throw new Error('GLB has no scene')
  const seen = new Set<number>()
  for (const scene of scenes) {
    for (const index of scene.nodes ?? []) {
      if (seen.has(index)) throw new Error('scenes share a root node')
      seen.add(index)
    }
  }
  for (const scene of scenes) {
    const roots = scene.nodes ?? []
    const wrapper = nodes.length
    nodes.push({ name: SCALE_NODE_NAME, scale: [factor, factor, factor], children: [...roots] })
    scene.nodes = [wrapper]
  }
  json.nodes = nodes

  const jsonBytes = pad4(new TextEncoder().encode(JSON.stringify(json)), 0x20)
  const binBytes = bin === null ? null : pad4(bin, 0)
  const total = 12 + 8 + jsonBytes.byteLength + (binBytes === null ? 0 : 8 + binBytes.byteLength)
  const out = new Uint8Array(total)
  const view = new DataView(out.buffer)
  view.setUint32(0, 0x46546c67, true)
  view.setUint32(4, version, true)
  view.setUint32(8, total, true)
  view.setUint32(12, jsonBytes.byteLength, true)
  view.setUint32(16, JSON_CHUNK, true)
  out.set(jsonBytes, 20)
  if (binBytes !== null) {
    const at = 20 + jsonBytes.byteLength
    view.setUint32(at, binBytes.byteLength, true)
    view.setUint32(at + 4, BIN_CHUNK, true)
    out.set(binBytes, at + 8)
  }
  return out
}

/** Factor from `delivered` to `source` (metres), null when the axis ratios differ by more than `tolerance`. */
export function uniformRestoreFactor(source: readonly number[], delivered: readonly number[], tolerance = 0.02): number | null {
  const ratios: number[] = []
  for (let axis = 0; axis < 3; axis++) {
    const a = source[axis] ?? 0
    const b = delivered[axis] ?? 0
    if (a < 0.01 || b < 0.01) continue
    ratios.push(a / b)
  }
  if (ratios.length < 2) return null
  const mean = ratios.reduce((sum, r) => sum + r, 0) / ratios.length
  if (ratios.some((r) => Math.abs(r / mean - 1) > tolerance)) return null
  return mean
}

/**
 * Tripo `output.normalize_scale`: normalized = original × scale + translation. A rig comes back standing on the ground
 * (min y 0, centred in x and z), the translation does not apply to it.
 */
export function importScaleOf(value: unknown): number | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const { scale } = value as { scale?: unknown }
  return typeof scale === 'number' && Number.isFinite(scale) && scale > 0 ? scale : null
}

/**
 * Factor that gives a rig result the size of its source, null when it already has it or none can be told.
 * `importScale` is used when it agrees with the measurement within `tolerance` or when there is no uniform measurement.
 */
export function rigRestoreFactor(sourceSize: readonly number[], deliveredSize: readonly number[], importScale: number | null, tolerance = 0.02): number | null {
  const measured = uniformRestoreFactor(sourceSize, deliveredSize, tolerance)
  const recorded = importScale === null ? null : 1 / importScale
  const factor = recorded !== null && (measured === null || Math.abs(recorded / measured - 1) <= tolerance) ? recorded : measured
  return factor === null || Math.abs(factor - 1) <= tolerance ? null : factor
}
