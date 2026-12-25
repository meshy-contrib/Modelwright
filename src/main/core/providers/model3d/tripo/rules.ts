import { clamp } from '@shared/common'
import type { JsonValue, LocalizedText } from '@shared/common'
import { VIEW_SLOT_LABELS } from '@shared/data/checklists'
import { isGenerateOp } from '@shared/domain/provider'
import type {
  AnimateRequest,
  CloudOp,
  CloudRequest,
  ConvertRequest,
  ExtraParams,
  GenerateRequest,
  ImageInput,
  IntRange,
  Model3dDescriptor,
  Model3dFeature,
  ModelFileFormat,
  ModelInput,
  ParamIssue,
  ParamValidation,
  PostOp,
  RemeshRequest,
  RigRequest,
  RigType,
  SegmentRequest,
  SourceCaps,
  TextureQuality,
  TextureRequest,
  UpstreamFacts
} from '@shared/domain/provider'
import { findAnimationPreset } from './animations'
import { findModel, tripoCatalog } from './catalog'
import {
  ANIMATIONS_PER_TASK,
  MODEL_V25,
  MODEL_V31,
  NEGATIVE_PROMPT_MAX_CHARS,
  PROMPT_MAX_CHARS,
  RIG_CHECK_MIME,
  RIG_CHECK_URL,
  RIG_V10,
  RIG_V25,
  RIG_V30,
  SEGMENT_V10,
  SEGMENT_V20,
  TEXTURE_V25,
  TEXTURE_V30,
  TEXTURE_V35,
  isPSeries,
  tripoTextureDelightDefault
} from './wire'

const NORMALISED_WIRE_KEYS: Record<'generate' | PostOp, readonly string[]> = {
  generate: [
    'model',
    'model_version',
    'prompt',
    'negative_prompt',
    'input',
    'inputs',
    'texture',
    'pbr',
    'texture_quality',
    'geometry_quality',
    'face_limit',
    'quad',
    'smart_low_poly',
    'generate_parts',
    'auto_size',
    'model_seed',
    'texture_seed',
    'delight',
    'enable_image_autofix',
    'image_autofix'
  ],
  texture: ['input', 'model', 'model_version', 'texture_prompt', 'pbr', 'texture', 'texture_quality', 'texture_seed', 'part_names'],
  remesh: ['input', 'model', 'face_limit', 'quad', 'bake'],
  rig: ['input', 'model', 'model_version', 'rig_type', 'topology', 'spec', 'out_format'],
  animate: ['input', 'animation', 'animations', 'out_format', 'animate_in_place', 'export_with_geometry'],
  convert: [
    'input',
    'format',
    'quad',
    'face_limit',
    'texture_size',
    'texture_format',
    'pivot_to_center_bottom',
    'flatten_bottom',
    'scale_factor',
    'export_orientation',
    'with_animation',
    'animate_in_place',
    'pack_uv',
    'bake'
  ],
  segment: ['input', 'model', 'model_version', 'segmentation_granularity']
}

class Findings {
  readonly issues: ParamIssue[] = []
  changed = false

  private push(code: string, severity: ParamIssue['severity'], path: string, message: LocalizedText, fix: ParamIssue['fix']): void {
    this.issues.push({ code, severity, path, message, fix })
  }

  block(code: string, path: string, zh: string, en: string, ja: string): void {
    this.push(code, 'block', path, { zh, en, ja }, null)
  }

  note(code: string, severity: 'warn' | 'info', path: string, zh: string, en: string, ja: string): void {
    this.push(code, severity, path, { zh, en, ja }, null)
  }

  fixed(code: string, severity: 'warn' | 'info', path: string, from: JsonValue, to: JsonValue, zh: string, en: string, ja: string): void {
    this.changed = true
    this.push(code, severity, path, { zh, en, ja }, { from, to })
  }
}

export function validateTripoRequest<R extends CloudRequest>(request: R, upstream?: UpstreamFacts | null): ParamValidation<R> {
  const draft: CloudRequest = structuredClone(request)
  const f = new Findings()

  retireLegacyVersions(draft, f)
  switch (draft.op) {
    case 'text_to_3d':
    case 'image_to_3d':
    case 'multiview_to_3d':
      validateGeneration(draft, f)
      break
    case 'texture':
      validateTexture(draft, upstream ?? null, f)
      break
    case 'remesh':
      validateRemesh(draft, upstream ?? null, f)
      break
    case 'rig':
      validateRig(draft, upstream ?? null, f)
      break
    case 'animate':
      validateAnimate(draft, upstream ?? null, f)
      break
    case 'convert':
      validateConvert(draft, upstream ?? null, f)
      break
    case 'segment':
      validateSegment(draft, upstream ?? null, f)
      break
  }

  return {
    ok: !f.issues.some((i) => i.severity === 'block'),
    request: f.changed ? (draft as R) : request,
    issues: f.issues
  }
}

/**
 * Versions Tripo discontinued on 2026-12-01 (developers.tripo3d.ai/en/blog/legacy-model-deprecation), with their
 * replacements for saved forms and recipes. Texture v3.0 runs as v3.5 without delighting.
 */
function retireLegacyVersions(r: CloudRequest, f: Findings): void {
  switch (r.op) {
    case 'text_to_3d':
    case 'image_to_3d':
    case 'multiview_to_3d': {
      const p = r.params
      if (p.model === MODEL_V25) {
        p.model = MODEL_V31
        f.fixed('model_retired', 'warn', 'params.model', MODEL_V25, MODEL_V31, 'Tripo 已停用 H2.5，已改用 H3.1', 'Tripo has discontinued H2.5; H3.1 is used instead', 'Tripo で H2.5 の提供が終了したため、H3.1 に変更しました')
      }
      if (p.extra['texture_version'] === TEXTURE_V25) {
        delete p.extra['texture_version']
        f.fixed('texture_version_retired', 'warn', 'params.extra.texture_version', TEXTURE_V25, null, 'Tripo 已停用贴图 v2.5，已改用默认版本', 'Tripo has discontinued texture v2.5; the default version is used instead', 'Tripo でテクスチャ v2.5 の提供が終了したため、デフォルトのバージョンに変更しました')
      }
      break
    }
    case 'texture':
      if (r.model === TEXTURE_V25) {
        r.model = TEXTURE_V30
        f.fixed('texture_model_retired', 'warn', 'model', TEXTURE_V25, TEXTURE_V30, 'Tripo 已停用贴图 v2.5，已改用 v3.0', 'Tripo has discontinued texture v2.5; v3.0 is used instead', 'Tripo でテクスチャ v2.5 の提供が終了したため、v3.0 に変更しました')
      }
      break
    case 'segment':
      if (r.model === SEGMENT_V10) {
        r.model = SEGMENT_V20
        f.fixed('segment_model_retired', 'info', 'model', SEGMENT_V10, SEGMENT_V20, 'Tripo 已停用分割 v1.0，已改用 v2.0', 'Tripo has discontinued segmentation v1.0; v2.0 is used instead', 'Tripo で分割 v1.0 の提供が終了したため、v2.0 に変更しました')
      }
      break
    default:
      break
  }
}

// shared checks

function has(model: Model3dDescriptor, feature: Model3dFeature): boolean {
  return model.features.includes(feature)
}

