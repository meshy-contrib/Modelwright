// 局部修色: which surfaces the viewer draws with see-through fragments, and where their alpha comes from.

import type * as THREE from 'three'

/** Range of triangles that can be seen through. UVs and vertex alpha come three per triangle. */
export interface DepthCutout {
  first: number
  count: number
  threshold: number
  opacity: number
  map: { texture: THREE.Texture; uv: Float32Array } | null
  alphaMap: { texture: THREE.Texture; uv: Float32Array } | null
  /** Vertex colour alpha, null = 1. */
  cornerAlpha: Float32Array | null
}

/** Half a step of an 8-bit alpha: below it a BLEND fragment draws nothing. */
const BLEND_VISIBLE_ALPHA = 0.5 / 255

type AlphaMaterial = THREE.Material & { map?: THREE.Texture | null; alphaMap?: THREE.Texture | null; vertexColors?: boolean }

export interface MaterialCutout {
  threshold: number
  opacity: number
  map: THREE.Texture | null
  alphaMap: THREE.Texture | null
  vertexAlpha: boolean
}

/** three's rule: alpha = opacity × map.a × vertex alpha × alphaMap.g, discarded below `alphaTest`. */
export function cutoutOf(material: THREE.Material, geometry: THREE.BufferGeometry): MaterialCutout | null {
  const m = material as AlphaMaterial
  const threshold = m.alphaTest > 0 ? m.alphaTest : m.transparent ? BLEND_VISIBLE_ALPHA : 0
  if (threshold <= 0) return null
  const map = m.map ?? null
  const alphaMap = m.alphaMap ?? null
  const color = geometry.getAttribute('color')
  const vertexAlpha = m.vertexColors === true && color !== undefined && color.itemSize === 4
  if (map === null && alphaMap === null && !vertexAlpha && m.opacity >= threshold) return null
  return { threshold, opacity: m.opacity, map, alphaMap, vertexAlpha }
}

/** three: channel 0 → `uv`, n → `uv<n>`. */
export const uvAttributeOf = (texture: THREE.Texture): string => (texture.channel === 0 ? 'uv' : `uv${texture.channel}`)
