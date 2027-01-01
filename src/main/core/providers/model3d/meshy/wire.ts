// Normalised request -> Meshy body. Local files travel inline as data URIs; `redacted` is the copy without them.

import { readFile, stat } from 'node:fs/promises'
import { AppFailure } from '@shared/common'
import type { JsonObject, LocalizedText } from '@shared/common'
import type { ViewSlot } from '@shared/domain/image'
import type {
  CloudOp,
  GenerationParams,
  ProviderInputRef,
  ResolvedCloudRequest,
  ResolvedImageInput,
  ResolvedModelInput,
  TextureQuality
} from '@shared/domain/provider'
import { fail, unplannable } from '../shared/errors'
import { withExtras } from '../shared/extras'
import { mapStrings, urlWithoutQuery } from '../shared/files'
import { assertImageBytes, imageMime, trustedLocalPath } from '../shared/localInput'
import { INLINE_IMAGE_MAX_BYTES, INLINE_MODEL_MAX_BYTES, MESHY_CATALOG, MESHY_ID, TEXT_MOTION_DURATION, meshyModel } from './catalog'

/** Task creation families. */
export type MeshyFamily = 'text-to-3d' | 'image-to-3d' | 'multi-image-to-3d' | 'retexture' | 'remesh' | 'convert' | 'rigging' | 'animations' | 'text-to-motion'

export const MESHY_FAMILIES = ['text-to-3d', 'image-to-3d', 'multi-image-to-3d', 'retexture', 'remesh', 'convert', 'rigging', 'animations', 'text-to-motion'] as const satisfies readonly MeshyFamily[]

export const FAMILY_PATH: Record<MeshyFamily, string> = {
  'text-to-3d': '/v2/text-to-3d',
  'image-to-3d': '/v2/image-to-3d',
  'multi-image-to-3d': '/v2/multi-image-to-3d',
  retexture: '/v2/retexture',
  remesh: '/v2/remesh',
  convert: '/v2/convert',
  rigging: '/v2/rigging',
  animations: '/v2/animations',
  'text-to-motion': '/v2/text-to-motion'
}

export const FAMILY_TASK_TYPE: Record<MeshyFamily, string> = {
  'text-to-3d': 'text-to-3d',
  'image-to-3d': 'image-to-3d',
  'multi-image-to-3d': 'multi-image-to-3d',
  retexture: 'retexture',
  remesh: 'remesh',
  convert: 'convert',
  rigging: 'rig',
  animations: 'animate',
  'text-to-motion': 'text-to-motion'
}

export interface PlanFacts {
  family: MeshyFamily
  /** Text-to-3D: preview / refine. Text motion: motion (the clip) / apply (the clip on the rig). */
  stage: 'preview' | 'refine' | 'motion' | 'apply' | null
  refinePlanned: boolean
  primaryFormat: string
  rigType: string | null
}

export interface WirePlan extends PlanFacts {
  body: JsonObject
  /** Inlined files as `inline:<mime>:<bytes>:<sha256 prefix>`. */
  redacted: JsonObject
}

/** Meshy reads the first image as the front view, the order of the others is free. */
const VIEW_ORDER: readonly ViewSlot[] = ['front', 'left', 'back', 'right', 'top', 'bottom', 'left_front', 'right_front']

const REFINE_ONLY_KEYS: ReadonlySet<string> = new Set(['texture_prompt', 'texture_image_url', 'texture_richness'])
const BOTH_STAGE_KEYS: ReadonlySet<string> = new Set(['moderation', 'alpha_thumbnail', 'origin_at', 'name'])

function textureResolution(quality: TextureQuality): '2k' | '4k' | '8k' {
  if (quality === 'extreme') return '8k'
  if (quality === 'detailed') return '4k'
  return '2k'
}