function checkImageInput(input: ImageInput, path: string, f: Findings): void {
  if (input.kind === 'library') return
  if (input.kind === 'task') {
    if (input.handle.provider !== 'tripo') {
      f.block('input_wrong_provider', path, '参考图来自其他服务商的任务，Tripo 无法读取', 'The reference image comes from another provider’s task, so Tripo cannot read it', '参考画像は別のプロバイダーのタスクのもので、Tripo は読み込めません')
    }
    return
  }
  if (input.ref.provider !== 'tripo' || input.ref.kind === 'local') {
    f.block('input_wrong_provider', path, '参考图尚未上传到 Tripo', 'The reference image has not been uploaded to Tripo', '参考画像が Tripo にアップロードされていません')
  }
}

function factsOf(source: ModelInput, upstream: UpstreamFacts | null): UpstreamFacts | null {
  if (upstream) return upstream
  if (source.kind !== 'task') return null
  const op = source.handle.op
  const rigModel = source.handle.data['rigModel']
  const rigType = source.handle.data['rigType']
  const skeleton = source.handle.data['skeleton']
  return {
    op,
    model: op === 'rig' && typeof rigModel === 'string' ? rigModel : null,
    textured: false,
    rigged: op === 'rig' || op === 'animate',
    animated: op === 'animate',
    quad: source.handle.data['quad'] === true,
    rigType: op === 'rig' && typeof rigType === 'string' && Object.hasOwn(RIG_TYPE_NAMES, rigType) ? (rigType as RigType) : null,
    skeleton: op === 'rig' && (skeleton === 'mixamo' || skeleton === 'provider') ? skeleton : null
  }
}

const OP_NAMES: Record<CloudOp, LocalizedText> = {
  text_to_3d: { zh: '文生 3D', en: 'text to 3D', ja: 'テキストから 3D' },
  image_to_3d: { zh: '图生 3D', en: 'image to 3D', ja: '画像から 3D' },
  multiview_to_3d: { zh: '多视图生 3D', en: 'multi-view to 3D', ja: 'マルチビューから 3D' },
  texture: { zh: '贴图', en: 'texturing', ja: 'テクスチャ' },
  remesh: { zh: '重拓扑', en: 'remeshing', ja: 'リトポロジー' },
  rig: { zh: '绑骨', en: 'rigging', ja: 'リギング' },
  animate: { zh: '动画', en: 'animation', ja: 'アニメーション' },
  convert: { zh: '格式转换', en: 'conversion', ja: '形式変換' },
  segment: { zh: '分割', en: 'segmentation', ja: '分割' }
}

function checkSource(op: PostOp, source: ModelInput, caps: SourceCaps, f: Findings): void {
  if (source.kind === 'version' || source.kind === 'previous') return
  if (source.kind === 'task') {
    const handle = source.handle
    if (handle.provider !== 'tripo') {
      f.block('source_wrong_provider', 'source', '源模型来自其他服务商的任务，请先上传模型文件', 'The source model comes from another provider’s task. Upload the model file first', '元のモデルは別のプロバイダーのタスクのものです。先にモデルファイルをアップロードしてください')
    } else if (handle.data['stage'] === 'rig_check') {
      f.block('source_not_finished', 'source', '源任务仍在绑骨预检阶段，没有可用的模型', 'The source task is still at the rig pre-check and has no model', '元のタスクはまだリギングの事前チェック段階で、使えるモデルがありません')
    } else if (!caps.taskOps.includes(handle.op)) {
      f.block(
        'source_op_unsupported',
        'source',
        `${OP_NAMES[op].zh}无法直接使用「${OP_NAMES[handle.op].zh}」任务的结果`,
        `${OP_NAMES[op].en} cannot directly use the result of a ${OP_NAMES[handle.op].en} task`,
        `${OP_NAMES[op].ja}では「${OP_NAMES[handle.op].ja}」タスクの結果を直接使えません`
      )
    }
    return
  }
  if (source.ref.provider !== 'tripo' || source.ref.kind === 'local') {
    f.block('source_wrong_provider', 'source', '源模型尚未上传到 Tripo', 'The source model has not been uploaded to Tripo', '元のモデルが Tripo にアップロードされていません')
  } else if (!caps.upload && source.ref.kind === 'token') {
    f.block('source_needs_task', 'source', `${OP_NAMES[op].zh}只接受 Tripo 任务的结果，无法使用上传的文件`, `${OP_NAMES[op].en} only accepts the result of a Tripo task, not an uploaded file`, `${OP_NAMES[op].ja}は Tripo タスクの結果のみ受け付けます。アップロードしたファイルは使えません`)
  } else if (!caps.url && source.ref.kind === 'url') {
    f.block('source_needs_task', 'source', `${OP_NAMES[op].zh}只接受 Tripo 任务的结果，无法使用链接`, `${OP_NAMES[op].en} only accepts the result of a Tripo task, not a URL`, `${OP_NAMES[op].ja}は Tripo タスクの結果のみ受け付けます。リンクは使えません`)
  }
}

function checkExtras(op: CloudOp, extra: ExtraParams, f: Findings): void {
  const group = isGenerateOp(op) ? 'generate' : op
  const duplicates = NORMALISED_WIRE_KEYS[group]
  const specs = tripoCatalog().extras.filter((s) => s.op === op)
  for (const [key, value] of Object.entries(extra)) {
    const path = `${group === 'generate' ? 'params.' : ''}extra.${key}`
    if (duplicates.includes(key)) {
      f.block('extra_duplicates_field', path, `附加参数 ${key} 与标准参数重复，请使用标准参数`, `Extra parameter "${key}" duplicates a standard field; use the standard field`, `追加パラメーター「${key}」は標準パラメーターと重複しています。標準パラメーターを使ってください`)
      continue
    }
    const spec = specs.find((s) => s.key === key)
    if (!spec) {
      if (key === 'export_orientation') {
        f.note('extra_unknown', 'warn', path, '后续步骤不会沿用生成阶段设置的朝向，请在最后的「格式转换」中设置', 'Later steps do not inherit the orientation set at generation. Set it in the final “Convert” step', '生成時に設定した向きは後続の処理に引き継がれません。最後の「形式変換」で設定してください')
      } else {
        f.note('extra_unknown', 'warn', path, `未知的附加参数 ${key}，将原样发送，Tripo 可能会忽略`, `Unknown extra parameter "${key}": it is sent as is and Tripo may ignore it`, `不明な追加パラメーター「${key}」です。そのまま送信しますが、Tripo に無視される場合があります`)
      }
      continue
    }
    if (value === null) continue
    const ok =
      spec.type === 'boolean'
        ? typeof value === 'boolean'
        : spec.type === 'number'
          ? typeof value === 'number' && Number.isFinite(value)
          : typeof value === 'string' && (spec.values ?? []).includes(value)
    if (!ok) {
      f.block('extra_invalid_value', path, `附加参数 ${key} 的取值无效`, `Extra parameter "${key}" has an invalid value`, `追加パラメーター「${key}」の値が無効です`)
    }
  }
}

function dropExtra(extra: ExtraParams, key: string, pathPrefix: string, f: Findings, code: string, zh: string, en: string, ja: string): void {
  const value = extra[key]
  if (value === undefined || value === null) return
  delete extra[key]
  f.fixed(code, 'warn', `${pathPrefix}extra.${key}`, value, null, zh, en, ja)
}

