import { AppFailure, appError } from '@shared/common'
import type { Vec3, VersionId } from '@shared/common'
import type { SidecarModelFormat } from '@shared/bridge/sidecar'
import type { Asset, AssetFile, AssetFileRole, AssetVersion } from '@shared/domain/asset'
import type { PipelineManifest } from '@shared/domain/postprocess'
import type { ResolvedPreset } from '@shared/domain/preset'
import type { Model3dProviderId } from '@shared/domain/provider'
import type { ProviderRegistry } from '../../services'
import type { Library } from '../library/types'
import { chooseCloudFbxRoute } from './cloudFbx'
import { isFile } from './fs-retry'
import type { FormatFacts } from './types'

const MAX_ANCESTORS = 32

export interface VersionContext {
  version: AssetVersion
  asset: Asset
  glb: string | null
  fbx: string | null
  obj: string | null
  materialSourceGlb: string | null
  animations: Array<{ path: string; name: string }>
  /** Material files and pictures the OBJ or FBX refers to by name. */
  sides: string[]
  /** A convert version uses its parent's manifest. */
  pipeline: PipelineManifest | null
  preset: ResolvedPreset | null
}

function pick(version: AssetVersion, format: AssetFile['format'], roles: readonly AssetFileRole[]): AssetFile | null {
  for (const role of roles) {
    const hit = version.files.find((f) => f.role === role && f.format === format)
    if (hit !== undefined) return hit
  }
  return null
}

export async function resolveVersion(library: Library, versionId: VersionId): Promise<VersionContext> {
  const version = library.getVersion(versionId)
  const asset = version === null ? null : library.getAsset(version.assetId)
  if (version === null || asset === null) {
    throw new AppFailure(appError('not_found', 'The asset version to send was not found', { messageZh: '找不到要发送的资产版本', messageJa: '送信するアセットのバージョンが見つかりません' }))
  }
  const abs = async (file: AssetFile | null): Promise<string | null> => {
    if (file === null) return null
    const p = library.abs(file.path)
    return (await isFile(p)) ? p : null
  }

  const deliverable: readonly AssetFileRole[] = ['model', 'model_export']
  const glb = await abs(pick(version, 'glb', deliverable))
  const fbx = await abs(pick(version, 'fbx', deliverable))
  const obj = await abs(pick(version, 'obj', deliverable))

  // materials for an FBX: the version's own GLB, else the nearest ancestor's
  let materialSourceGlb = glb ?? (await abs(pick(version, 'glb', ['model_source'])))
  let pipeline = version.pipeline
  let preset = version.preset?.resolved ?? null
  let cursor: AssetVersion | null = version
  for (let i = 0; i < MAX_ANCESTORS && cursor !== null && cursor.parentId !== null; i++) {
    const parent: AssetVersion | null = library.getVersion(cursor.parentId)
    if (parent === null) break
    if (materialSourceGlb === null) materialSourceGlb = await abs(pick(parent, 'glb', ['model', 'model_export']))
    if (cursor.op === 'convert') {
      pipeline ??= parent.pipeline
      preset ??= parent.preset?.resolved ?? null
    } else if (materialSourceGlb !== null) {
      break
    }
    cursor = parent
  }
  // An animate result has a GLB twin of the character. On other versions an `animation` file is a clip the user attached.
  if (materialSourceGlb === null && version.op === 'animate') materialSourceGlb = await abs(pick(version, 'glb', ['animation']))

  const animations: VersionContext['animations'] = []
  const sides: VersionContext['sides'] = []
  for (const f of version.files) {
    const clip = f.role === 'animation' && f.format === 'fbx'
    if (!clip && f.role !== 'texture' && f.format !== 'mtl') continue
    const p = await abs(f)
    if (p === null) continue
    if (clip) animations.push({ path: p, name: f.label ?? '' })
    else sides.push(p)
  }

  return { version, asset, glb, fbx, obj, materialSourceGlb, animations, sides, pipeline, preset }
}

export async function formatFacts(
  ctx: VersionContext,
  library: Library,
  providers: ProviderRegistry,
  defaultProvider: Model3dProviderId | null
): Promise<FormatFacts> {
  const { version } = ctx
  const available: SidecarModelFormat[] = []
  if (ctx.glb !== null) available.push('glb')
  if (ctx.fbx !== null) available.push('fbx')
  if (ctx.obj !== null || (version.kind === 'static' && ctx.glb !== null)) available.push('obj')

  let canCloudConvertToFbx = false
  let cloudConvertCredits: number | null = null
  let cloudConvertProvider: Model3dProviderId | null = null
  if (ctx.fbx === null) {
    const status = await providers.status().catch(() => null)
    const route = chooseCloudFbxRoute(version, { library, adapter: (id) => providers.model3d(id), defaultProvider, status })
    if (route !== null) {
      canCloudConvertToFbx = true
      cloudConvertProvider = route.provider
      if (route.cost !== null && route.cost.unit === 'credits') cloudConvertCredits = route.cost.amount
    }
  }

  return { kind: version.kind, available, canCloudConvertToFbx, cloudConvertCredits, cloudConvertProvider, materialSourceGlb: ctx.materialSourceGlb }
}

/** glTF (+X right, right-handed) -> Unity (left-handed): importers mirror X. */
export function gltfBoundsToUnity(min: Vec3, max: Vec3): { center: Vec3; size: Vec3 } {
  return {
    center: [-(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2],
    size: [Math.abs(max[0] - min[0]), Math.abs(max[1] - min[1]), Math.abs(max[2] - min[2])]
  }
}

/** Preset size (metres along its axis) as bounds with the measured proportions. */
export function scaleToPreset(measured: Vec3, scale: ResolvedPreset['scale']): Vec3 {
  const reference = scale.axis === 'height' ? measured[1] : Math.max(measured[0], measured[1], measured[2])
  if (!(reference > 0) || !(scale.meters > 0)) return measured
  const f = scale.meters / reference
  return [measured[0] * f, measured[1] * f, measured[2] * f]
}