function tooLarge(bytes: number, maxBytes: number, what: LocalizedText, model: boolean): Error {
  const mb = (value: number): string => (value / (1024 * 1024)).toFixed(value >= 10 * 1024 * 1024 ? 0 : 1)
  const hintEn = model ? ' Continue from the Meshy task that produced it, or reduce it locally first.' : ' Reduce its resolution or save it as JPEG.'
  const hintZh = model ? '请基于生成它的 Meshy 任务继续，或先在本地减面、压缩贴图。' : '请降低分辨率或改存为 JPEG。'
  return fail(MESHY_ID, 'invalid_input', `The ${what.en} is ${mb(bytes)} MB, above the limit of ${mb(maxBytes)} MB per request.${hintEn}`, {
    messageZh: `${what.zh}为 ${mb(bytes)} MB，超过单次请求 ${mb(maxBytes)} MB 的上限。${hintZh}`,
    messageJa: `${what.ja}が ${mb(bytes)} MB あり、1 回のリクエストの上限 ${mb(maxBytes)} MB を超えています。${model ? '生成元の Meshy タスクから続けるか、先にローカルでポリゴン削減やテクスチャの圧縮をしてください。' : '解像度を下げるか、JPEG で保存し直してください。'}`,
    details: { bytes, limitBytes: maxBytes }
  })
}

class Inliner {
  private readonly redactions = new Map<string, string>()

  constructor(private readonly roots: readonly string[]) {}

  private async inline(ref: ProviderInputRef, mime: string, maxBytes: number, what: LocalizedText): Promise<string> {
    const model = mime === 'application/octet-stream'
    const file = await trustedLocalPath(MESHY_ID, ref, this.roots)
    let data: Buffer
    try {
      const onDisk = (await stat(file)).size
      if (onDisk > maxBytes) throw tooLarge(onDisk, maxBytes, what, model)
      data = await readFile(file)
    } catch (thrown) {
      if (thrown instanceof AppFailure) throw thrown
      throw fail(MESHY_ID, 'io', `The ${what.en} could not be read from disk.`, { messageZh: `无法读取${what.zh}文件。`, messageJa: `${what.ja}のファイルを読み込めませんでした。`, cause: thrown })
    }
    if (!model) assertImageBytes(MESHY_ID, data)
    const uri = `data:${mime};base64,${data.toString('base64')}`
    this.redactions.set(uri, `inline:${mime}:${data.byteLength}:${(ref.sha256 ?? '').slice(0, 16)}`)
    return uri
  }

  /** Records the link without its query string, which can hold an access token. */
  private link(url: string): string {
    this.redactions.set(url, urlWithoutQuery(url))
    return url
  }

  private own(ref: ProviderInputRef): void {
    if (ref.provider !== MESHY_ID) {
      throw fail(MESHY_ID, 'internal', 'This input was prepared for another provider and cannot be used with Meshy.', { messageZh: '输入文件是为其他服务商准备的，不能用于 Meshy。', messageJa: 'この入力ファイルは別のプロバイダー用に準備されたもので、Meshy では使えません。' })
    }
  }

  async image(input: ResolvedImageInput): Promise<string> {
    if (input.kind === 'task') {
      throw fail(MESHY_ID, 'unsupported', 'Meshy takes images as files or links only.', { messageZh: 'Meshy 的图片输入仅支持文件或链接。', messageJa: 'Meshy の画像入力はファイルかリンクのみ対応しています。' })
    }
    const ref = input.ref
    this.own(ref)
    if (ref.kind === 'url') return this.link(ref.value)
    if (ref.kind !== 'local') {
      throw fail(MESHY_ID, 'internal', 'Meshy does not support this kind of input.', { messageZh: 'Meshy 不支持此输入方式。', messageJa: 'Meshy はこの入力方法に対応していません。' })
    }
    const mime = imageMime(ref.mime)
    if (mime !== 'image/png' && mime !== 'image/jpeg' && mime !== 'image/webp') {
      throw fail(MESHY_ID, 'invalid_input', 'Meshy accepts PNG, JPEG and WebP reference images only. Convert the image first.', { messageZh: 'Meshy 只接受 PNG、JPEG 或 WebP 参考图，请先转换格式。', messageJa: 'Meshy が受け付ける参考画像は PNG、JPEG、WebP のみです。先に形式を変換してください。' })
    }
    return this.inline(ref, mime, INLINE_IMAGE_MAX_BYTES, { zh: '参考图', en: 'reference image', ja: '参考画像' })
  }