function clampFaces(value: number, range: IntRange, path: string, f: Findings, zhWhat: string, enWhat: string, jaWhat: string): number {
  const fixedValue = clamp(value, range.min, range.max)
  if (fixedValue !== value) {
    f.fixed(
      'faces_out_of_range',
      'warn',
      path,
      value,
      fixedValue,
      `${zhWhat}的面数范围是 ${range.min.toLocaleString('en-US')}–${range.max.toLocaleString('en-US')}，已调整为 ${fixedValue.toLocaleString('en-US')}`,
      `${enWhat} accepts ${range.min.toLocaleString('en-US')}–${range.max.toLocaleString('en-US')} faces; adjusted to ${fixedValue.toLocaleString('en-US')}`,
      `${jaWhat}のポリゴン数の範囲は ${range.min.toLocaleString('en-US')}–${range.max.toLocaleString('en-US')} です。${fixedValue.toLocaleString('en-US')} に調整しました`
    )
  }
  return fixedValue
}

// generation

function validateGeneration(r: GenerateRequest, f: Findings): void {
  const p = r.params
  const model = findModel(p.model)
  if (!model) {
    f.block('model_unknown', 'params.model', `Tripo 没有模型「${p.model}」`, `Tripo has no model "${p.model}"`, `Tripo にモデル「${p.model}」はありません`)
    return
  }
  const label = model.label

  if (r.op === 'text_to_3d') {
    const length = r.prompt.trim().length
    if (length === 0) f.block('prompt_empty', 'prompt', '请输入提示词', 'Enter a prompt', 'プロンプトを入力してください')
    else if (r.prompt.length > PROMPT_MAX_CHARS) {
      f.block('prompt_too_long', 'prompt', `提示词最长 ${PROMPT_MAX_CHARS} 个字符（当前 ${r.prompt.length}）`, `The prompt is limited to ${PROMPT_MAX_CHARS} characters (now ${r.prompt.length})`, `プロンプトは ${PROMPT_MAX_CHARS} 文字までです（現在 ${r.prompt.length} 文字）`)
    }
    if (r.negativePrompt !== null && r.negativePrompt.length > NEGATIVE_PROMPT_MAX_CHARS) {
      f.block(
        'negative_prompt_too_long',
        'negativePrompt',
        `反向提示词最长 ${NEGATIVE_PROMPT_MAX_CHARS} 个字符（当前 ${r.negativePrompt.length}）`,
        `The negative prompt is limited to ${NEGATIVE_PROMPT_MAX_CHARS} characters (now ${r.negativePrompt.length})`,
        `ネガティブプロンプトは ${NEGATIVE_PROMPT_MAX_CHARS} 文字までです（現在 ${r.negativePrompt.length} 文字）`
      )
    }
  } else if (r.op === 'image_to_3d') {
    checkImageInput(r.image, 'image', f)
  } else {
    const allowed = tripoCatalog().multiview?.views ?? []
    for (const slot of Object.keys(r.views) as Array<keyof typeof r.views>) {
      const input = r.views[slot]
      if (input === undefined) continue
      if (!allowed.includes(slot)) {
        delete r.views[slot]
        f.fixed('view_unsupported', 'warn', `views.${slot}`, slot, null, `Tripo 只接受正面、左、背、右四个视图，已忽略「${VIEW_SLOT_LABELS[slot].zh}」`, `Tripo takes front, left, back and right views only; "${VIEW_SLOT_LABELS[slot].en}" was ignored`, `Tripo が受け付けるビューは正面・左・背面・右の 4 つのみです。「${VIEW_SLOT_LABELS[slot].ja}」は無視しました`)
        continue
      }
      checkImageInput(input, `views.${slot}`, f)
    }
    const count = Object.values(r.views).filter((v) => v !== undefined).length
    if (r.views.front === undefined) f.block('multiview_front_missing', 'views.front', '多视图生成必须提供正面视图', 'Multi-view generation needs a front view', 'マルチビュー生成には正面ビューが必要です')
    else if (count < 2) f.block('multiview_too_few', 'views', '多视图生成至少需要两张视图（正面 + 另一张）', 'Multi-view generation needs at least two views (front plus one more)', 'マルチビュー生成には 2 枚以上のビューが必要です（正面とあと 1 枚）')
  }

  // P1 and P2 need these keys absent: `false` is a 400 on the global platform
  if (p.topology === 'quad' && !has(model, 'quad')) {
    p.topology = 'triangle'
    f.fixed('quad_unsupported', 'warn', 'params.topology', 'quad', 'triangle', `${label.zh} 不支持四边面，已改为三角面。如需四边面，请使用 P2、H3.1 或 H3.0`, `${label.en} has no quad output, so triangles are used. For quads, use P2, H3.1 or H3.0`, `${label.ja} は四角ポリゴンに対応していないため、三角ポリゴンに変更しました。四角ポリゴンが必要な場合は P2、H3.1、H3.0 のいずれかを使ってください`)
  }
  if (p.lowPoly && !has(model, 'low_poly')) {
    p.lowPoly = false
    if (isPSeries(model.id)) {
      f.fixed('low_poly_native', 'info', 'params.lowPoly', true, false, `${label.zh} 为原生低模，无需开启「智能低模」`, `${label.en} is natively low-poly, so “Smart low-poly” is not needed`, `${label.ja} はネイティブのローポリモデルのため、「スマートローポリ」は不要です`)
    } else {
      f.fixed('low_poly_unsupported', 'warn', 'params.lowPoly', true, false, `${label.zh} 不支持智能低模，已关闭`, `${label.en} has no smart low-poly mode; switched off`, `${label.ja} はスマートローポリに対応していないため、オフにしました`)
    }
  }
  if (p.parts && !has(model, 'parts')) {
    p.parts = false
    f.fixed('parts_unsupported', 'warn', 'params.parts', true, false, `${label.zh} 不支持分部件生成，已关闭`, `${label.en} cannot generate parts; switched off`, `${label.ja} はパーツ分け生成に対応していないため、オフにしました`)
  }
  if (p.geometryQuality === 'detailed' && !has(model, 'geometry_detailed')) {
    p.geometryQuality = 'standard'
    f.fixed('geometry_detailed_unsupported', 'warn', 'params.geometryQuality', 'detailed', 'standard', `${label.zh} 不支持超清几何，已改为标准`, `${label.en} has no Ultra geometry; switched to standard`, `${label.ja} は超高精細ジオメトリに対応していないため、標準に変更しました`)
  }
  const tierFeature: Record<TextureQuality, Model3dFeature | null> = {
    fast: 'texture_fast',
    standard: null,
    detailed: 'texture_detailed',
    extreme: 'texture_extreme'
  }
  const neededTier = tierFeature[p.textureQuality]
  if (neededTier !== null && !has(model, neededTier)) {
    const from = p.textureQuality
    p.textureQuality = 'standard'
    f.fixed('texture_quality_unsupported', 'warn', 'params.textureQuality', from, 'standard', `${label.zh} 只有标准贴图质量，已改为标准`, `${label.en} only offers standard texture quality; switched to standard`, `${label.ja} は標準のテクスチャ品質のみのため、標準に変更しました`)
  }
  if (p.autoSize && !has(model, 'auto_size')) {
    p.autoSize = false
    f.fixed('auto_size_unsupported', 'warn', 'params.autoSize', true, false, `${label.zh} 不支持估算真实尺寸，已关闭`, `${label.en} cannot estimate real-world size; switched off`, `${label.ja} は実寸サイズの推定に対応していないため、オフにしました`)
  }
  if (p.delight !== null && !has(model, 'delight')) {
    const from = p.delight
    p.delight = null
    f.fixed('delight_unsupported', 'warn', 'params.delight', from, null, `${label.zh} 不支持去光照开关，已忽略`, `${label.en} has no de-lighting switch; ignored`, `${label.ja} はライティング除去の切り替えに対応していないため、無視しました`)
  }
  if (p.pose !== null) {
    const from = p.pose
    p.pose = null
    f.fixed('pose_unsupported', 'warn', 'params.pose', from, null, 'Tripo 没有姿势参数，已忽略；请在概念图阶段生成 A / T 姿势的参考图', 'Tripo has no pose parameter, so it was ignored. Create an A-pose or T-pose reference at the concept image stage', 'Tripo にはポーズのパラメーターがないため、無視しました。コンセプト画像の段階で A / T ポーズの参考画像を作ってください')
  }
  if (p.enhanceInput === true && r.op !== 'image_to_3d') {
    p.enhanceInput = null
    f.fixed('enhance_input_unsupported', 'warn', 'params.enhanceInput', true, null, '输入图增强只适用于单图生成，已忽略', 'Input enhancement only applies to single-image generation; ignored', '入力画像の補正は 1 枚の画像からの生成でのみ使えるため、無視しました')
  }
  if (p.alsoFormats.length > 0) {
    const from = [...p.alsoFormats]
    p.alsoFormats = []
    f.fixed('also_formats_unsupported', 'warn', 'params.alsoFormats', from, [], 'Tripo 无法在同一任务中输出其他格式，请在后续步骤中添加「格式转换」', 'Tripo cannot return other formats in the same task. Add a “Convert” step instead', 'Tripo は同じタスクで他の形式を同時に出力できません。後のステップで「形式変換」を追加してください')
  }

  // generate_parts needs texture and pbr off, ignores quad and gives no parts with smart low-poly
  if (p.parts) {
    if (p.lowPoly) {
      p.lowPoly = false
      f.fixed(
        'parts_excludes_low_poly',
        'warn',
        'params.lowPoly',
        true,
        false,
        '「分部件生成」和「智能低模」不能同时使用，已关闭智能低模',
        'Parts and smart low-poly cannot be combined; smart low-poly was switched off',
        '「パーツ別に生成」と「スマートローポリ」は同時に使えないため、スマートローポリをオフにしました'
      )
    }
    if (p.texture) {
      p.texture = false
      f.fixed('parts_excludes_texture', 'warn', 'params.texture', true, false, '分部件生成不能同时生成贴图，已关闭贴图；可在生成后追加「贴图」步骤', 'Parts cannot be generated together with textures, so textures were switched off. You can add a texture step afterwards', 'パーツ分け生成はテクスチャと同時に生成できないため、テクスチャをオフにしました。生成後に「テクスチャ」ステップを追加できます')
    }
    if (p.pbr) {
      p.pbr = false
      f.fixed('parts_excludes_texture', 'warn', 'params.pbr', true, false, '分部件生成不能同时生成 PBR 贴图，已关闭 PBR', 'Parts cannot be generated together with PBR maps, so PBR was switched off', 'パーツ分け生成は PBR テクスチャと同時に生成できないため、PBR をオフにしました')
    }
    if (p.topology === 'quad') {
      p.topology = 'triangle'
      f.fixed('parts_excludes_quad', 'warn', 'params.topology', 'quad', 'triangle', '分部件生成不支持四边面，已改为三角面', 'Parts cannot be generated with quads; switched to triangles', 'パーツ分け生成は四角ポリゴンに対応していないため、三角ポリゴンに変更しました')
    }
  } else if (p.pbr && !p.texture) {
    p.texture = true
    f.fixed('pbr_forces_texture', 'info', 'params.texture', false, true, 'PBR 贴图包含基础色，已同时开启贴图', 'PBR maps include base color, so textures were switched on', 'PBR テクスチャにはベースカラーが含まれるため、テクスチャもオンにしました')
  }

  // `fast` and delighting are texture model v3.5 only
  const textured = p.texture || p.pbr
  if (textured) {
    const pinned = p.extra['texture_version']
    const needsV35 = p.textureQuality === 'fast' ? 'fast' : p.delight === true ? 'delight' : null
    if (needsV35 !== null) {
      if (typeof pinned === 'string' && pinned !== TEXTURE_V35) {
        p.extra['texture_version'] = TEXTURE_V35
        f.fixed(
          needsV35 === 'fast' ? 'fast_needs_texture_v35' : 'delight_needs_texture_v35',
          'warn',
          'params.extra.texture_version',
          pinned,
          TEXTURE_V35,
          needsV35 === 'fast' ? '「极速」贴图只在贴图模型 v3.5 上可用，已改用 v3.5' : '去光照只在贴图模型 v3.5 上生效，已改用 v3.5',
          needsV35 === 'fast' ? 'Fast textures need texture model v3.5; switched to v3.5' : 'De-lighting needs texture model v3.5; switched to v3.5',
          needsV35 === 'fast' ? '「高速」テクスチャはテクスチャモデル v3.5 でのみ使えるため、v3.5 に変更しました' : 'ライティング除去はテクスチャモデル v3.5 でのみ有効なため、v3.5 に変更しました'
        )
        // an explicit v3.5 delights by default, the version that was asked for does not
        if (needsV35 === 'fast' && p.delight === null && has(model, 'delight')) {
          p.delight = false
          f.fixed('fast_keeps_delight_off', 'info', 'params.delight', null, false, '「极速」已改用贴图模型 v3.5，去光照保持关闭', 'Fast textures now use texture model v3.5; de-lighting stays off', '「高速」のためテクスチャモデル v3.5 に切り替えました。ライティング除去はオフのままです')
        }
      } else if (pinned === undefined || pinned === null) {
        f.note(
          'texture_v35_auto',
          'info',
          needsV35 === 'fast' ? 'params.textureQuality' : 'params.delight',
          needsV35 === 'fast' ? '「极速」贴图将自动使用贴图模型 v3.5' : '去光照将自动使用贴图模型 v3.5',
          needsV35 === 'fast' ? 'Fast textures automatically use texture model v3.5' : 'De-lighting automatically uses texture model v3.5',
          needsV35 === 'fast' ? '「高速」テクスチャでは、テクスチャモデル v3.5 が自動的に使われます' : 'ライティング除去では、テクスチャモデル v3.5 が自動的に使われます'
        )
      }
    }
  }

  if (p.targetFaces !== null) {
    const quad = p.topology === 'quad'
    let range: IntRange | null = model.faces
    let zhWhat = label.zh
    let enWhat = label.en
    let jaWhat = label.ja
    if (p.lowPoly) {
      range = quad ? model.facesLowPolyQuad : model.facesLowPoly
      zhWhat = quad ? '智能低模（四边面）' : '智能低模'
      enWhat = quad ? 'Smart low-poly (quads)' : 'Smart low-poly'
      jaWhat = quad ? 'スマートローポリ（四角ポリゴン）' : 'スマートローポリ'
    } else if (quad) {
      range = model.facesQuad
      zhWhat = `${label.zh}（四边面）`
      enWhat = `${label.en} (quads)`
      jaWhat = `${label.ja}（四角ポリゴン）`
    } else if (p.geometryQuality === 'detailed' && model.faces && model.facesDetailedMax !== null) {
      range = { min: model.faces.min, max: model.facesDetailedMax }
      zhWhat = `${label.zh}（超清几何）`
      enWhat = `${label.en} (Ultra geometry)`
      jaWhat = `${label.ja}（超高精細ジオメトリ）`
    }
    if (range) p.targetFaces = clampFaces(p.targetFaces, range, 'params.targetFaces', f, zhWhat, enWhat, jaWhat)
  }

  if (p.topology === 'quad') {
    f.note('quad_outputs_fbx', 'info', 'params.topology', '四边面结果为 FBX 格式，本地后处理将跳过该模型', 'Quad results come as FBX, and local post-processing skips them', '四角ポリゴンの結果は FBX 形式になり、ローカルの後処理はスキップされます')
  }

  for (const spec of tripoCatalog().extras) {
    if (spec.op !== r.op || spec.models === undefined || spec.models.includes(model.id)) continue
    const value = p.extra[spec.key]
    if (value === undefined || value === null || value === spec.default) continue
    const names = spec.models.map((id) => findModel(id)?.label ?? { zh: id, en: id, ja: id })
    dropExtra(
      p.extra,
      spec.key,
      'params.',
      f,
      'extra_unsupported_on_model',
      `「${spec.label.zh}」只适用于 ${names.map((n) => n.zh).join('、')}，${label.zh} 不支持，已移除`,
      `“${spec.label.en}” only works with ${names.map((n) => n.en).join(', ')}; ${label.en} does not support it, so it was removed`,
      `「${spec.label.ja}」は ${names.map((n) => n.ja).join('、')} でのみ使えます。${label.ja} は対応していないため、取り除きました`
    )
  }
  if (p.extra['orientation'] === 'align_image' && !textured) {
    f.note('orientation_needs_texture', 'warn', 'params.extra.orientation', '「朝向」的 align_image 只在生成贴图时有效', '“Orientation: align_image” only has an effect when textures are generated', '「向き」の align_image は、テクスチャを生成するときのみ有効です')
  }
  checkExtras(r.op, p.extra, f)
}

