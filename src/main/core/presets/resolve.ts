import { AppFailure, appError, clamp, pickText } from '@shared/common'
import type { LocalizedText } from '@shared/common'
import {
  CATEGORY_FOLDERS,
  DEFAULT_LOD_SCREEN_HEIGHTS,
  LOCAL_RULES,
  LOD_RULES,
  NORMAL_MAP_PC_PLATFORMS,
  TEXTURE_PX_LIMITS
} from '@shared/data/presets'
import { scaleRowDefault } from '@shared/data/scale'
import type {
  AssetProfile,
  PlatformMap,
  PlatformProfile,
  PresetSelection,
  PresetTables,
  ResolvedPreset,
  ScaleSource,
  StyleProfile
} from '@shared/domain/preset'
import type { PoseHint } from '@shared/domain/provider'

export function floorPow2(value: number): number {
  if (!Number.isFinite(value) || value < 1) return 1
  return 2 ** Math.floor(Math.log2(value))
}

export function isPow2(value: number): boolean {
  return Number.isInteger(value) && value > 0 && (value & (value - 1)) === 0
}

/** LODs beyond LOD0: none under 300 triangles, one under 1 500, two under 10 000, else three; capped by the profile. */
export function lodLevelCount(lod0Triangles: number, upperBound: number): number {
  const byCount =
    lod0Triangles < LOD_RULES.noneBelow ? 0 : lod0Triangles < LOD_RULES.oneBelow ? 1 : lod0Triangles < LOD_RULES.twoBelow ? 2 : 3
  return clamp(Math.min(byCount, Math.floor(upperBound)), 0, LOD_RULES.maxLevels)
}

/** `levels` transition heights plus the cull height, strictly descending. Cull height 0 means "never cull" in Unity. */
export function lodScreenHeights(platformHeights: readonly number[], levels: number): number[] {
  const usable = platformHeights.filter((v) => Number.isFinite(v) && v >= 0 && v <= 1).sort((a, b) => b - a)
  const source = usable.length > 0 ? usable : [...DEFAULT_LOD_SCREEN_HEIGHTS]
  const cull = Math.min(source[source.length - 1] ?? 0.03, 0.9)
  const transitions = source.slice(0, -1).filter((v) => v > 0)
  const out: number[] = []
  for (let i = 0; i < levels; i++) {
    const previous = out[i - 1]
    const upper = previous ?? 1
    let value = transitions[i] ?? (previous !== undefined ? previous * 0.5 : (DEFAULT_LOD_SCREEN_HEIGHTS[0] ?? 0.6))
    const belowPrevious = previous === undefined ? value <= 1 : value < previous
    if (!(value > cull) || !belowPrevious) value = cull > 0 ? Math.sqrt(upper * cull) : upper * 0.5
    out.push(value)
  }
  out.push(cull)
  return out.map((v) => Math.round(v * 1e6) / 1e6)
}

function findRow<T extends { id: string }>(rows: readonly T[], id: string, what: LocalizedText): T {
  const row = rows.find((r) => r.id === id)
  if (row === undefined) {
    throw new AppFailure(
      appError('validation', `Unknown ${what.en}: ${id}`, { messageZh: `未知的${what.zh}：${id}`, messageJa: `不明な${what.ja}：${id}`, details: { field: what.en, id } })
    )
  }
  return row
}