  async model(input: ResolvedModelInput): Promise<JsonObject> {
    if (input.kind === 'task') {
      if (input.handle.provider !== MESHY_ID) {
        throw fail(MESHY_ID, 'internal', 'Meshy cannot continue from a task of another provider.', { messageZh: '无法基于其他服务商的任务继续执行 Meshy 操作。', messageJa: 'ほかのプロバイダーのタスクから Meshy の操作を続けることはできません。' })
      }
      return { input_task_id: input.handle.taskId }
    }
    const ref = input.ref
    this.own(ref)
    if (ref.kind === 'url') return { model_url: this.link(ref.value) }
    if (ref.kind !== 'local') {
      throw fail(MESHY_ID, 'internal', 'Meshy does not support this kind of input.', { messageZh: 'Meshy 不支持此输入方式。', messageJa: 'Meshy はこの入力方法に対応していません。' })
    }
    return { model_url: await this.inline(ref, 'application/octet-stream', INLINE_MODEL_MAX_BYTES, { zh: '源模型', en: 'source model', ja: '元のモデル' }) }
  }

  redact(body: JsonObject): JsonObject {
    return mapStrings(body, (text) => this.redactions.get(text) ?? text) as JsonObject
  }
}

async function orderedViews<I extends ResolvedImageInput>(views: Partial<Record<ViewSlot, I>>, inliner: Inliner): Promise<string[]> {
  const urls: string[] = []
  for (const slot of VIEW_ORDER) {
    const view = views[slot]
    if (view !== undefined) urls.push(await inliner.image(view))
  }
  return urls
}

function usesQuads(params: GenerationParams): boolean {
  return params.topology === 'quad' && meshyModel(params.model)?.smartTopology !== true
}

/** glTF cannot store quads, FBX can. */
function targetFormats(params: GenerationParams): string[] {
  return Array.from(new Set(['glb', ...(usesQuads(params) ? ['fbx'] : []), ...params.alsoFormats]))
}

function geometryOptions(params: GenerationParams): JsonObject {
  const smart = meshyModel(params.model)?.smartTopology === true
  const body: JsonObject = { ai_model: params.model }
  if (smart) {
    // Smart Topology generates at this count and ignores should_remesh / topology
    if (params.targetFaces !== null) body.target_polycount = params.targetFaces
  } else {
    const remesh = params.targetFaces !== null || params.topology === 'quad'
    body.should_remesh = remesh
    if (remesh) {
      body.topology = params.topology
      if (params.targetFaces !== null) body.target_polycount = params.targetFaces
    }
  }
  if (params.geometryQuality === 'detailed') body.geometry_resolution = '2k'
  if (params.pose !== null) body.pose_mode = params.pose
  if (params.autoSize) body.auto_size = true
  return body
}

function textureOptions(params: GenerationParams, op: 'image_to_3d' | 'multiview_to_3d'): JsonObject {
  if (!params.texture) return { should_texture: false }
  return {
    should_texture: true,
    texture_model: op === 'image_to_3d' && params.model === 'meshy-6-lite' ? 'meshy-6-lite' : 'meshy-7',
    enable_pbr: params.pbr,
    texture_resolution: textureResolution(params.textureQuality)
  }
}

export function convertNeedsRemesh(request: { quad: boolean; targetFaces: number | null }): boolean {
  return request.quad || request.targetFaces !== null
}

/** Convert takes any completed task; remesh accepts fewer task kinds. */
export function remeshAcceptsTaskOf(op: CloudOp | null): boolean {
  return op !== null && (MESHY_CATALOG.opCaps.remesh?.source.taskOps ?? []).includes(op)
}

