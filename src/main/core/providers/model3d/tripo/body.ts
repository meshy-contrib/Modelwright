// Normalised request -> Tripo V3 body. Tripo ignores unknown fields without an error.
// Options are sent only when they differ from the server default: the P series rejects some keys even as `false`,
// and an extra key on convert can move the task to the dearer price tier.

import { failure } from '@shared/common'
import type { JsonObject, JsonValue } from '@shared/common'
import type { ViewSlot } from '@shared/domain/image'
import type {
  ExtraParams,
  ModelFileFormat,
  ResolvedCloudRequest,
  ResolvedImageInput,
  ResolvedModelInput,
  RigRequest,
  RigType
} from '@shared/domain/provider'
import { unplannable } from '../shared/errors'
import { withExtras } from '../shared/extras'
import { findModel, tripoCatalog } from './catalog'
import { DECIMATE_BASIC, DECIMATE_SMART, RIG_V10, RIG_V25, RIG_V30, TEXTURE_V35, TRIPO_ENDPOINTS, tripoTextureDelightDefault } from './wire'
import type { TripoKind } from './wire'

export interface WireRequest {
  kind: TripoKind
  path: string
  taskType: string
  body: JsonObject
}

function imageRef(input: ResolvedImageInput): string {
  if (input.kind === 'task') {
    if (input.handle.provider !== 'tripo') throw failure('validation', 'The reference image task belongs to another provider', '参考图任务属于其他服务商', '参考画像のタスクは別のプロバイダーのものです')
    return input.handle.taskId
  }
  if (input.ref.provider !== 'tripo' || input.ref.kind === 'local') throw failure('validation', 'The reference image has not been uploaded to Tripo', '参考图尚未上传到 Tripo', '参考画像が Tripo にアップロードされていません')
  return input.ref.value
}

/** Object form for `texture_prompt`, which takes no task id. */
function fileObject(input: ResolvedImageInput): JsonObject {
  if (input.kind === 'task') throw failure('validation', 'A texture reference must be an uploaded image', '贴图参考图必须是已上传的图片', 'テクスチャの参考画像には、アップロード済みの画像を指定してください')
  if (input.ref.provider !== 'tripo' || input.ref.kind === 'local') throw failure('validation', 'The reference image has not been uploaded to Tripo', '参考图尚未上传到 Tripo', '参考画像が Tripo にアップロードされていません')
  return input.ref.kind === 'url' ? { url: input.ref.value } : { file_token: input.ref.value }
}

/** Task id, file token or URL; Tripo reads a bare UUID as a task. */
export function modelRef(source: ResolvedModelInput): string {
  if (source.kind === 'task') {
    if (source.handle.provider !== 'tripo') throw failure('validation', 'The source task belongs to another provider', '源任务属于其他服务商', '元のタスクは別のプロバイダーのものです')
    if (source.handle.data['stage'] === 'rig_check') throw failure('validation', 'The source task is a rig pre-check and has no model', '源任务为绑骨预检，没有模型', '元のタスクはリギングの事前チェックで、モデルがありません')
    return source.handle.taskId
  }
  if (source.ref.provider !== 'tripo' || source.ref.kind === 'local') throw failure('validation', 'The source model has not been uploaded to Tripo', '源模型尚未上传到 Tripo', '元のモデルが Tripo にアップロードされていません')
  return source.ref.value
}

function put(body: JsonObject, key: string, value: JsonValue | undefined): void {
  if (value !== undefined) body[key] = value
}

const VIEW_ORDER: readonly ViewSlot[] = ['front', 'left', 'back', 'right']

const CONVERT_FORMAT: Partial<Record<ModelFileFormat, string>> = {
  glb: 'GLTF',
  gltf: 'GLTF',
  fbx: 'FBX',
  obj: 'OBJ',
  usdz: 'USDZ',
  stl: 'STL',
  '3mf': '3MF'
}

function wire(kind: TripoKind, body: JsonObject): WireRequest {
  const endpoint = TRIPO_ENDPOINTS[kind]
  return { kind, path: endpoint.path, taskType: endpoint.taskType, body }
}

export function buildRigRequest(request: RigRequest<ResolvedModelInput>, rigType: RigType, model: string): WireRequest {
  const body: JsonObject = {
    input: modelRef(request.source),
    // server default is v1.0, bipeds only
    model,
    rig_type: rigType,
    spec: request.skeleton === 'mixamo' ? 'mixamo' : 'tripo',
    out_format: request.outFormat
  }
  return wire('rig', withExtras(body, request.extra))
}