// texture

const TEXTURE_VIEW_ORDER = ['front', 'left', 'back', 'right'] as const

function validateTexture(r: TextureRequest, upstream: UpstreamFacts | null, f: Findings): void {
  const caps = tripoCatalog().opCaps.texture
  checkSource('texture', r.source, caps.source, f)

  if (r.model !== null && !caps.models.some((m) => m.id === r.model)) {
    f.block('texture_model_unknown', 'model', `未知的贴图模型「${r.model}」`, `Unknown texture model "${r.model}"`, `不明なテクスチャモデル「${r.model}」です`)
  } else if (r.textureQuality === 'fast') {
    if (r.model !== null && r.model !== TEXTURE_V35) {
      const from = r.model
      r.model = TEXTURE_V35
      f.fixed('fast_needs_texture_v35', 'warn', 'model', from, TEXTURE_V35, '「极速」贴图只在贴图模型 v3.5 上可用，已改用 v3.5', 'Fast textures need texture model v3.5; switched to v3.5', '「高速」テクスチャはテクスチャモデル v3.5 でのみ使えるため、v3.5 に変更しました')
    } else if (r.model === null) {
      f.note('texture_v35_auto', 'info', 'textureQuality', '「极速」贴图将自动使用贴图模型 v3.5', 'Fast textures automatically use texture model v3.5', '「高速」テクスチャでは、テクスチャモデル v3.5 が自動的に使われます')
    }
  }

  const prompt = r.prompt
  switch (prompt.kind) {
    case 'text': {
      if (prompt.text.trim().length === 0) f.block('prompt_empty', 'prompt.text', '请输入贴图提示词', 'Enter a texture prompt', 'テクスチャのプロンプトを入力してください')
      else if (prompt.text.length > caps.promptMaxChars) {
        f.block('prompt_too_long', 'prompt.text', `贴图提示词最长 ${caps.promptMaxChars} 个字符（当前 ${prompt.text.length}）`, `The texture prompt is limited to ${caps.promptMaxChars} characters (now ${prompt.text.length})`, `テクスチャのプロンプトは ${caps.promptMaxChars} 文字までです（現在 ${prompt.text.length} 文字）`)
      }
      if (prompt.styleImage) checkTextureImage(prompt.styleImage, 'prompt.styleImage', f)
      break
    }
    case 'image':
      checkTextureImage(prompt.image, 'prompt.image', f)
      break
    case 'multiview': {
      const missing = TEXTURE_VIEW_ORDER.filter((slot) => prompt.views[slot] === undefined).map((slot) => VIEW_SLOT_LABELS[slot])
      if (missing.length > 0) {
        f.block('texture_multiview_needs_four', 'prompt.views', `多视图贴图需要正面、左、背、右四张图，缺少：${missing.map((n) => n.zh).join('、')}`, `Multi-view texturing needs all four views (front, left, back, right); missing: ${missing.map((n) => n.en).join(', ')}`, `マルチビューのテクスチャには正面・左・背面・右の 4 枚が必要です。不足：${missing.map((n) => n.ja).join('、')}`)
      }
      for (const slot of Object.keys(prompt.views) as Array<keyof typeof prompt.views>) {
        const input = prompt.views[slot]
        if (input === undefined) continue
        if (!(TEXTURE_VIEW_ORDER as readonly string[]).includes(slot)) {
          delete prompt.views[slot]
          f.fixed('view_unsupported', 'warn', `prompt.views.${slot}`, slot, null, `Tripo 只接受正面、左、背、右四个视图，已忽略「${VIEW_SLOT_LABELS[slot].zh}」`, `Tripo takes front, left, back and right views only; "${VIEW_SLOT_LABELS[slot].en}" was ignored`, `Tripo が受け付けるビューは正面・左・背面・右の 4 つのみです。「${VIEW_SLOT_LABELS[slot].ja}」は無視しました`)
        } else {
          checkTextureImage(input, `prompt.views.${slot}`, f)
        }
      }
      break
    }
    case 'original': {
      const uploaded = r.source.kind === 'provider' || (r.source.kind !== 'task' && upstream !== null && upstream.op === null)
      if (uploaded) {
        f.block('texture_original_needs_task', 'prompt', '上传的模型没有原始参考，请提供贴图提示词或参考图', 'An uploaded model has no original reference; give a texture prompt or a reference image', 'アップロードしたモデルには元の参考情報がありません。テクスチャのプロンプトか参考画像を指定してください')
      } else {
        f.note('texture_original_reference', 'info', 'prompt', '重新贴图时再次提供参考图，效果更稳定', 'Supply the reference image again when re-texturing for more consistent results', 'テクスチャを作り直すときは、参考画像をもう一度指定すると結果が安定します')
      }
      break
    }
  }

  if (r.partNames !== null && r.partNames.length === 0) {
    r.partNames = null
    f.fixed('part_names_empty', 'info', 'partNames', [], null, '未选择任何部件，将对整个模型贴图', 'No part selected: the whole model will be textured', 'パーツが選ばれていないため、モデル全体にテクスチャを付けます')
  }
  if (typeof r.extra['delight'] !== 'boolean') {
    const value = tripoTextureDelightDefault(r.model, r.textureQuality)
    r.extra['delight'] = value
    f.changed = true
    if (value) {
      f.fixed('delight_default_v35', 'info', 'extra.delight', null, true, '贴图模型 v3.5 默认去除参考图光照，已开启此项，可在「高级参数」中关闭', 'Texture model v3.5 removes baked lighting by default, so this is switched on. You can turn it off under “Advanced”', 'テクスチャモデル v3.5 は既定で参考画像のライティングを除去するため、オンにしました。「詳細パラメーター」でオフにできます')
    }
  }
  checkExtras('texture', r.extra, f)
}