export function planFacts(request: ResolvedCloudRequest): PlanFacts {
  const single = { stage: null, refinePlanned: false, rigType: null } as const
  switch (request.op) {
    case 'text_to_3d': {
      const p = request.params
      return { family: 'text-to-3d', stage: 'preview', refinePlanned: p.texture || p.pbr, primaryFormat: usesQuads(p) ? 'fbx' : 'glb', rigType: null }
    }
    case 'image_to_3d':
      return { ...single, family: 'image-to-3d', primaryFormat: usesQuads(request.params) ? 'fbx' : 'glb' }
    case 'multiview_to_3d':
      return { ...single, family: 'multi-image-to-3d', primaryFormat: usesQuads(request.params) ? 'fbx' : 'glb' }
    case 'texture':
      return { ...single, family: 'retexture', primaryFormat: 'glb' }
    case 'remesh':
      return { ...single, family: 'remesh', primaryFormat: request.topology === 'quad' ? 'fbx' : 'glb' }
    case 'convert':
      return { ...single, family: convertNeedsRemesh(request) ? 'remesh' : 'convert', primaryFormat: request.format }
    case 'rig':
      return { ...single, family: 'rigging', primaryFormat: request.outFormat, rigType: request.extra.animation_type === 'quadruped' ? 'quadruped' : 'biped' }
    case 'animate':
      if (request.textMotion != null) return { family: 'text-to-motion', stage: 'motion', refinePlanned: true, primaryFormat: request.outFormat, rigType: null }
      return { ...single, family: 'animations', primaryFormat: request.outFormat }
    case 'segment':
      throw unplannable('segmentation')
  }
}

function finish(inliner: Inliner, request: ResolvedCloudRequest, body: JsonObject): WirePlan {
  return { ...planFacts(request), body, redacted: inliner.redact(body) }
}

