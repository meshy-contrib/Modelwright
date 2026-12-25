// Whether a version can be converted to FBX in the cloud, by which provider and for how many credits.
// Tried in order: the provider that made the model, then the default 3D provider.

import { factsOfVersion } from '@shared/domain/asset'
import type { AssetFile, AssetVersion } from '@shared/domain/asset'
import type { ConvertRequest, CostEstimate, Model3dProviderId, ProviderConfigStatus, SourceCaps } from '@shared/domain/provider'
import type { Library } from '../library/types'
import type { Model3dProvider } from '../providers/model3d/types'

const MAX_ANCESTORS = 64

export interface CloudFbxDeps {
  library: Pick<Library, 'getVersion' | 'getAsset' | 'findChainHandle'>
  adapter: (id: Model3dProviderId) => Model3dProvider
  defaultProvider: Model3dProviderId | null
  /** null = not known right now, the credential check of the job then decides. */
  status: readonly ProviderConfigStatus[] | null
}

export interface CloudFbxRoute {
  provider: Model3dProviderId
  request: ConvertRequest
  cost: CostEstimate | null
}

function needsRiggedConvert(version: AssetVersion): boolean {
  return version.kind !== 'static' || version.flags.rigged || version.flags.animated
}

function uploadableModelFile(version: AssetVersion, source: SourceCaps): AssetFile | null {
  const accepted = (file: AssetFile): boolean => source.formats.length === 0 || source.formats.some((f) => f === file.format)
  const model = version.files.find((f) => f.role === 'model')
  const file = model !== undefined && accepted(model) ? model : version.files.find((f) => f.role === 'model_export' && accepted(f))
  if (file === undefined) return null
  return source.maxBytes !== null && file.bytes > source.maxBytes ? null : file
}

function cloudFbxRequest(version: AssetVersion, provider: Model3dProvider): ConvertRequest | null {
  const caps = provider.catalog().opCaps.convert
  const rigged = needsRiggedConvert(version)
  if (caps === undefined || !(rigged ? caps.riggedFormats : caps.formats).includes('fbx')) return null
  return {
    op: 'convert',
    provider: provider.id,
    source: { kind: 'version', versionId: version.id },
    format: 'fbx',
    quad: false,
    targetFaces: null,
    textureSize: null,
    textureFormat: caps.textureFormats.includes('png') ? 'png' : null,
    pivotToBottomCenter: false,
    flattenBottom: false,
    scaleFactor: 1,
    forwardAxis: null,
    withAnimation: rigged && caps.options.includes('withAnimation'),
    animateInPlace: false,
    packUv: false,
    bake: false,
    extra: {}
  }
}

function cloudFbxCandidates(version: AssetVersion, deps: Pick<CloudFbxDeps, 'library' | 'defaultProvider'>): Model3dProviderId[] {
  const out: Model3dProviderId[] = []
  const add = (id: Model3dProviderId | null | undefined): void => {
    if (id !== null && id !== undefined && !out.includes(id)) out.push(id)
  }
  let cursor: AssetVersion | null = version
  for (let i = 0; i < MAX_ANCESTORS && cursor !== null; i++) {
    if (cursor.provenance !== null) {
      add(cursor.provenance.provider)
      break
    }
    cursor = cursor.parentId === null ? null : deps.library.getVersion(cursor.parentId)
  }
  add(deps.library.getAsset(version.assetId)?.provider)
  add(deps.defaultProvider)
  return out
}

function routeWith(version: AssetVersion, providerId: Model3dProviderId, deps: CloudFbxDeps): CloudFbxRoute | null {
  let provider: Model3dProvider
  try {
    provider = deps.adapter(providerId)
  } catch {
    return null
  }
  const request = cloudFbxRequest(version, provider)
  const source = provider.catalog().opCaps.convert?.source
  if (request === null || source === undefined) return null

  const chained = source.task && deps.library.findChainHandle(version.id, providerId, 'convert') !== null
  const uploadable = source.upload && uploadableModelFile(version, source) !== null
  if (!chained && !uploadable) return null

  const status = deps.status?.find((s) => s.ref.family === 'model3d' && s.ref.id === providerId)
  if (status !== undefined && (!status.configured || (status.ops !== null && !status.ops.includes('convert')))) return null

  const validation = provider.validate(request, factsOfVersion(version))
  if (!validation.ok || validation.issues.some((issue) => issue.severity === 'block')) return null
  const cost = provider.estimateCost([validation.request])
  return { provider: providerId, request: validation.request, cost: cost.basis === 'unknown' ? null : cost }
}

export function chooseCloudFbxRoute(version: AssetVersion, deps: CloudFbxDeps): CloudFbxRoute | null {
  for (const providerId of cloudFbxCandidates(version, deps)) {
    try {
      const route = routeWith(version, providerId, deps)
      if (route !== null) return route
    } catch {
      // no convert prices, or the rules failed on this input
    }
  }
  return null
}