function checkTextureImage(input: ImageInput, path: string, f: Findings): void {
  if (input.kind === 'task') {
    f.block('texture_image_needs_file', path, '贴图参考图必须是已上传的图片，不能使用图像任务的结果', 'A texture reference must be an uploaded image, not the result of an image task', 'テクスチャの参考画像はアップロード済みの画像にしてください。画像タスクの結果は使えません')
    return
  }
  checkImageInput(input, path, f)
}

// remesh

function validateRemesh(r: RemeshRequest, upstream: UpstreamFacts | null, f: Findings): void {
  const caps = tripoCatalog().opCaps.remesh
  checkSource('remesh', r.source, caps.source, f)
  const mode = caps.modes.find((m) => m.mode === r.mode)
  if (!mode) {
    f.block('remesh_mode_unknown', 'mode', '未知的重拓扑模式', 'Unknown remesh mode', '不明なリトポロジーのモードです')
    return
  }
  const zhMode = r.mode === 'retopology' ? '智能重拓扑' : '减面'
  const enMode = r.mode === 'retopology' ? 'Smart retopology' : 'Decimation'
  const jaMode = r.mode === 'retopology' ? 'スマートリトポロジー' : 'ポリゴン削減'

  if (r.targetFaces === null) {
    if (mode.facesRequired) f.block('faces_required', 'targetFaces', `${zhMode}必须指定目标面数`, `${enMode} needs a target face count`, `${jaMode}では目標ポリゴン数の指定が必要です`)
  } else {
    const range = r.topology === 'quad' ? mode.facesQuad : mode.faces
    if (range) r.targetFaces = clampFaces(r.targetFaces, range, 'targetFaces', f, r.topology === 'quad' ? `${zhMode}（四边面）` : zhMode, r.topology === 'quad' ? `${enMode} (quads)` : enMode, r.topology === 'quad' ? `${jaMode}（四角ポリゴン）` : jaMode)
  }
  if (r.bakeTextures && !mode.bakeTextures) {
    r.bakeTextures = false
    f.fixed('bake_unsupported', 'info', 'bakeTextures', true, false, `${zhMode}不支持贴图烘焙，已关闭`, `${enMode} cannot bake textures; switched off`, `${jaMode}はテクスチャのベイクに対応していないため、オフにしました`)
  }
  if (r.topology === 'quad') {
    f.note('quad_may_output_fbx', 'info', 'topology', '四边面结果可能为 FBX 格式', 'A quad result may come as FBX', '四角ポリゴンの結果は FBX 形式になる場合があります')
  }
  if (factsOf(r.source, upstream)?.rigged) {
    f.note('rig_will_be_lost', 'warn', 'source', '重拓扑会丢失骨骼绑定，请在重拓扑之后再绑骨。', 'Remeshing removes the rig. Rig after remeshing.', 'リトポロジーするとリグが失われます。リトポロジーのあとでリギングしてください。')
  }
  checkExtras('remesh', r.extra, f)
}

