// Normalised request -> TokenHub `/api/3d/submit` body. Local images are inlined as base64: 6 MB for the main image and
// 6 MB for all views together. Meshes go as URLs.

import { readFile } from 'node:fs/promises'
import type { JsonObject, JsonValue, LocalizedText } from '@shared/common'
import { megabytes } from '@shared/data/checklists'
import type { ViewSlot } from '@shared/domain/image'
import { urlExtension } from '../../../../net/download'
import { fail, unplannable } from '../shared/errors'
import { withExtras } from '../shared/extras'
import { mapStrings, urlWithoutQuery } from '../shared/files'
import { assertImageBytes, imageMime, trustedLocalPath } from '../shared/localInput'
import type {
  CloudRequest,
  GenerationParams,
  ResolvedCloudRequest,
  ResolvedImageInput,
  ResolvedModelInput,
  TaskHandle
} from '@shared/domain/provider'
import {
  HUNYUAN_ID,
  HY_FORMAT,
  HY_MOTION,
  HY_RIGGING,
  HY_RETOPOLOGY,
  HY_TEXTURE,
  INLINE_IMAGE_MAX_BYTES,
  KIND_MODEL,
  VIEWS_3_1,
  VIEWS_BASE,
  canonicalModel,
  hunyuanModel
} from './catalog'
import type { HunyuanKind } from './catalog'
import { TEXT_MOTION_PRESET, motionTypeOf } from './motions'

export interface PlanFacts {
  kind: HunyuanKind
  model: string
  /** first one present becomes the primary output */
  primaryFormats: string[]
}

export interface WirePlan extends PlanFacts {
  body: JsonObject
  redacted: JsonObject
  inputUrl: string | null
  inputTask: { taskId: string; model: string } | null
}

export interface SourceFile {
  type: string
  url: string
  task: { taskId: string; model: string } | null
}

export interface Resolvers {
  taskFile: (handle: TaskHandle, accept: readonly string[]) => Promise<SourceFile>
  rigMesh: (rig: TaskHandle) => Promise<SourceFile>
  rigFbx: (rig: TaskHandle) => Promise<string>
}

/** order of `multi_view_images`; the front view is the main image */
const VIEW_ORDER: readonly ViewSlot[] = [...VIEWS_BASE, ...VIEWS_3_1]

export function tooLarge(bytes: number, what: LocalizedText): Error {
  const limit = megabytes(INLINE_IMAGE_MAX_BYTES)
  return fail(
    HUNYUAN_ID,
    'invalid_input',
    `${what.en} is ${megabytes(bytes)} MB, above the Hunyuan3D limit of ${limit} MB. Reduce the resolution or use JPEG.`,
    {
      messageZh: `${what.zh}为 ${megabytes(bytes)} MB，超过混元生3D 的 ${limit} MB 上限。请降低分辨率或改用 JPEG。`,
      messageJa: `${what.ja}が ${megabytes(bytes)} MB あり、Hunyuan3D の上限 ${limit} MB を超えています。解像度を下げるか、JPEG を使ってください。`,
      details: { bytes, limitBytes: INLINE_IMAGE_MAX_BYTES }
    }
  )
}

// extras that the plan puts into other fields
const isGenerationExtra = (key: string): boolean => key !== 'sketch'
const isMotionExtra = (key: string): boolean => !['motion_prompt', 'motion_duration', 'enable_rewrite', 'enable_duration_est'].includes(key)

class Inliner {
  private readonly redactions = new Map<string, string>()

  constructor(private readonly roots: readonly string[]) {}

