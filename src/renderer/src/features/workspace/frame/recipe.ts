// Reads `AssetVersion.recipe` and rebuilds the request behind "用相同设置再生成".

import type { ImageId } from '@shared/common'
import type { Asset, AssetVersion } from '@shared/domain/asset'
import { VIEW_SLOTS } from '@shared/domain/image'
import type { ViewSlot } from '@shared/domain/image'
import type { GenerateInput, GenerateJobRequest } from '@shared/domain/job'
import { isGenerateRequest, specOf } from '@shared/domain/provider'
import type { ChainOpSpec, CloudRequest, GenerateRequest, ImageInput } from '@shared/domain/provider'

function libraryId(input: ImageInput | undefined | null): ImageId | null {
  return input !== undefined && input !== null && input.kind === 'library' ? input.imageId : null
}

export function imageIdsOf(request: CloudRequest): ImageId[] {
  const ids: ImageId[] = []
  const push = (input: ImageInput | undefined | null): void => {
    const id = libraryId(input)
    if (id !== null && !ids.includes(id)) ids.push(id)
  }
  if (request.op === 'image_to_3d') push(request.image)
  else if (request.op === 'multiview_to_3d') for (const slot of VIEW_SLOTS) push(request.views[slot])
  else if (request.op === 'texture') {
    const prompt = request.prompt
    if (prompt.kind === 'text') push(prompt.styleImage)
    else if (prompt.kind === 'image') push(prompt.image)
    else if (prompt.kind === 'multiview') for (const slot of VIEW_SLOTS) push(prompt.views[slot])
  }
  return ids
}

/** Generation at the start of the lineage; null for imports. */
export function generationSource(version: AssetVersion, versions: readonly AssetVersion[]): { version: AssetVersion; request: GenerateRequest } | null {
  const byId = new Map(versions.map((v) => [v.id, v]))
  let node: AssetVersion | undefined = version
  for (let depth = 0; node !== undefined && depth < 64; depth++) {
    if (node.recipe.kind === 'cloud' && isGenerateRequest(node.recipe.request)) return { version: node, request: node.recipe.request }
    node = node.parentId === null ? undefined : byId.get(node.parentId)
  }
  return null
}

export function inputOf(request: GenerateRequest): GenerateInput | null {
  switch (request.op) {
    case 'text_to_3d':
      return { mode: 'text', prompt: request.prompt, negativePrompt: request.negativePrompt }
    case 'image_to_3d': {
      const imageId = libraryId(request.image)
      return imageId === null ? null : { mode: 'image', imageId }
    }
    case 'multiview_to_3d': {
      const views: Partial<Record<ViewSlot, ImageId>> = {}
      for (const slot of VIEW_SLOTS) {
        const imageId = libraryId(request.views[slot])
        if (imageId !== null) views[slot] = imageId
      }
      return Object.keys(views).length === 0 ? null : { mode: 'multiview', views }
    }
  }
}

/** Repeats the generation with everything the same job chained after it. null for imports and missing inputs. */
export function regenerateRequest(asset: Asset, version: AssetVersion, versions: readonly AssetVersion[]): GenerateJobRequest | null {
  const source = generationSource(version, versions)
  if (source === null) return null
  const input = inputOf(source.request)
  if (input === null) return null
  // later versions of the same job, oldest first
  const sameJob = source.version.jobId === null ? [] : versions.filter((v) => v.jobId === source.version.jobId && v.index > source.version.index).sort((a, b) => a.index - b.index)
  const chain: ChainOpSpec[] = []
  let postprocess: GenerateJobRequest['postprocess'] = null
  for (const later of sameJob) {
    if (later.recipe.kind === 'cloud' && !isGenerateRequest(later.recipe.request)) chain.push(specOf(later.recipe.request))
    else if (later.recipe.kind === 'postprocess' && later.recipe.overrides.motionsOnly !== true) postprocess = { overrides: later.recipe.overrides }
  }
  return {
    kind: 'generate',
    provider: source.request.provider,
    input,
    params: source.request.params,
    preset: source.version.preset?.selection ?? null,
    chain,
    postprocess,
    deliver: null,
    naming: { name: asset.name, slug: null, category: asset.category, tags: asset.tags },
    targetAssetId: null,
    batch: null,
    acks: null
  }
}