function positive(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

function resolveTexture(a: AssetProfile, p: PlatformProfile, s: StyleProfile, userPx: number | null): ResolvedPreset['texture'] {
  const cap = p.texPx[a.sizeClass]
  const px = clamp(floorPow2(positive(userPx) ? userPx : cap * s.texMul), TEXTURE_PX_LIMITS.min, TEXTURE_PX_LIMITS.max)
  const pcPlatform = (NORMAL_MAP_PC_PLATFORMS as readonly string[]).includes(p.id)
  const normalMap = p.normalMap && (s.normalMap === 'pc-only' ? pcPlatform : s.normalMap)
  const pbr = s.pbr && p.pbr
  const base: PlatformMap[] = pbr ? [...p.maps] : ['baseColor']
  const maps = base.filter((m) => normalMap || m !== 'normal')
  if (normalMap && !maps.includes('normal')) maps.push('normal')
  if (!maps.includes('baseColor')) maps.unshift('baseColor')
  return { px, pbr, normalMap, maps, delight: s.delight }
}

function resolveTris(
  cell: readonly [number, number, number],
  s: StyleProfile,
  userTris: number | null
): ResolvedPreset['tris'] {
  const [min, base, max] = cell
  if (positive(userTris)) {
    const target = Math.round(userTris)
    const safeBase = base > 0 ? base : target
    return {
      min: Math.max(1, Math.min(target, Math.round((target * min) / safeBase))),
      target,
      max: Math.max(target, Math.round((target * max) / safeBase))
    }
  }
  const scaled = base * s.triMul
  const target = Math.max(1, Math.round(clamp(scaled, Math.min(min, scaled), max)))
  return { min: Math.min(min, target), target, max: Math.max(max, target) }
}

function resolveScale(a: AssetProfile, tables: PresetTables, selection: PresetSelection): ResolvedPreset['scale'] {
  const o = selection.overrides
  const row = tables.scale[a.id]
  const snapToGrid = row?.grid ?? a.scale.snapToGrid ?? null
  const range = { axis: a.scale.axis, min: a.scale.min, max: a.scale.max, snapToGrid }
  if (positive(o.sizeMeters)) return { ...range, meters: o.sizeMeters, source: o.sizeSource ?? 'user' }
  const subtype = o.sizeSubtype !== null ? row?.subtypes?.[o.sizeSubtype] : undefined
  if (positive(subtype)) {
    const source: ScaleSource = o.sizeSource ?? 'type_default'
    return { ...range, meters: subtype, source }
  }
  const fallback = (row !== undefined ? scaleRowDefault(row, a.scale.axis) : null) ?? (positive(a.scale.default) ? a.scale.default : 1)
  // `provider_auto`: `meters` is a placeholder until the result arrives
  return { ...range, meters: fallback, source: o.sizeSource === 'provider_auto' ? 'provider_auto' : 'type_default' }
}

export function resolvePreset(tables: PresetTables, selection: PresetSelection): ResolvedPreset {
  const a = findRow(tables.assetTypes, selection.assetType, { zh: '资产类型', en: 'asset type', ja: 'アセットの種類' })
  const p = findRow(tables.platforms, selection.platform, { zh: '目标平台', en: 'platform', ja: '対象プラットフォーム' })
  const s = findRow(tables.styles, selection.style, { zh: '美术风格', en: 'style', ja: 'アートスタイル' })
  const cell = tables.triMatrix[a.id]?.[p.id]
  if (cell === undefined) {
    throw new AppFailure(
      appError('validation', `No triangle budget for “${a.en}” on “${p.en}”`, { messageZh: `缺少 ${a.zh} 在 ${p.zh} 上的面数预算`, messageJa: `「${pickText(a, 'ja')}」の「${pickText(p, 'ja')}」向けポリゴン数の予算がありません` })
    )
  }
  const o = selection.overrides

  const tris = resolveTris(cell, s, o.tris)
  const texture = resolveTexture(a, p, s, o.texturePx)

  const rigApply = o.rig ?? a.rig.apply
  const rigKind: 'humanoid' | 'generic' | null = !rigApply ? null : a.rig.apply ? a.rig.kind : 'generic'
  const pose: PoseHint | null = rigKind === 'humanoid' ? 'a-pose' : null
  // Unity triangulates quads on import; they only help where the mesh deforms
  const quad = o.quad ?? (a.topology === 'quad-preferred' && rigApply && p.allowQuads !== false)

  // decimation ignores skin weights
  const levels = rigApply ? 0 : lodLevelCount(tris.target, a.lod)
  const screenHeights = lodScreenHeights(p.lodScreenHeights, levels)

  const animationType = !rigApply ? 'None' : a.rig.apply ? a.rig.unityAnimationType : 'Generic'
  const staticFlags = rigApply ? [] : [...a.staticFlags]

  return {
    assetType: a.id,
    platform: p.id,
    style: s.id,
    tris,
    topology: quad ? 'quad' : 'triangle',
    geometry: p.geometry ?? 'standard',
    texture,
    materialsMax: p.materialsMax,
    rig: { apply: rigApply, kind: rigKind, pose, bonesMax: p.bonesMax, influencesMax: p.influencesMax },
    parts: o.parts ?? (a.parts === 'required-for-wheels'),
    symmetry: a.symmetry,
    shading: s.shading,
    lod: { levels, ratio: LOD_RULES.ratio, screenHeights },
    local: {
      weld: LOCAL_RULES.weld,
      removeIslandsBelowAreaPct: LOCAL_RULES.removeIslandsBelowAreaPct,
      simplifyError: LOCAL_RULES.simplifyError,
      pivot: a.pivot,
      collider: a.collider,
      colliderMaxTris: a.collider === 'convex' ? LOCAL_RULES.convexColliderMaxTris : LOCAL_RULES.meshColliderMaxTris,
      flattenBottom: a.pivot === 'bottom-center' && !rigApply,
      maxVertsPerMesh: p.maxVertsPerMesh
    },
    scale: resolveScale(a, tables, selection),
    naming: { categoryFolder: CATEGORY_FOLDERS[a.id] },
    unity: {
      meshCompression: p.meshCompression,
      animationType,
      generateLightmapUVs: staticFlags.includes('ContributeGI'),
      importBlendShapes: false,
      textureMaxSize: texture.px,
      collider: a.collider,
      staticFlags,
      lodScreenHeights: [...screenHeights]
    }
  }
}
