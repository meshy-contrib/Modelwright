import type {
  ManifestImport,
  SidecarAnimationType,
  SidecarCollider,
  SidecarMeshCompression
} from '@shared/bridge/sidecar'
import type { DeliveryOptions } from '@shared/domain/engine'
import type { ColliderSpec } from '@shared/domain/postprocess'
import { faceSmoothingFor } from '@shared/domain/preset'
import type { ColliderRule, ResolvedPreset } from '@shared/domain/preset'
import type { UnityImportFacts } from './types'

const MESH_COMPRESSION: Record<ResolvedPreset['unity']['meshCompression'], SidecarMeshCompression> = {
  Off: 'off',
  Low: 'low',
  Medium: 'medium',
  High: 'high'
}

/** Schema 1 has no sphere: the plugin fits a box instead. */
function colliderFromSpec(spec: ColliderSpec): SidecarCollider {
  switch (spec.type) {
    case 'box':
    case 'sphere':
      return 'box'
    case 'capsule':
      return 'capsule'
    case 'convex':
      return 'convex'
    case 'mesh':
      return 'mesh'
  }
}

function colliderFromRule(rule: ColliderRule): SidecarCollider {
  switch (rule) {
    case 'none':
      return 'none'
    case 'box':
    case 'sphere':
      return 'box'
    case 'capsule':
    case 'capsule-z':
    case 'capsule-trunk':
      return 'capsule'
    case 'convex':
      return 'convex'
    case 'mesh-simplified':
      return 'mesh'
  }
}

function resolveCollider(resolved: ResolvedPreset | null, options: DeliveryOptions, colliders: readonly ColliderSpec[]): SidecarCollider {
  if (options.collider !== 'auto') return options.collider
  const first = colliders[0]
  if (first !== undefined) return colliderFromSpec(first)
  if (resolved !== null) return colliderFromRule(resolved.unity.collider)
  return 'project'
}

function animationTypeFor(resolved: ResolvedPreset | null, facts: UnityImportFacts): SidecarAnimationType {
  if (facts.kind === 'static') return 'none'
  // glTFast imports skins as Generic; Humanoid needs the ModelImporter (FBX)
  if (facts.format !== 'fbx') return 'generic'
  return resolved?.unity.animationType === 'Human' ? 'humanoid' : 'generic'
}

/** Every field is written out: Unity's JsonUtility reads absent fields as 0 / false. */
export function buildUnityImport(resolved: ResolvedPreset | null, options: DeliveryOptions, facts: UnityImportFacts): ManifestImport {
  const isStatic = facts.kind === 'static'
  const viaModelImporter = facts.format !== 'glb'
  const lodGroup = options.lodGroup && facts.hasLods
  const presetHeights = resolved !== null && resolved.lod.levels > 0 ? resolved.unity.lodScreenHeights : []
  const applyStaticFlags = options.staticFlags && isStatic && (resolved?.unity.staticFlags.length ?? 0) > 0

  return {
    scale: 1,
    // FBX / OBJ units vary: the plugin measures the bounds and corrects globalScale
    fitToBounds: viaModelImporter && facts.targetSize !== null,
    meshCompression: MESH_COMPRESSION[resolved?.unity.meshCompression ?? 'Off'],
    readWrite: false,
    // only useful on objects flagged ContributeGI
    generateLightmapUVs: applyStaticFlags && (resolved?.unity.generateLightmapUVs ?? false),
    importBlendShapes: resolved !== null ? resolved.unity.importBlendShapes : !isStatic,
    keepQuads: false,
    bakeAxisConversion: true,
    // Static FBX / OBJ has no local LODs: Unity 6.2+ can generate Mesh LODs, which ignore skin weights.
    generateMeshLods: isStatic && viaModelImporter && !facts.hasLods && options.lodGroup && resolved !== null && resolved.lod.levels > 0,
    animationType: animationTypeFor(resolved, facts),
    collider: resolveCollider(resolved, options, facts.colliders),
    lodGroup,
    lodScreenHeights: lodGroup ? (facts.lodScreenHeights.length > 0 ? [...facts.lodScreenHeights] : [...presetHeights]) : [],
    staticFlags: applyStaticFlags,
    createPrefab: options.createPrefab,
    // `baked` = the helper joints of 权重整理
    cloth: !isStatic && facts.skirtHelpers === true ? 'baked' : 'off',
    face: faceSmoothingFor(resolved),
    playground: options.playground === true
  }
}