  async image(input: ResolvedImageInput, formats: readonly string[], what: LocalizedText): Promise<{ base64: string; mime: string; bytes: number } | { url: string }> {
    if (input.kind === 'task') {
      throw fail(HUNYUAN_ID, 'unsupported', 'Hunyuan3D takes images as files or links only.', { messageZh: '混元生3D 的图片输入仅支持文件或链接。', messageJa: 'Hunyuan3D の画像入力はファイルかリンクのみ対応しています。' })
    }
    const ref = input.ref
    if (ref.provider !== HUNYUAN_ID) {
      throw fail(HUNYUAN_ID, 'internal', 'This input was prepared for another provider and cannot be used with Hunyuan3D.', { messageZh: '输入文件是为其他服务商准备的，不能用于混元生3D。', messageJa: 'この入力ファイルは別のプロバイダー用に準備されたもので、Hunyuan3D では使えません。' })
    }
    if (ref.kind === 'url') {
      this.redactions.set(ref.value, urlWithoutQuery(ref.value))
      return { url: ref.value }
    }
    if (ref.kind !== 'local') {
      throw fail(HUNYUAN_ID, 'internal', 'Hunyuan3D does not support this kind of input.', { messageZh: '混元生3D 不支持此输入方式。', messageJa: 'Hunyuan3D はこの入力方法に対応していません。' })
    }
    const mime = imageMime(ref.mime)
    if (!formats.includes(mime.replace('image/', ''))) {
      const list = formats.map((f) => f.toUpperCase()).join(' / ')
      throw fail(HUNYUAN_ID, 'invalid_input', `${what.en} must be ${list}.`, { messageZh: `${what.zh}仅支持 ${list} 格式。`, messageJa: `${what.ja}は ${list} 形式のみ対応しています。` })
    }
    const file = await trustedLocalPath(HUNYUAN_ID, ref, this.roots)
    let data: Buffer
    try {
      data = await readFile(file)
    } catch (thrown) {
      throw fail(HUNYUAN_ID, 'io', `${what.en} could not be read from disk.`, { messageZh: `无法读取${what.zh}文件。`, messageJa: `${what.ja}のファイルを読み込めませんでした。`, cause: thrown })
    }
    if (data.byteLength > INLINE_IMAGE_MAX_BYTES) throw tooLarge(data.byteLength, what)
    assertImageBytes(HUNYUAN_ID, data)
    const base64 = data.toString('base64')
    const note = `inline:${mime}:${data.byteLength}:${(ref.sha256 ?? '').slice(0, 16)}`
    this.redactions.set(base64, note)
    return { base64, mime, bytes: data.byteLength }
  }

  url(value: string): string {
    this.redactions.set(value, urlWithoutQuery(value))
    return value
  }

  redact(body: JsonObject): JsonObject {
    return mapStrings(body, (text) => this.redactions.get(text) ?? text) as JsonObject
  }
}

const MAIN_IMAGE = { zh: '参考图', en: 'The reference image', ja: '参考画像' }
const VIEW_IMAGE = { zh: '多视图图片', en: 'A view image', ja: 'マルチビュー画像' }

async function mainImage(input: ResolvedImageInput, inliner: Inliner): Promise<JsonObject> {
  const image = await inliner.image(input, ['png', 'jpeg', 'webp'], MAIN_IMAGE)
  return 'url' in image ? { image_url: image.url } : { image_base64: image.base64 }
}

async function viewImages(views: Partial<Record<ViewSlot, ResolvedImageInput>>, inliner: Inliner): Promise<JsonValue[]> {
  const list: JsonValue[] = []
  let bytes = 0
  for (const slot of VIEW_ORDER) {
    const view = views[slot]
    if (view === undefined) continue
    // "支持图片格式：支持 jpg 或 png"
    const image = await inliner.image(view, ['png', 'jpeg'], VIEW_IMAGE)
    if ('url' in image) {
      list.push({ view_type: slot, view_image_url: image.url })
    } else {
      bytes += image.bytes
      if (bytes > INLINE_IMAGE_MAX_BYTES) throw tooLarge(bytes, { zh: '全部多视图图片合计', en: 'All view images together', ja: 'マルチビュー画像の合計' })
      list.push({ view_type: slot, view_image_base64: image.base64 })
    }
  }
  return list
}

function proOptions(params: GenerationParams): JsonObject {
  const sketch = params.extra['sketch'] === true
  const type = sketch ? 'Sketch' : params.lowPoly ? 'LowPoly' : params.texture || params.pbr ? 'Normal' : 'Geometry'
  const body: JsonObject = { model: canonicalModel(params.model), generate_type: type }
  if (type !== 'Geometry') body.enable_pbr = params.pbr
  if (type === 'LowPoly') body.polygon_type = params.topology === 'quad' ? 'quadrilateral' : 'triangle'
  else if (params.targetFaces !== null) body.face_count = params.targetFaces
  const also = params.alsoFormats[0]
  if (also !== undefined) body.result_format = also.toLowerCase()
  if (type === 'Normal' && params.textureQuality === 'extreme' && hunyuanModel(params.model)?.texRes === true) body.tex_res = '8k'
  return body
}

/** Express returns one format, OBJ by default. */
function expressOptions(params: GenerationParams): JsonObject {
  const textured = params.texture || params.pbr
  const body: JsonObject = { model: KIND_MODEL.express, result_format: 'glb' }
  if (textured) body.enable_pbr = params.pbr
  else body.enable_geometry = true
  return body
}