// rig

function validateRig(r: RigRequest, upstream: UpstreamFacts | null, f: Findings): void {
  const caps = tripoCatalog().opCaps.rig
  checkSource('rig', r.source, caps.source, f)

  if (r.model !== null && !caps.models.some((m) => m.id === r.model)) {
    f.block('rig_model_unknown', 'model', `未知的绑骨模型「${r.model}」`, `Unknown rig model "${r.model}"`, `不明なリギングモデル「${r.model}」です`)
  }
  if (r.rigType !== 'auto' && !caps.rigTypes.includes(r.rigType)) {
    f.block('rig_type_unknown', 'rigType', '未知的骨架类型', 'Unknown rig type', '不明なスケルトンの種類です')
  }
  // v1.0 is for bipeds, v2.5 for other creatures, v3.0 takes every type
  if (r.model === RIG_V10 && r.rigType !== 'auto' && r.rigType !== 'biped') {
    r.model = RIG_V25
    f.fixed('rig_model_biped_only', 'warn', 'model', RIG_V10, RIG_V25, '绑骨模型 v1.0 只支持双足人形，已改用 v2.5', 'Rig model v1.0 supports bipeds only; switched to v2.5', 'リギングモデル v1.0 は二足の人型のみ対応のため、v2.5 に変更しました')
  }
  if (r.model === RIG_V25 && r.rigType === 'biped') {
    r.model = RIG_V30
    f.fixed(
      'rig_model_creatures_only',
      'warn',
      'model',
      RIG_V25,
      RIG_V30,
      '绑骨模型 v2.5 生成的双足骨架无法使用 Tripo 动作，已改用 v3.0',
      'Tripo motions cannot be used on the biped skeleton that rig model v2.5 creates; switched to v3.0',
      'リギングモデル v2.5 が作る二足のスケルトンでは Tripo のモーションを使えないため、v3.0 に変更しました'
    )
  }
  if (r.model === RIG_V25 && r.rigType === 'auto') {
    f.note('rig_model_follows_type', 'info', 'model', '自动识别为双足时，绑骨模型改用 v3.0', 'If a biped is detected, rig model v3.0 is used', '二足と自動判定された場合は、リギングモデル v3.0 を使います')
  }
  if (r.skeleton === 'mixamo') {
    f.note(
      'rig_mixamo_not_animatable',
      'warn',
      'skeleton',
      'Mixamo 命名的绑骨可能无法使用 Tripo 云端动作，可在动作设计台导入本地动作文件',
      'A rig with Mixamo names may not work with Tripo cloud motions. You can import local motion files in the motion studio',
      'Mixamo 形式の命名でリギングすると、Tripo のクラウドモーションを使えない場合があります。モーションスタジオでローカルのモーションファイルをインポートできます'
    )
  }
  // the FBX result has no texture, the GLB keeps its base colour
  if (r.outFormat === 'fbx') {
    f.note(
      'rig_fbx_untextured',
      'warn',
      'outFormat',
      'Tripo 的 FBX 绑骨结果不含贴图。如需保留贴图，请选择 GLB（默认）',
      "Tripo's FBX rig result has no texture. To keep the texture, choose GLB (the default)",
      'Tripo の FBX リギング結果にはテクスチャが含まれません。テクスチャを残すには GLB（既定）を選んでください'
    )
  }
  const facts = factsOf(r.source, upstream)
  if (facts?.rigged) {
    f.note('source_already_rigged', 'warn', 'source', '源模型已带有骨骼，重新绑骨将替换原有骨骼', 'The source model is already rigged. Rigging again replaces its skeleton', '元のモデルはすでにリギング済みです。もう一度リギングすると、既存のボーンが置き換えられます')
  }
  const uncheckable =
    r.source.kind === 'provider' && r.source.ref.kind !== 'local' && !(r.source.ref.kind === 'url' ? RIG_CHECK_URL.test(r.source.ref.value) : RIG_CHECK_MIME.has(r.source.ref.mime))
  if (uncheckable) {
    f.block(
      'rig_source_uncheckable',
      'source',
      'Tripo 绑骨仅支持 GLB / FBX / OBJ / STL，请先转换源模型的格式',
      'Tripo rigs GLB, FBX, OBJ and STL models only. Convert the source model first',
      'Tripo のリギングは GLB / FBX / OBJ / STL のみ対応です。先に元のモデルの形式を変換してください'
    )
  }
  // rigging a quad result gives an FBX even when GLB was asked for
  if (facts?.quad && r.outFormat === 'glb') {
    f.note(
      'rig_quad_gives_fbx',
      'warn',
      'outFormat',
      '四边面模型的绑骨结果为 FBX。如需本地后处理、动作烘焙或 GLB，请使用三角面生成',
      'The rig of a quad model comes as FBX. For local post-processing, baking motions or GLB, generate with triangles',
      '四角ポリゴンのモデルのリギング結果は FBX になります。ローカルの後処理、モーションのベイク、GLB が必要な場合は三角ポリゴンで生成してください'
    )
  }
  checkExtras('rig', r.extra, f)
}