export async function planSubmit(request: ResolvedCloudRequest, localInputRoots: readonly string[]): Promise<WirePlan> {
  const inliner = new Inliner(localInputRoots)
  switch (request.op) {
    case 'text_to_3d': {
      const p = request.params
      const refinePlanned = planFacts(request).refinePlanned
      const body: JsonObject = { mode: 'preview', prompt: request.prompt, ...geometryOptions(p) }
      if (p.seed !== null) body.seed = p.seed
      body.target_formats = refinePlanned ? ['glb'] : targetFormats(p)
      withExtras(body, p.extra, (key) => !REFINE_ONLY_KEYS.has(key))
      return finish(inliner, request, body)
    }
    case 'image_to_3d': {
      const p = request.params
      const body: JsonObject = { image_url: await inliner.image(request.image), ...geometryOptions(p), ...textureOptions(p, request.op) }
      if (p.enhanceInput !== null) body.image_enhancement = p.enhanceInput
      if (p.delight !== null && p.texture) body.remove_lighting = p.delight
      body.target_formats = targetFormats(p)
      withExtras(body, p.extra)
      return finish(inliner, request, body)
    }
    case 'multiview_to_3d': {
      const p = request.params
      const body: JsonObject = { image_urls: await orderedViews(request.views, inliner), ...geometryOptions(p), ...textureOptions(p, request.op) }
      if (p.enhanceInput !== null) body.image_enhancement = p.enhanceInput
      if (p.delight !== null && p.texture) body.remove_lighting = p.delight
      body.target_formats = targetFormats(p)
      withExtras(body, p.extra)
      return finish(inliner, request, body)
    }
    case 'texture': {
      const body: JsonObject = { ...(await inliner.model(request.source)) }
      const prompt = request.prompt
      if (prompt.kind === 'text') body.texture_prompt = prompt.text
      else if (prompt.kind === 'image') body.texture_image_url = await inliner.image(prompt.image)
      else if (prompt.kind === 'multiview') body.multiview_image_urls = await orderedViews(prompt.views, inliner)
      else throw unplannable('texture from the original reference')
      body.texture_model = request.model === null || request.model === 'meshy-6' || request.model === 'latest' ? 'meshy-7' : request.model
      body.enable_pbr = request.pbr
      body.texture_resolution = textureResolution(request.textureQuality)
      body.target_formats = ['glb']
      if (typeof request.extra.enable_original_uv === 'boolean') body.uv_mode = request.extra.enable_original_uv ? 'preserve' : 'regenerate'
      withExtras(body, request.extra, (key) => key !== 'enable_original_uv')
      return finish(inliner, request, body)
    }
    case 'remesh': {
      const quad = request.topology === 'quad'
      const body: JsonObject = { ...(await inliner.model(request.source)), target_formats: quad ? ['glb', 'fbx'] : ['glb'], topology: request.topology }
      if (request.targetFaces !== null) body.target_polycount = request.targetFaces
      withExtras(body, request.extra)
      return finish(inliner, request, body)
    }
    case 'convert': {
      const source = await inliner.model(request.source)
      if (convertNeedsRemesh(request)) {
        // remesh costs 5 credits, a plain conversion 1
        const body: JsonObject = { ...source, target_formats: [request.format], topology: request.quad ? 'quad' : 'triangle' }
        if (request.targetFaces !== null) body.target_polycount = request.targetFaces
        withExtras(body, request.extra)
        return finish(inliner, request, body)
      }
      const body: JsonObject = { ...source, target_formats: [request.format] }
      withExtras(body, request.extra)
      return finish(inliner, request, body)
    }
    case 'rig': {
      const body: JsonObject = { ...(await inliner.model(request.source)) }
      if (request.heightMeters !== null) body.height_meters = request.heightMeters
      // biped is the default skeleton and the only documented one
      withExtras(body, request.extra)
      return finish(inliner, request, body)
    }
    case 'animate': {
      if (request.source.kind !== 'task' || request.source.handle.provider !== MESHY_ID || request.source.handle.op !== 'rig') {
        throw fail(MESHY_ID, 'validation', 'Meshy animation needs a Meshy rig task as its source.', { messageZh: 'Meshy 动画只能用于 Meshy 的绑骨任务。', messageJa: 'Meshy のアニメーションは、Meshy のリギングタスクにのみ使えます。' })
      }
      if (request.textMotion != null) {
        // `prime` gives the FBX the apply stage takes, `swift` a BVH
        const body: JsonObject = { prompt: request.textMotion.prompt, mode: 'prime', duration: request.textMotion.durationSec ?? TEXT_MOTION_DURATION.default }
        return finish(inliner, request, body)
      }
      const body: JsonObject = { rig_task_id: request.source.handle.taskId, action_ids: request.animations.map(Number) }
      withExtras(body, request.extra)
      return finish(inliner, request, body)
    }
    case 'segment':
      throw unplannable('segmentation')
  }
}

export function planApplyMotion(request: ResolvedCloudRequest, motionTaskId: string): WirePlan {
  if (request.op !== 'animate' || request.textMotion == null || request.source.kind !== 'task') {
    throw unplannable('the apply step of anything but a text motion')
  }
  const body: JsonObject = { rig_task_id: request.source.handle.taskId, motion_task_id: motionTaskId }
  return { family: 'animations', stage: 'apply', refinePlanned: false, primaryFormat: request.outFormat, rigType: null, body, redacted: body }
}

export function planRefine(request: ResolvedCloudRequest, previewTaskId: string): WirePlan {
  if (request.op !== 'text_to_3d') {
    throw unplannable('the refine step of anything but text to 3D')
  }
  const p = request.params
  const body: JsonObject = {
    mode: 'refine',
    preview_task_id: previewTaskId,
    enable_pbr: p.pbr,
    texture_resolution: textureResolution(p.textureQuality)
  }
  // Without `ai_model` the refine follows the preview's model. The refine docs do not list meshy-7.1.
  if (p.delight !== null) body.remove_lighting = p.delight
  if (p.autoSize) body.auto_size = true
  body.target_formats = targetFormats(p)
  withExtras(body, p.extra, (key) => REFINE_ONLY_KEYS.has(key) || BOTH_STAGE_KEYS.has(key))
  return { ...planFacts(request), stage: 'refine', body, redacted: body }
}