function generationFacts(params: GenerationParams): PlanFacts {
  const model = hunyuanModel(params.model)
  const kind: HunyuanKind = model?.kind === 'express' ? 'express' : 'pro'
  const wireModel = kind === 'express' ? KIND_MODEL.express : canonicalModel(params.model)
  // GLB cannot hold quads: prefer the FBX if requested, else the OBJ
  if (kind === 'pro' && params.lowPoly && params.topology === 'quad') return { kind, model: wireModel, primaryFormats: ['fbx', 'obj', 'glb'] }
  return { kind, model: wireModel, primaryFormats: ['glb', 'fbx', 'obj', 'usdz', 'stl'] }
}

export function planFacts(request: CloudRequest | ResolvedCloudRequest): PlanFacts {
  switch (request.op) {
    case 'text_to_3d':
    case 'image_to_3d':
    case 'multiview_to_3d':
      return generationFacts(request.params)
    case 'texture':
      return { kind: 'texture', model: HY_TEXTURE, primaryFormats: ['glb', 'obj', 'fbx'] }
    case 'remesh':
      return { kind: 'retopology', model: HY_RETOPOLOGY, primaryFormats: request.topology === 'quad' ? ['fbx', 'obj', 'glb'] : ['glb', 'fbx', 'obj'] }
    case 'rig':
      return { kind: 'rig', model: HY_RIGGING, primaryFormats: ['fbx', 'glb'] }
    case 'animate':
      return request.animations[0] === TEXT_MOTION_PRESET ? { kind: 'motion', model: HY_MOTION, primaryFormats: ['fbx', 'glb'] } : { kind: 'rig', model: HY_RIGGING, primaryFormats: ['fbx', 'glb'] }
    case 'convert':
      return { kind: 'convert', model: HY_FORMAT, primaryFormats: [request.format] }
    case 'segment':
      throw unplannable('segmentation')
  }
}

async function sourceFile(input: ResolvedModelInput, accept: readonly string[], resolvers: Resolvers, inliner: Inliner): Promise<SourceFile> {
  if (input.kind === 'task') {
    const file = await resolvers.taskFile(input.handle, accept)
    return { type: file.type, url: inliner.url(file.url), task: file.task }
  }
  const ref = input.ref
  if (ref.kind !== 'url') {
    throw fail(HUNYUAN_ID, 'unsupported', 'The source model must come from a finished Hunyuan task or a public URL.', {
      messageZh: '源模型需来自已完成的混元任务，或可公开访问的链接。',
      messageJa: '元のモデルには、完了した Hunyuan のタスクか、公開アクセスできるリンクを使ってください。'
    })
  }
  const type = urlExtension(ref.value) ?? ''
  if (!accept.includes(type)) {
    throw fail(HUNYUAN_ID, 'invalid_input', `This action accepts ${accept.join(' / ')} source files.`, { messageZh: `此操作的源模型仅支持 ${accept.join(' / ')} 格式。`, messageJa: `この操作で使える元のモデルは ${accept.join(' / ')} 形式のみです。` })
  }
  return { type, url: inliner.url(ref.value), task: null }
}

function finish(facts: PlanFacts, body: JsonObject, inliner: Inliner, source: SourceFile | null): WirePlan {
  // the query string of a user's own URL can hold its access token
  const inputUrl = source === null ? null : source.task !== null ? urlWithoutQuery(source.url) : source.url
  return { ...facts, body, redacted: inliner.redact(body), inputUrl, inputTask: source?.task ?? null }
}

