// Dry run of one post-processing stage for many assets. Mirrors the `postprocess` step runner (jobs/runners/local.ts).

import { keepAssembledParts } from '@shared/domain/postprocess'
import type { AssetId } from '@shared/common'
import { sameResultVersion, unprocessedSource } from '@shared/domain/asset'
import type { Asset, AssetVersion, PostprocessPlanRequest, PostprocessPlanRow, PostprocessSkipReason } from '@shared/domain/asset'
import type { PostprocessStage } from '@shared/domain/job'
import { NO_PRESET_OVERRIDES } from '@shared/domain/preset'
import type { PresetSelection, ResolvedPreset } from '@shared/domain/preset'
import type { PresetService } from '@main/core/presets/types'
import { statOrNull } from './fsx'
import type { Library } from './types'

export interface PostprocessPlanDeps {
  library: Pick<Library, 'getDetail' | 'abs'>
  presets: Pick<PresetService, 'resolve' | 'postProcessOptions'>
  /** `settings.defaults.preset`, for assets without a preset. */
  defaultSelection: () => PresetSelection
  busyAssets: () => ReadonlySet<AssetId>
}

/** Selection of the current version, else the asset's type with the default platform and style. */
function ownSelection(asset: Asset, current: AssetVersion, defaults: PresetSelection): PresetSelection {
  return current.preset?.selection ?? { assetType: asset.assetType ?? defaults.assetType, platform: defaults.platform, style: defaults.style, overrides: NO_PRESET_OVERRIDES }
}

function stageFor(request: Pick<PostprocessPlanRequest, 'preset' | 'overrides'>, own: PresetSelection): PostprocessStage {
  if (request.preset === null) return { preset: null, overrides: request.overrides }
  return {
    preset: {
      ...own,
      assetType: request.preset.assetType ?? own.assetType,
      platform: request.preset.platform ?? own.platform,
      style: request.preset.style ?? own.style
    },
    overrides: request.overrides
  }
}

export async function planPostprocess(deps: PostprocessPlanDeps, request: PostprocessPlanRequest): Promise<PostprocessPlanRow[]> {
  const defaults = deps.defaultSelection()
  const busy = deps.busyAssets()
  const rows: PostprocessPlanRow[] = []
  for (const assetId of new Set(request.assetIds)) {
    let detail: ReturnType<Library['getDetail']>
    try {
      detail = deps.library.getDetail(assetId)
    } catch {
      continue
    }
    const { asset, versions } = detail
    const current = versions.find((version) => version.id === asset.currentVersionId)
    if (current === undefined) continue
    const source = request.from === 'original' ? unprocessedSource(current, versions) : current

    const stage = stageFor(request, ownSelection(asset, current, defaults))
    // unresolved preset: no limits, as in the step runner
    let resolved: ResolvedPreset | null = null
    if (stage.preset !== null) {
      try {
        resolved = deps.presets.resolve(stage.preset)
      } catch {
        resolved = null
      }
    }
    const options = keepAssembledParts(deps.presets.postProcessOptions(resolved, stage.overrides, asset.slug), asset.tags)

    let skip: PostprocessSkipReason | null = null
    if (asset.deletedAt !== null) skip = 'trashed'
    else if (source.modelFormat !== 'glb') skip = 'not_gltf'
    else if (source.kind !== 'static' || source.flags.rigged || source.flags.animated) skip = 'rigged'
    else if (!(await modelFileExists(deps, source))) skip = 'file_missing'
    else if (busy.has(asset.id)) skip = 'busy'

    const same = sameResultVersion(versions, source.id, options)
    rows.push({
      asset,
      source: { versionId: source.id, index: source.index, triangles: source.stats?.triangles ?? null },
      skip,
      stage,
      options,
      same: same === null ? null : { index: same.index }
    })
  }
  return rows
}

async function modelFileExists(deps: PostprocessPlanDeps, version: AssetVersion): Promise<boolean> {
  try {
    return (await statOrNull(deps.library.abs(version.modelPath)))?.isFile === true
  } catch {
    return false
  }
}