/**
 * Bipeds: v3.0, or v1.0 when chosen. Other types: v2.5, or v3.0 when chosen.
 * `legacy` = handle without `rigPlan`: bipeds stay on v1.0.
 */
export function rigModelOf(request: RigRequest<ResolvedModelInput>, rigType: RigType | null, legacy = false): string {
  if (legacy) {
    if (rigType === null) return request.model ?? RIG_V10
    return rigType === 'biped' ? RIG_V10 : RIG_V25
  }
  if (rigType === null) return request.model ?? RIG_V30
  if (request.model === RIG_V30) return RIG_V30
  if (rigType === 'biped') return request.model === RIG_V10 ? RIG_V10 : RIG_V30
  return RIG_V25
}

/** 2 = `rigModelOf` with v3.0; older handles have none. */
export const RIG_PLAN = 2

export function buildWireRequest(request: ResolvedCloudRequest): WireRequest {
  switch (request.op) {
    case 'text_to_3d':
    case 'image_to_3d':
    case 'multiview_to_3d': {
      const p = request.params
      const model = findModel(p.model)
      if (!model) throw unplannable(`model "${p.model}"`)
      const has = (feature: (typeof model.features)[number]): boolean => model.features.includes(feature)
      const body: JsonObject = { model: model.id }

      if (request.op === 'text_to_3d') {
        body['prompt'] = request.prompt
        if (request.negativePrompt !== null && request.negativePrompt.trim() !== '') body['negative_prompt'] = request.negativePrompt
      } else if (request.op === 'image_to_3d') {
        body['input'] = imageRef(request.image)
        if (p.enhanceInput !== null) body['enable_image_autofix'] = p.enhanceInput
      } else {
        // one object per view with one key each, front is mandatory
        const inputs: JsonObject[] = []
        for (const slot of VIEW_ORDER) {
          const view = request.views[slot]
          if (view !== undefined) inputs.push({ [slot]: imageRef(view) })
        }
        body['inputs'] = inputs
      }

      const parts = p.parts && has('parts')
      // an omitted `texture` counts as true, which `generate_parts` rejects
      const texture = parts ? false : p.texture || p.pbr
      const pbr = parts ? false : p.pbr
      body['texture'] = texture
      body['pbr'] = pbr
      if (texture) {
        if (p.textureQuality !== 'standard' && has(`texture_${p.textureQuality}`)) body['texture_quality'] = p.textureQuality
        const pinned = p.extra['texture_version']
        const needsV35 = (p.textureQuality === 'fast' && has('texture_fast')) || (p.delight === true && has('delight'))
        const textureVersion = needsV35 ? TEXTURE_V35 : typeof pinned === 'string' ? pinned : undefined
        put(body, 'texture_version', textureVersion)
        // Tripo's default for `delight`: on for an explicit v3.5, off for v3.0 and an omitted version
        if (has('delight') && textureVersion === TEXTURE_V35) {
          if (p.delight !== null) body['delight'] = p.delight
          else if (pinned !== TEXTURE_V35) body['delight'] = false
        }
      }
      if (p.geometryQuality === 'detailed' && has('geometry_detailed')) body['geometry_quality'] = 'detailed'
      if (p.targetFaces !== null) body['face_limit'] = p.targetFaces
      if (p.topology === 'quad' && has('quad') && !parts) body['quad'] = true
      if (p.lowPoly && has('low_poly')) body['smart_low_poly'] = true
      if (parts) body['generate_parts'] = true
      if (p.autoSize && has('auto_size')) body['auto_size'] = true
      if (p.seed !== null) body['model_seed'] = p.seed
      if (p.textureSeed !== null && texture) body['texture_seed'] = p.textureSeed

      const extra: ExtraParams = { ...p.extra }
      delete extra['texture_version']
      for (const spec of tripoCatalog().extras) {
        if (spec.op === request.op && spec.models !== undefined && !spec.models.includes(model.id)) delete extra[spec.key]
      }
      const kind: TripoKind = request.op === 'text_to_3d' ? 'text_to_model' : request.op === 'image_to_3d' ? 'image_to_model' : 'multiview_to_model'
      return wire(kind, withExtras(body, extra))
    }

    case 'texture': {
      const body: JsonObject = { input: modelRef(request.source) }
      put(body, 'model', request.textureQuality === 'fast' ? TEXTURE_V35 : (request.model ?? undefined))
      const prompt = request.prompt
      if (prompt.kind === 'text') {
        const texturePrompt: JsonObject = { text: prompt.text }
        if (prompt.styleImage) texturePrompt['style_image'] = fileObject(prompt.styleImage)
        body['texture_prompt'] = texturePrompt
      } else if (prompt.kind === 'image') {
        body['texture_prompt'] = { image: fileObject(prompt.image) }
      } else if (prompt.kind === 'multiview') {
        // four, in this order: [front, left, back, right]
        const images: JsonObject[] = []
        for (const slot of VIEW_ORDER) {
          const view = prompt.views[slot]
          if (view === undefined) throw unplannable(`texture without the ${slot} view`)
          images.push(fileObject(view))
        }
        body['texture_prompt'] = { images }
      }
      body['texture'] = true
      body['pbr'] = request.pbr
      if (request.textureQuality !== 'standard') body['texture_quality'] = request.textureQuality
      if (request.seed !== null) body['texture_seed'] = request.seed
      if (request.partNames !== null && request.partNames.length > 0) body['part_names'] = request.partNames
      const delight = request.extra['delight']
      body['delight'] = typeof delight === 'boolean' ? delight : tripoTextureDelightDefault(request.textureQuality === 'fast' ? TEXTURE_V35 : request.model, request.textureQuality)
      return wire('texture', withExtras(body, request.extra))
    }

    case 'remesh': {
      const smart = request.mode === 'retopology'
      const body: JsonObject = { input: modelRef(request.source), model: smart ? DECIMATE_SMART : DECIMATE_BASIC }
      if (request.targetFaces !== null) body['face_limit'] = request.targetFaces
      if (request.topology === 'quad') body['quad'] = true
      // v2.0 only, defaults to true
      if (smart && !request.bakeTextures) body['bake'] = false
      return wire('decimate', withExtras(body, request.extra))
    }

    case 'rig':
      return wire('rig_check', { input: modelRef(request.source) })

    case 'animate': {
      if (request.source.kind !== 'task' || request.source.handle.op !== 'rig') {
        throw failure('validation', 'Animation needs a finished Tripo rig task', '动画只能用于已完成的 Tripo 绑骨任务', 'アニメーションは、完了した Tripo のリギングタスクにのみ使えます')
      }
      const animations = [...new Set(request.animations)]
      const body: JsonObject = { input: modelRef(request.source) }
      // `animation` and `animations` are mutually exclusive
      if (animations.length === 1) body['animation'] = animations[0] as string
      else body['animations'] = animations
      if (request.outFormat === 'fbx') body['out_format'] = 'fbx'
      if (request.inPlace) body['animate_in_place'] = true
      // server default is true
      if (!request.withGeometry) body['export_with_geometry'] = false
      return wire('retarget', withExtras(body, request.extra))
    }

    case 'convert': {
      const format = CONVERT_FORMAT[request.format]
      if (!format) throw unplannable(`conversion to ${request.format}`)
      const body: JsonObject = { input: modelRef(request.source), format }
      if (request.quad) body['quad'] = true
      if (request.targetFaces !== null) body['face_limit'] = request.targetFaces
      if (request.textureSize !== null) body['texture_size'] = request.textureSize
      // the docs disagree on the FBX default (JPEG or PNG)
      const textureFormat = request.textureFormat ?? (request.format === 'fbx' ? 'png' : null)
      if (textureFormat !== null) body['texture_format'] = textureFormat === 'png' ? 'PNG' : 'JPEG'
      if (request.pivotToBottomCenter) body['pivot_to_center_bottom'] = true
      if (request.flattenBottom) body['flatten_bottom'] = true
      if (request.scaleFactor !== 1) body['scale_factor'] = request.scaleFactor
      if (request.forwardAxis !== null) body['export_orientation'] = request.forwardAxis
      if (!request.withAnimation) body['with_animation'] = false
      if (request.animateInPlace) body['animate_in_place'] = true
      if (request.packUv) body['pack_uv'] = true
      if (!request.bake) body['bake'] = false
      return wire('convert', withExtras(body, request.extra))
    }

    case 'segment': {
      const body: JsonObject = { input: modelRef(request.source) }
      put(body, 'model', request.model ?? undefined)
      if (request.granularity !== null) body['segmentation_granularity'] = request.granularity
      return wire('segment', withExtras(body, request.extra))
    }
  }
}