export async function planSubmit(request: ResolvedCloudRequest, resolvers: Resolvers, localInputRoots: readonly string[]): Promise<WirePlan> {
  const inliner = new Inliner(localInputRoots)
  const facts = planFacts(request)
  switch (request.op) {
    case 'text_to_3d': {
      const body: JsonObject = { ...(facts.kind === 'express' ? expressOptions(request.params) : proOptions(request.params)), prompt: request.prompt }
      return finish(facts, withExtras(body, request.params.extra, isGenerationExtra), inliner, null)
    }
    case 'image_to_3d': {
      const body: JsonObject = { ...(facts.kind === 'express' ? expressOptions(request.params) : proOptions(request.params)), ...(await mainImage(request.image, inliner)) }
      return finish(facts, withExtras(body, request.params.extra, isGenerationExtra), inliner, null)
    }
    case 'multiview_to_3d': {
      const front = request.views.front
      if (front === undefined) throw unplannable('views without the front')
      const body: JsonObject = { ...proOptions(request.params), ...(await mainImage(front, inliner)), multi_view_images: await viewImages(request.views, inliner) }
      return finish(facts, withExtras(body, request.params.extra, isGenerationExtra), inliner, null)
    }
    case 'texture': {
      const source = await sourceFile(request.source, ['glb', 'obj'], resolvers, inliner)
      const body: JsonObject = { model: HY_TEXTURE, file_3d: { url: source.url, type: source.type } }
      const prompt = request.prompt
      const reference = async (input: ResolvedImageInput): Promise<JsonObject> => {
        // "格式支持 jpg、jpeg、png"
        const image = await inliner.image(input, ['png', 'jpeg'], MAIN_IMAGE)
        return 'url' in image ? { url: image.url } : { base64: image.base64 }
      }
      if (prompt.kind === 'image') body.image = await reference(prompt.image)
      else if (prompt.kind === 'multiview') {
        const front = prompt.views.front
        if (front === undefined) throw unplannable('texture views without the front')
        body.image = await reference(front)
        body.multi_view_images = await viewImages(prompt.views, inliner)
      } else throw unplannable(`texture from ${prompt.kind}`)
      body.enable_pbr = request.pbr
      return finish(facts, withExtras(body, request.extra), inliner, source)
    }
    case 'remesh': {
      const source = await sourceFile(request.source, ['glb', 'obj', 'fbx'], resolvers, inliner)
      const body: JsonObject = { model: HY_RETOPOLOGY, file_3d: { url: source.url, type: source.type }, polygon_type: request.topology === 'quad' ? 'quadrilateral' : 'triangle' }
      return finish(facts, withExtras(body, request.extra), inliner, source)
    }
    case 'rig': {
      const source = await sourceFile(request.source, ['fbx', 'glb'], resolvers, inliner)
      const body: JsonObject = { model: HY_RIGGING, file_3d: { url: source.url, type: source.type } }
      return finish(facts, withExtras(body, request.extra), inliner, source)
    }
    case 'animate': {
      if (request.source.kind !== 'task' || request.source.handle.provider !== HUNYUAN_ID) {
        throw fail(HUNYUAN_ID, 'validation', 'Hunyuan motions need a finished Hunyuan rig task.', { messageZh: '混元动作只能用于已完成的混元绑骨任务。', messageJa: 'Hunyuan のモーションは、完了した Hunyuan のリギングタスクにのみ使えます。' })
      }
      const rig = request.source.handle
      const preset = request.animations[0] ?? ''
      if (preset === TEXT_MOTION_PRESET) {
        // older recipes keep the words in the `motion_prompt` extra
        const prompt = request.textMotion?.prompt ?? request.extra['motion_prompt']
        if (typeof prompt !== 'string') throw unplannable('a text motion without a description')
        const fbx = inliner.url(await resolvers.rigFbx(rig))
        const body: JsonObject = { model: HY_MOTION, prompt, retarget_file: { url: fbx }, enable_mesh: true }
        const duration = request.textMotion?.durationSec ?? request.extra['motion_duration']
        if (typeof duration === 'number') body.duration = duration
        for (const key of ['enable_rewrite', 'enable_duration_est'] as const) if (request.extra[key] === true) body[key] = true
        return finish(facts, withExtras(body, request.extra, isMotionExtra), inliner, null)
      }
      const motion = motionTypeOf(preset)
      if (motion === null) throw unplannable(`motion "${preset}"`)
      const mesh = await resolvers.rigMesh(rig)
      const body: JsonObject = { model: HY_RIGGING, file_3d: { url: inliner.url(mesh.url), type: mesh.type }, motion_type: motion }
      return finish(facts, withExtras(body, request.extra, isMotionExtra), inliner, { ...mesh, url: mesh.url })
    }
    case 'convert': {
      // /137182: 「支持 zip，fbx，glb 格式3D 文件输入」, a zip as the package of an OBJ
      const source = await sourceFile(request.source, ['glb', 'fbx'], resolvers, inliner)
      const body: JsonObject = { model: HY_FORMAT, file: { url: source.url }, format: request.format.toUpperCase() }
      return finish(facts, withExtras(body, request.extra), inliner, source)
    }
    case 'segment':
      throw unplannable('segmentation')
  }
}
