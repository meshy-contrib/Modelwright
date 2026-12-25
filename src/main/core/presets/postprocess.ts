import { clamp, toSlug } from '@shared/common'
import { DEFAULT_LOD_SCREEN_HEIGHTS, LOCAL_RULES, LOD_RULES } from '@shared/data/presets'
import type { ColliderRequest, LodLevelSpec, LodSpec, PostProcessOptions, PostProcessOverrides } from '@shared/domain/postprocess'
import { SIMPLIFY_ERROR_MAX, SIMPLIFY_ERROR_MIN } from '@shared/domain/postprocess'
import { faceSmoothingFor } from '@shared/domain/preset'
import type { ColliderRule, PlatformProfile, PresetTables, ResolvedPreset } from '@shared/domain/preset'
import { lodScreenHeights } from './resolve'

const NEUTRAL_LIMITS = { materialsMax: 8, bonesMax: 256 } as const

const SLUG_RE = /^[A-Za-z][A-Za-z0-9]{0,47}$/

export function colliderRequestFor(rule: ColliderRule | null, maxMeshTriangles: number): ColliderRequest {
  const base: ColliderRequest = {
    mode: 'auto',
    capsuleDirection: 1,
    capsuleFit: 'bounds',
    maxHullVertices: LOCAL_RULES.hullMaxVertices,
    maxMeshTriangles
  }
  switch (rule) {
    case null:
      return base
    case 'none':
      return { ...base, mode: 'none' }
    case 'box':
      return { ...base, mode: 'box' }
    case 'sphere':
      return { ...base, mode: 'sphere' }
    case 'convex':
      return { ...base, mode: 'convex' }
    case 'capsule':
      return { ...base, mode: 'capsule' }
    case 'capsule-z':
      return { ...base, mode: 'capsule', capsuleDirection: 2 }
    case 'capsule-trunk':
      return { ...base, mode: 'capsule', capsuleFit: 'trunk' }
    case 'mesh-simplified':
      return { ...base, mode: 'mesh' }
  }
}

/** `levels` counts the levels beyond LOD0; `heights` has one more entry, the cull height. */
function lodSpecFor(levels: number, heights: readonly number[], ratio: number): LodSpec {
  const h0 = heights[0] ?? DEFAULT_LOD_SCREEN_HEIGHTS[0] ?? 0.6
  const specs: LodLevelSpec[] = []
  for (let i = 0; i < levels; i++) {
    specs.push({
      ratio: Math.pow(ratio, i + 1),
      maxError: LOD_RULES.maxErrors[i] ?? LOD_RULES.maxErrors[LOD_RULES.maxErrors.length - 1] ?? 0.08,
      screenHeight: heights[i + 1] ?? (specs[i - 1]?.screenHeight ?? h0) * 0.5
    })
  }
  const last = specs[specs.length - 1]
  return { lod0ScreenHeight: h0, levels: specs, cullHeight: last !== undefined ? last.screenHeight : h0 }
}

function simplifyErrorFor(resolved: ResolvedPreset | null, overrides: PostProcessOverrides): number {
  const chosen = overrides.simplifyError
  if (typeof chosen === 'number' && Number.isFinite(chosen)) return clamp(chosen, SIMPLIFY_ERROR_MIN, SIMPLIFY_ERROR_MAX)
  return resolved?.local.simplifyError ?? LOCAL_RULES.simplifyError
}

