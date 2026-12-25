// Job request <-> draft chain of cloud requests, built like in the planner and `providers:validate`.

import type { ImageId } from '@shared/common'
import type { ViewSlot } from '@shared/domain/image'
import { VIEW_SLOTS } from '@shared/domain/image'
import type { GenerateJobRequest, ModelOpJobRequest } from '@shared/domain/job'
import type {
  ChainOpSpec,
  CloudRequest,
  GenerateRequest,
  ImageInput,
  PostOpRequest
} from '@shared/domain/provider'
import { chainRequest, isGenerateOp, specOf } from '@shared/domain/provider'
import type { ImageTarget } from './images'

function generationRequestOf(request: GenerateJobRequest): GenerateRequest {
  const { provider, params, input } = request
  if (input.mode === 'text') {
    return { op: 'text_to_3d', provider, prompt: input.prompt, negativePrompt: input.negativePrompt, params }
  }
  if (input.mode === 'image') {
    return { op: 'image_to_3d', provider, image: { kind: 'library', imageId: input.imageId }, params }
  }
  const views: Partial<Record<ViewSlot, ImageInput>> = {}
  for (const slot of VIEW_SLOTS) {
    const imageId = input.views[slot]
    if (imageId !== undefined) views[slot] = { kind: 'library', imageId }
  }
  return { op: 'multiview_to_3d', provider, views, params }
}

export function draftChain(request: GenerateJobRequest | ModelOpJobRequest): CloudRequest[] {
  if (request.kind === 'generate') {
    return [generationRequestOf(request), ...request.chain.map((spec) => chainRequest(spec, request.provider))]
  }
  const op: PostOpRequest = { ...request.op, provider: request.provider, source: { kind: 'version', versionId: request.versionId } } as PostOpRequest
  return [op]
}

function isPostOp(request: CloudRequest): request is PostOpRequest {
  return !isGenerateOp(request.op)
}

export function withValidatedChain(
  request: GenerateJobRequest | ModelOpJobRequest,
  validated: readonly CloudRequest[]
): GenerateJobRequest | ModelOpJobRequest {
  if (request.kind === 'generate') {
    const first = validated[0]
    const chain = validated.slice(1).filter(isPostOp).map(specOf)
    if (first === undefined || isPostOp(first)) return request
    const input =
      request.input.mode === 'text' && first.op === 'text_to_3d'
        ? { ...request.input, prompt: first.prompt, negativePrompt: first.negativePrompt }
        : request.input
    return { ...request, input, params: first.params, chain }
  }
  const first = validated[0]
  if (first === undefined || !isPostOp(first)) return request
  return { ...request, op: specOf(first) }
}

function pushImage(targets: ImageTarget[], input: ImageInput | null | undefined, role: ImageTarget['role'], view: ViewSlot | null): void {
  if (input !== null && input !== undefined && input.kind === 'library') targets.push({ imageId: input.imageId, view, role })
}

function auxImagesOf(spec: ChainOpSpec, targets: ImageTarget[]): void {
  if (spec.op !== 'texture') return
  const prompt = spec.prompt
  if (prompt.kind === 'text') pushImage(targets, prompt.styleImage, 'aux', null)
  else if (prompt.kind === 'image') pushImage(targets, prompt.image, 'aux', null)
  else if (prompt.kind === 'multiview') {
    for (const slot of VIEW_SLOTS) pushImage(targets, prompt.views[slot], 'aux', null)
  }
}

export function imageTargetsOf(request: GenerateJobRequest | ModelOpJobRequest): ImageTarget[] {
  const targets: ImageTarget[] = []
  if (request.kind === 'generate') {
    const input = request.input
    if (input.mode === 'image') targets.push({ imageId: input.imageId, view: null, role: 'input' })
    else if (input.mode === 'multiview') {
      for (const slot of VIEW_SLOTS) {
        const imageId: ImageId | undefined = input.views[slot]
        if (imageId !== undefined) targets.push({ imageId, view: slot, role: 'input' })
      }
    }
    for (const spec of request.chain) auxImagesOf(spec, targets)
  } else {
    auxImagesOf(request.op, targets)
  }
  return targets
}