// animate

function validateAnimate(r: AnimateRequest, upstream: UpstreamFacts | null, f: Findings): void {
  const caps = tripoCatalog().opCaps.animate
  checkSource('animate', r.source, caps.source, f)

  // retarget takes only the id of a successful rig task (error 2012)
  if (upstream !== null) {
    if (r.source.kind === 'previous' && !upstream.rigged) {
      f.block('animate_needs_rig', 'source', '动画需要先绑骨：请在动画之前添加「绑骨」步骤', 'Animation needs a rig. Add a rig step before it', 'アニメーションにはリギングが必要です。アニメーションの前に「リギング」ステップを追加してください')
    } else if (r.source.kind === 'version' && upstream.op !== 'rig') {
      f.block('animate_needs_rig_task', 'source', '仅能为 Tripo 绑骨任务的直接结果添加动画，请先对该模型执行绑骨', 'Only the direct result of a Tripo rig task can be animated. Rig this model first', 'アニメーションを追加できるのは、Tripo のリギングタスクの直接の結果のみです。先にこのモデルをリギングしてください')
    }
  }

  const unique = [...new Set(r.animations)]
  if (unique.length !== r.animations.length) {
    const from = [...r.animations]
    r.animations = unique
    f.fixed('animations_deduplicated', 'info', 'animations', from, unique, '已移除重复的动作', 'Duplicate motions were removed', '重複したモーションを取り除きました')
  }
  if (r.animations.length === 0) {
    f.block('animations_empty', 'animations', '请至少选择一个动作', 'Select at least one animation', 'モーションを 1 つ以上選んでください')
  } else if (r.animations.length > ANIMATIONS_PER_TASK) {
    f.block('too_many_animations', 'animations', `一次最多 ${ANIMATIONS_PER_TASK} 个动作（当前 ${r.animations.length}），按动作数量计费`, `At most ${ANIMATIONS_PER_TASK} animations per task (now ${r.animations.length}). Billed per animation`, `1 回に選べるモーションは最大 ${ANIMATIONS_PER_TASK} 個です（現在 ${r.animations.length} 個）。料金はモーションの数で計算されます`)
  }

  const unknown = r.animations.filter((id) => findAnimationPreset(id) === undefined)
  if (unknown.length > 0) {
    f.note('animation_unknown', 'warn', 'animations', `Tripo 动作库中没有这些动作，将原样发送：${unknown.join('、')}`, `Not in the Tripo motion library, sent as given: ${unknown.join(', ')}`, `Tripo のモーションライブラリにないため、そのまま送信します：${unknown.join('、')}`)
  }

  const facts = factsOf(r.source, upstream)
  // retarget needs Tripo's own bone names, Mixamo-named v1.0 rigs fail with error 1004
  if (facts?.skeleton === 'mixamo') {
    if (facts.model === RIG_V30) {
      f.note(
        'animate_mixamo_rig_unverified',
        'warn',
        'source',
        '此绑骨使用 Mixamo 骨骼命名，Tripo 云端动作可能失败',
        'This rig uses Mixamo bone names, so Tripo cloud motions may fail',
        'このリグは Mixamo のボーン名を使っているため、Tripo のクラウドモーションは失敗する場合があります'
      )
    } else {
      f.block(
        'animate_mixamo_rig',
        'source',
        '此绑骨使用 Mixamo 骨骼命名，无法使用 Tripo 动作。请改用服务商原生命名重新绑骨，或在动作设计台导入动作文件',
        'This rig uses Mixamo bone names, so Tripo motions cannot be used. Rig the model again with the provider’s own names, or import local motion files in the motion studio',
        'このリグは Mixamo のボーン名を使っているため、Tripo のモーションを使えません。プロバイダー独自の命名でリギングし直すか、モーションスタジオでローカルのモーションファイルをインポートしてください'
      )
    }
  }
  // a GLB with several presets holds only the last clip, the FBX all of them
  if (r.animations.length > 1 && r.outFormat === 'glb') {
    r.outFormat = 'fbx'
    f.fixed('animations_batch_fbx', 'warn', 'outFormat', 'glb', 'fbx', 'Tripo 的 GLB 仅保留最后一个动作，多个动作已改为 FBX 输出', 'A Tripo GLB keeps only the last animation, so several animations are exported as FBX', 'Tripo の GLB には最後のモーションしか残りません。複数のモーションは FBX で出力するよう変更しました')
  }
  // presets of another rig model or skeleton family fail with error 1004
  if (facts?.op === 'rig') {
    const rigModel = facts.model
    const wrongModel =
      rigModel === null
        ? []
        : r.animations.filter((id) => {
            const preset = findAnimationPreset(id)
            return preset?.rigModels != null && !preset.rigModels.includes(rigModel)
          })
    if (wrongModel.length > 0) {
      f.block(
        'animation_rig_model_mismatch',
        'animations',
        rigModel === RIG_V10 ? `绑骨模型 ${rigModel} 不支持这些动作：${wrongModel.join('、')}。请选择双足动作（idle / walk / run 等）或双足动作库` : rigModel === RIG_V30 ? `绑骨模型 ${rigModel} 不支持这些动作：${wrongModel.join('、')}。请选择 idle / walk / run 等 11 个常用动作，或改用绑骨模型 v1.0` : `绑骨模型 ${rigModel} 不支持这些动作：${wrongModel.join('、')}。请选择对应生物的动作，如 preset:quadruped:walk`,
        rigModel === RIG_V10 ? `Rig model ${rigModel} does not support these motions: ${wrongModel.join(', ')}. Choose biped motions (idle, walk, run…) or the biped library` : rigModel === RIG_V30 ? `Rig model ${rigModel} does not support these motions: ${wrongModel.join(', ')}. Choose one of the 11 common motions (idle, walk, run…), or rig with v1.0` : `Rig model ${rigModel} does not support these motions: ${wrongModel.join(', ')}. Choose a motion for that creature, such as preset:quadruped:walk`,
        rigModel === RIG_V10 ? `リギングモデル ${rigModel} はこれらのモーションに対応していません：${wrongModel.join('、')}。二足用のモーション（idle / walk / run など）か二足用ライブラリを選んでください` : rigModel === RIG_V30 ? `リギングモデル ${rigModel} はこれらのモーションに対応していません：${wrongModel.join('、')}。idle / walk / run など 11 個の基本モーションから選ぶか、リギングモデル v1.0 を使ってください` : `リギングモデル ${rigModel} はこれらのモーションに対応していません：${wrongModel.join('、')}。その生き物用のモーション（例：preset:quadruped:walk）を選んでください`
      )
    }
    const rigType = facts.rigType ?? null
    if (rigType !== null) {
      const wrongType = r.animations.filter((id) => {
        if (wrongModel.includes(id)) return false
        const preset = findAnimationPreset(id)
        return preset?.rigTypes != null && !preset.rigTypes.includes(rigType)
      })
      if (wrongType.length > 0) {
        f.block(
          'animation_rig_type_mismatch',
          'animations',
          `这些动作适用于其他骨架类型：${wrongType.join('、')}（当前为${RIG_TYPE_NAMES[rigType].zh}骨架）`,
          `These motions are for another rig type: ${wrongType.join(', ')} (this rig is ${RIG_TYPE_NAMES[rigType].en})`,
          `これらのモーションは別の種類のスケルトン用です：${wrongType.join('、')}（現在のスケルトンは${RIG_TYPE_NAMES[rigType].ja}）`
        )
      }
    }
  }
  // Tripo ignores `bake_animation`, old recipes can still have it
  if (r.extra['bake_animation'] !== undefined) {
    const from = r.extra['bake_animation']
    delete r.extra['bake_animation']
    f.fixed('extra_removed_by_provider', 'info', 'extra.bake_animation', from, null, 'Tripo 已移除「烘焙动画」参数，已忽略', 'Tripo has removed the “Bake animation” parameter; ignored', 'Tripo で「アニメーションのベイク」パラメーターが廃止されたため、無視しました')
  }
  checkExtras('animate', r.extra, f)
}