/** `resolved: null` = neutral clean-up: no triangle budget, no LODs, one joined mesh. */
export function buildPostProcessOptions(
  tables: PresetTables,
  resolved: ResolvedPreset | null,
  overrides: PostProcessOverrides,
  name: string,
  frozenPlatform: PlatformProfile | null = null
): PostProcessOptions {
  const slug = SLUG_RE.test(name) ? name : toSlug(name)

  const triangleBudget =
    overrides.triangleTarget !== null
      ? { target: overrides.triangleTarget, max: overrides.triangleTarget }
      : resolved !== null
        ? { target: resolved.tris.target, max: resolved.tris.max }
        : null

  // generated meshes arrive centred on their bounding box
  const pivot = overrides.pivot ?? resolved?.local.pivot ?? 'bottom-center'

  const scale =
    overrides.sizeMeters !== null
      ? { axis: resolved?.scale.axis ?? ('longest' as const), meters: overrides.sizeMeters }
      : resolved !== null && resolved.scale.source !== 'provider_auto'
        ? { axis: resolved.scale.axis, meters: resolved.scale.meters }
        : null

  const levels = clamp(Math.floor(overrides.lodLevels ?? resolved?.lod.levels ?? 0), 0, LOD_RULES.maxLevels)
  const platform = resolved === null ? undefined : (frozenPlatform ?? tables.platforms.find((p) => p.id === resolved.platform))
  const heights =
    resolved !== null && levels === resolved.lod.levels
      ? resolved.lod.screenHeights
      : lodScreenHeights(platform?.lodScreenHeights ?? DEFAULT_LOD_SCREEN_HEIGHTS, levels)

  const collider = colliderRequestFor(resolved?.local.collider ?? null, resolved?.local.colliderMaxTris ?? LOCAL_RULES.meshColliderMaxTris)
  if (overrides.colliderMode !== null) collider.mode = overrides.colliderMode

  const textureMaxSize = overrides.textureMaxSize ?? resolved?.texture.px ?? null

  let minTexelDensityPxPerM: number | null = null
  const meters = overrides.sizeMeters ?? resolved?.scale.meters ?? 0
  if (resolved !== null && platform !== undefined && meters > 0) {
    const achievable = (textureMaxSize ?? resolved.texture.px) / meters
    minTexelDensityPxPerM = Math.max(1, Math.round(Math.min(platform.texelDensityPxPerM, achievable) / 2))
  }

  return {
    name: slug,
    platform: resolved?.platform ?? null,
    triangleBudget,
    simplifyError: simplifyErrorFor(resolved, overrides),
    clean: {
      weld: resolved?.local.weld ?? LOCAL_RULES.weld,
      join: resolved !== null ? !resolved.parts : true,
      dropDegenerate: true,
      removeIslandsBelowAreaPct: resolved?.local.removeIslandsBelowAreaPct ?? LOCAL_RULES.removeIslandsBelowAreaPct,
      fixInverted: true,
      capHoles: { maxEdges: LOCAL_RULES.capHoles.maxEdges, maxExtentShare: LOCAL_RULES.capHoles.maxExtentShare }
    },
    normalize: {
      pivot,
      pivotPoint: overrides.pivotPoint,
      scale,
      snapToGrid: resolved?.scale.snapToGrid ?? null,
      yawDegrees: overrides.yawDegrees ?? 0,
      faceForward: overrides.yawDegrees === null || overrides.yawDegrees === undefined,
      flattenBottom: (resolved?.local.flattenBottom ?? false) && pivot === 'bottom-center'
    },
    textures: {
      maxSize: textureMaxSize,
      maskHalf: resolved?.texture.maps.includes('mask@half') ?? false,
      dropNormal: resolved !== null ? !resolved.texture.normalMap : false
    },
    shading: resolved?.shading ?? 'smooth',
    // generators carve the painted eyes of anime faces into the mesh
    face: faceSmoothingFor(resolved),
    neuronRig: overrides.neuronRig ?? null,
    motions: overrides.motions ?? null,
    weightFix: overrides.weightFix ?? null,
    lods: lodSpecFor(levels, heights, resolved?.lod.ratio ?? LOD_RULES.ratio),
    collider,
    maxVertsPerMesh: resolved?.local.maxVertsPerMesh ?? null,
    maxInfluences: resolved?.rig.influencesMax ?? 4,
    limits: {
      materialsMax: resolved?.materialsMax ?? NEUTRAL_LIMITS.materialsMax,
      bonesMax: resolved?.rig.bonesMax ?? NEUTRAL_LIMITS.bonesMax,
      minTexelDensityPxPerM
    },
    exports: overrides.exports !== null ? [...overrides.exports] : []
  }
}