const RIG_TYPE_NAMES: Record<RigType, LocalizedText> = {
  biped: { zh: '双足', en: 'biped', ja: '二足' },
  quadruped: { zh: '四足', en: 'quadruped', ja: '四足' },
  hexapod: { zh: '六足', en: 'hexapod', ja: '六足' },
  octopod: { zh: '八足', en: 'octopod', ja: '八足' },
  avian: { zh: '鸟类', en: 'avian', ja: '鳥類' },
  serpentine: { zh: '蛇形', en: 'serpentine', ja: '蛇型' },
  aquatic: { zh: '水生', en: 'aquatic', ja: '水生' }
}

// convert

function sameFormat(a: ModelFileFormat, b: ModelFileFormat): boolean {
  const norm = (x: ModelFileFormat): ModelFileFormat => (x === 'gltf' ? 'glb' : x)
  return norm(a) === norm(b)
}

function validateConvert(r: ConvertRequest, upstream: UpstreamFacts | null, f: Findings): void {
  const caps = tripoCatalog().opCaps.convert
  checkSource('convert', r.source, caps.source, f)

  if (!caps.formats.some((fmt) => sameFormat(fmt, r.format))) {
    f.block('format_unsupported', 'format', `Tripo 不能转换为 ${r.format.toUpperCase()}（支持 GLB / FBX / OBJ / USDZ / STL / 3MF）`, `Tripo cannot convert to ${r.format.toUpperCase()} (it supports GLB, FBX, OBJ, USDZ, STL and 3MF)`, `Tripo は ${r.format.toUpperCase()} に変換できません（対応形式：GLB / FBX / OBJ / USDZ / STL / 3MF）`)
    return
  }
  // GLTF is an error with quads, other formats are forced to FBX
  if (r.quad && !caps.quadFormats.some((fmt) => sameFormat(fmt, r.format))) {
    const from = r.format
    r.format = 'fbx'
    f.fixed('quad_forces_fbx', 'warn', 'format', from, 'fbx', '四边面仅支持 FBX 输出，已将目标格式改为 FBX', 'Quads can only be exported as FBX, so the target format was changed to FBX', '四角ポリゴンは FBX でのみ出力できるため、出力形式を FBX に変更しました')
  }
  const facts = factsOf(r.source, upstream)
  if (facts && (facts.rigged || facts.animated) && !caps.riggedFormats.some((fmt) => sameFormat(fmt, r.format))) {
    f.block('rigged_format_unsupported', 'format', `带骨骼 / 动画的模型只能转换为 FBX 或 GLB，不能转换为 ${r.format.toUpperCase()}`, `Rigged or animated models can only be converted to FBX or GLB, not ${r.format.toUpperCase()}`, `ボーンやアニメーションを含むモデルは FBX または GLB にのみ変換できます。${r.format.toUpperCase()} には変換できません`)
  }

  if (r.textureSize !== null && caps.textureSizeMax !== null && r.textureSize > caps.textureSizeMax) {
    const from = r.textureSize
    const to = caps.textureSizeMax
    r.textureSize = to
    f.fixed(
      'texture_size_max',
      'warn',
      'textureSize',
      from,
      to,
      `转换时贴图尺寸不能超过 ${to}，已调整为 ${to}`,
      `Texture size on convert is limited to ${to}; adjusted to ${to}`,
      `変換時のテクスチャサイズの上限は ${to} のため、${to} に変更しました`
    )
  }
  if (r.animateInPlace && !r.withAnimation) {
    r.animateInPlace = false
    f.fixed('animate_in_place_needs_animation', 'info', 'animateInPlace', true, false, '未保留动画时「原地动画」无效，已关闭', '“In place” has no effect without animation, so it was switched off', 'アニメーションを残さない場合、「その場アニメーション」は効果がないため、オフにしました')
  }

  if (r.format !== 'fbx') {
    dropExtra(r.extra, 'fbx_preset', '', f, 'extra_unsupported_for_format', 'FBX 预设只对 FBX 输出有效，已移除', 'The FBX preset only applies to FBX output, so it was removed', 'FBX プリセットは FBX 出力でのみ有効なため、取り除きました')
  }
  if (!r.quad && r.extra['force_symmetry'] === true) {
    dropExtra(r.extra, 'force_symmetry', '', f, 'extra_needs_quad', '「强制对称」只在四边面重拓扑时有效，已移除', '“Force symmetry” only works when remeshing to quads, so it was removed', '「左右対称を強制」は四角ポリゴンへのリトポロジーでのみ有効なため、取り除きました')
  }
  if (r.extra['export_vertex_colors'] === true && r.format !== 'obj' && r.format !== 'glb' && r.format !== 'gltf') {
    dropExtra(r.extra, 'export_vertex_colors', '', f, 'extra_unsupported_for_format', '顶点色只能导出到 OBJ / GLB，已移除', 'Vertex colors can only be exported to OBJ or GLB, so they were removed', '頂点カラーは OBJ / GLB にのみ出力できるため、取り除きました')
  }
  checkExtras('convert', r.extra, f)
}

// segment

function validateSegment(r: SegmentRequest, upstream: UpstreamFacts | null, f: Findings): void {
  const caps = tripoCatalog().opCaps.segment
  checkSource('segment', r.source, caps.source, f)

  if (r.model !== null && !caps.models.some((m) => m.id === r.model)) {
    f.block('segment_model_unknown', 'model', `未知的分割模型「${r.model}」`, `Unknown segmentation model "${r.model}"`, `不明な分割モデル「${r.model}」です`)
  } else if (r.granularity !== null && r.model === null) {
    r.model = SEGMENT_V20
    f.fixed('granularity_needs_segment_v2', 'info', 'model', null, SEGMENT_V20, '分割粒度需要分割模型 v2.0（测试版），已自动选用', 'Granularity needs segmentation model v2.0 (beta); selected automatically', '分割の粒度には分割モデル v2.0（ベータ版）が必要なため、自動的に選択しました')
  }
  if (r.model !== SEGMENT_V20) {
    dropExtra(r.extra, 'split_by_connectivity', '', f, 'extra_unsupported_on_model', '「按连通性拆分」只在分割模型 v2.0 上可用，已移除', '“Split by connectivity” only works with segmentation model v2.0, so it was removed', '「連結性で分割」は分割モデル v2.0 でのみ使えるため、取り除きました')
  }
  if (factsOf(r.source, upstream)?.rigged) {
    f.note('rig_will_be_lost', 'warn', 'source', '网格编辑会丢失骨骼绑定，请把绑骨放在最后。', 'Mesh edits remove the rig. Do the rigging last.', 'メッシュを編集するとリグが失われます。リギングは最後に行ってください。')
  }
  checkExtras('segment', r.extra, f)
}
