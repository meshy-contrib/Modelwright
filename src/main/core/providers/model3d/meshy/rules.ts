import { shortLabel, text } from '@shared/common'
import type { JsonValue } from '@shared/common'
import type {
  AnimateRequest,
  CloudOp,
  CloudRequest,
  ConvertRequest,
  ExtraParams,
  GenerateRequest,
  ParamValidation,
  RemeshRequest,
  RigRequest,
  TextureRequest,
  UpstreamFacts
} from '@shared/domain/provider'
import { TEXT_MOTION_PRESET } from '@shared/domain/provider'
import {
  ACTION_ID_MAX,
  ALSO_FORMATS,
  ANIMATIONS_MAX,
  CONVERT_FORMATS,
  FACES_REMESH,
  FACES_SMART,
  MESHY_CATALOG,
  MESHY_PROMPT_MAX,
  MESHY_SMART_MODEL,
  NORMALISED_WIRE_KEYS,
  QUAD_FORMATS,
  RETEXTURE_MODELS,
  RETEXTURE_MULTIVIEW_MODEL,
  TEXT_MOTION_DURATION,
  TEXT_MOTION_PROMPT_MAX,
  meshyModel
} from './catalog'
import { checkExtraParams } from '../shared/extras'
import { IssueLog, charCount, clampInt, truncateChars, unique } from '../shared/issues'
import { knownMismatches } from './library'
import { convertNeedsRemesh, remeshAcceptsTaskOf } from './wire'

function checkExtras(op: CloudOp, extra: ExtraParams, path: string, log: IssueLog): void {
  const specs = MESHY_CATALOG.extras.filter((e) => e.op === op)
  checkExtraParams({ zh: 'Meshy', en: 'Meshy', ja: 'Meshy' }, specs, NORMALISED_WIRE_KEYS[op] ?? [], extra, path, log)
}

function checkPrompt(value: string, path: string, log: IssueLog): string {
  if (value.trim().length === 0) {
    log.note('prompt_empty', path, 'block', text('提示词不能为空。', 'The prompt must not be empty.', 'プロンプトを入力してください。'))
    return value
  }
  if (charCount(value) <= MESHY_PROMPT_MAX) return value
  const cut = truncateChars(value, MESHY_PROMPT_MAX)
  log.fixed(
    'prompt_too_long',
    path,
    'warn',
    value,
    cut,
    text(`Meshy 的提示词上限为 ${MESHY_PROMPT_MAX} 个字符，超出部分已截断。`, `Meshy prompts are limited to ${MESHY_PROMPT_MAX} characters. The rest was cut off.`, `Meshy のプロンプトは最大 ${MESHY_PROMPT_MAX} 文字です。超えた分は切り捨てました。`)
  )
  return cut
}

function checkGeneration(req: GenerateRequest, log: IssueLog): void {
  const p = req.params
  let model = meshyModel(p.model)
  if (model === undefined) {
    log.note('model_unknown', 'params.model', 'block', text(`Meshy 没有模型「${p.model}」。`, `Meshy has no model "${p.model}".`, `Meshy にモデル「${p.model}」はありません。`))
    checkExtras(req.op, p.extra, 'params.extra', log)
    return
  }

  if (p.lowPoly && !model.smartTopology) {
    const smart = meshyModel(MESHY_SMART_MODEL)
    if (req.op === 'multiview_to_3d' || smart === undefined) {
      log.fixed(
        'low_poly_unavailable',
        'params.lowPoly',
        'warn',
        true,
        false,
        text('Meshy 的多图生成不支持智能拓扑，已关闭。', 'Meshy multi-image generation has no Smart Topology; switched off.', 'Meshy のマルチ画像生成はスマートトポロジーに対応していないため、オフにしました。')
      )
      p.lowPoly = false
    } else {
      const smartName = shortLabel(smart.label)
      log.fixed(
        'low_poly_needs_smart_topology',
        'params.model',
        'warn',
        p.model,
        smart.id,
        text(`Meshy 的原生低模需使用 ${smartName.zh}，已切换模型，价格随之变化。`, `Meshy's native low-poly needs ${smartName.en}. The model was switched, which changes the price.`, `Meshy のネイティブローポリには ${smartName.ja} が必要なため、モデルを切り替えました。価格が変わります。`)
      )
      p.model = smart.id
      model = smart
    }
  }
  const name = shortLabel(model.label)
  if (model.smartTopology && !p.lowPoly) {
    log.fixed('smart_topology_is_low_poly', 'params.lowPoly', 'info', false, true, text(`${name.zh} 只生成低模，已开启「智能低模」。`, `${name.en} makes low-poly models only; “Smart low-poly” was switched on.`, `${name.ja} が生成するのはローポリのみのため、「スマートローポリ」をオンにしました。`))
    p.lowPoly = true
  }
  if (!model.ops.includes(req.op)) {
    log.note('model_op_unsupported', 'params.model', 'block', text(`${name.zh} 不支持多图生成，请更换其他模型。`, `${name.en} does not support multi-image generation; pick another model.`, `${name.ja} はマルチ画像生成に対応していません。ほかのモデルを選んでください。`))
  }

  if (req.op === 'text_to_3d') {
    req.prompt = checkPrompt(req.prompt, 'prompt', log)
    if (req.negativePrompt !== null) {
      log.fixed(
        'negative_prompt_unsupported',
        'negativePrompt',
        'warn',
        req.negativePrompt,
        null,
        text('Meshy 不支持反向提示词，已忽略。请将需要排除的内容写入提示词。', 'Meshy has no negative prompt; ignored. Describe what to leave out in the prompt.', 'Meshy はネガティブプロンプトに対応していないため、無視しました。除外したい内容はプロンプトに書いてください。')
      )
      req.negativePrompt = null
    }
  }

  if (req.op === 'multiview_to_3d') {
    const count = Object.values(req.views).filter((v) => v !== undefined && v !== null).length
    const caps = MESHY_CATALOG.multiview
    const max = caps?.max ?? 4
    if (count === 0) {
      log.note('views_missing', 'views', 'block', text('多图生成至少需要 1 张图片。', 'Multi-image generation needs at least one image.', 'マルチ画像生成には画像が 1 枚以上必要です。'))
    } else if (count > max) {
      log.note('views_too_many', 'views', 'block', text(`Meshy 多图生成最多 ${max} 张图片，当前 ${count} 张。`, `Meshy takes at most ${max} images; ${count} were given.`, `Meshy のマルチ画像生成は最大 ${max} 枚です（現在 ${count} 枚）。`))
    } else if (req.views.front === undefined || req.views.front === null) {
      log.note(
        'front_view_missing',
        'views.front',
        'warn',
        text('没有正面视图。Meshy 将第一张图作为正面，结果朝向可能有误。', 'No front view: Meshy treats the first image as the front, so the result may face the wrong way.', '正面ビューがありません。Meshy は 1 枚目の画像を正面として扱うため、結果の向きが合わない場合があります。')
      )
    }
  }

  if (p.pbr && !p.texture) {
    log.fixed('pbr_implies_texture', 'params.texture', 'info', false, true, text('PBR 贴图需要先生成贴图，已开启贴图。', 'PBR maps need textures; texturing was switched on.', 'PBR マップにはテクスチャが必要なため、テクスチャをオンにしました。'))
    p.texture = true
  }
  if (p.texture) {
    if (p.textureQuality === 'fast') {
      log.fixed('texture_fast_unavailable', 'params.textureQuality', 'info', 'fast', 'standard', text('Meshy 没有「极速」贴图档，将使用标准档（2K）。', 'Meshy has no “Fast” texture tier; standard (2K) is used.', 'Meshy のテクスチャ品質に「高速」はないため、標準（2K）を使います。'))
      p.textureQuality = 'standard'
    } else if ((p.textureQuality === 'detailed' && !model.hiResTexture) || (p.textureQuality === 'extreme' && model.textured8kCredits === null)) {
      log.fixed(
        'texture_tier_unavailable',
        'params.textureQuality',
        'warn',
        p.textureQuality,
        'standard',
        text(`${name.zh} 只支持 2K 贴图，已改为标准档。`, `${name.en} supports 2K textures only; changed to standard.`, `${name.ja} は 2K テクスチャのみ対応のため、標準に変更しました。`)
      )
      p.textureQuality = 'standard'
    }
  }
  if (p.geometryQuality === 'detailed' && !model.ultraGeometry) {
    log.fixed(
      'geometry_detailed_unavailable',
      'params.geometryQuality',
      'warn',
      'detailed',
      'standard',
      text(`Ultra 几何精度仅 Meshy 7.5 和 Meshy 7.1 支持，${name.zh} 将使用标准精度。`, `Ultra geometry needs Meshy 7.5 or Meshy 7.1; ${name.en} uses standard geometry.`, `Ultra のジオメトリ精度は Meshy 7.5 と Meshy 7.1 のみ対応です。${name.ja} では標準精度を使います。`)
    )
    p.geometryQuality = 'standard'
  }
  const geometryExtra = p.extra.geometry_resolution
  if ((geometryExtra === '2k' || geometryExtra === '4k') && !model.ultraGeometry) {
    log.note('geometry_resolution_needs_meshy_7_1', 'params.extra.geometry_resolution', 'block', text('geometry_resolution 2k / 4k 需要 Meshy 7.5 或 Meshy 7.1。', 'geometry_resolution 2k / 4k requires Meshy 7.5 or Meshy 7.1.', 'geometry_resolution の 2k / 4k には Meshy 7.5 か Meshy 7.1 が必要です。'))
  }

  if (p.topology === 'quad' && model.smartTopology) {
    log.fixed('quad_unsupported_smart_topology', 'params.topology', 'warn', 'quad', 'triangle', text('智能拓扑模型只输出三角面，已改为三角面。', 'Smart Topology outputs triangles only; changed to triangle.', 'スマートトポロジーのモデルは三角ポリゴンのみ出力するため、三角ポリゴンに変更しました。'))
    p.topology = 'triangle'
  }
  if (p.topology === 'quad') {
    log.note('quad_outputs_fbx', 'params.topology', 'info', text('四边面结果为 FBX 格式，本地后处理将跳过该模型。', 'Quad results come as FBX, and local post-processing skips them.', '四角ポリゴンの結果は FBX 形式になり、ローカルの後処理はスキップされます。'))
  }
  if (p.targetFaces !== null) {
    const range = model.smartFaces ?? (model.smartTopology ? FACES_SMART : FACES_REMESH)
    const clamped = clampInt(p.targetFaces, range.min, range.max)
    if (clamped !== p.targetFaces) {
      log.fixed(
        'faces_out_of_range',
        'params.targetFaces',
        'warn',
        p.targetFaces,
        clamped,
        text(`${name.zh} 的目标面数范围是 ${range.min.toLocaleString('en-US')}–${range.max.toLocaleString('en-US')}，已调整为 ${clamped.toLocaleString('en-US')}。`, `${name.en} accepts ${range.min.toLocaleString('en-US')}–${range.max.toLocaleString('en-US')} faces; adjusted to ${clamped.toLocaleString('en-US')}.`, `${name.ja} の目標ポリゴン数の範囲は ${range.min.toLocaleString('en-US')}–${range.max.toLocaleString('en-US')} です。${clamped.toLocaleString('en-US')} に調整しました。`)
      )
      p.targetFaces = clamped
    }
  }

  if (p.parts) {
    log.fixed('parts_unsupported', 'params.parts', 'warn', true, false, text('Meshy 不能生成可编辑的分部件模型，已关闭。', 'Meshy cannot generate separate parts; switched off.', 'Meshy はパーツ分け生成に対応していないため、オフにしました。'))
    p.parts = false
  }
  if (p.delight !== null && !model.removeLighting) {
    log.fixed('delight_unsupported', 'params.delight', 'warn', p.delight, null, text(`去光照仅 Meshy 6 支持，${name.zh} 已忽略此项。`, `Only Meshy 6 supports de-lighting; ignored for ${name.en}.`, `ライティング除去は Meshy 6 のみ対応のため、${name.ja} では無視しました。`))
    p.delight = null
  }
  if (p.enhanceInput !== null) {
    if (req.op === 'text_to_3d') {
      log.fixed('enhance_input_not_applicable', 'params.enhanceInput', 'info', p.enhanceInput, null, text('文生 3D 没有输入图片，已忽略输入图增强。', 'Text to 3D has no input image; input enhancement was ignored.', 'テキストから 3D には入力画像がないため、入力画像の補正は無視しました。'))
      p.enhanceInput = null
    } else if (!model.imageEnhancement) {
      log.fixed('enhance_input_unsupported', 'params.enhanceInput', 'warn', p.enhanceInput, null, text(`${name.zh} 不支持输入图增强，已忽略。`, `${name.en} has no input enhancement; ignored.`, `${name.ja} は入力画像の補正に対応していないため、無視しました。`))
      p.enhanceInput = null
    }
  }
  if (p.seed !== null) {
    if (req.op !== 'text_to_3d') {
      log.fixed('seed_text_only', 'params.seed', 'warn', p.seed, null, text('Meshy 仅文生 3D 支持随机种子，已忽略。', 'Meshy takes a seed for text to 3D only; ignored.', 'Meshy でシードを指定できるのはテキストから 3D のみのため、無視しました。'))
      p.seed = null
    }
  }
  if (p.textureSeed !== null) {
    log.fixed('texture_seed_unsupported', 'params.textureSeed', 'warn', p.textureSeed, null, text('Meshy 不支持贴图种子，已忽略。', 'Meshy has no texture seed; ignored.', 'Meshy にテクスチャのシードはないため、無視しました。'))
    p.textureSeed = null
  }

  const wanted = unique(p.alsoFormats)
  const kept = wanted.filter((f) => f !== 'glb' && ALSO_FORMATS.includes(f))
  if (kept.length !== p.alsoFormats.length) {
    const dropped = wanted.filter((f) => f !== 'glb' && !ALSO_FORMATS.includes(f))
    const before: JsonValue = [...p.alsoFormats]
    if (dropped.length > 0) {
      log.fixed(
        'also_formats_unsupported',
        'params.alsoFormats',
        'warn',
        before,
        [...kept],
        text(`Meshy 的同任务附加格式只有 ${ALSO_FORMATS.join(' / ')}，已移除：${dropped.join('、')}。`, `Meshy can add only ${ALSO_FORMATS.join(' / ')} in the same task; removed: ${dropped.join(', ')}.`, `Meshy が同じタスクで追加できる形式は ${ALSO_FORMATS.join(' / ')} のみです。次を取り除きました：${dropped.join('、')}。`)
      )
    } else {
      log.fixed('also_formats_normalised', 'params.alsoFormats', 'info', before, [...kept], text('GLB 始终会生成，重复的附加格式已合并。', 'GLB is always produced; duplicate extra formats were merged.', 'GLB は常に生成されるため、重複した追加形式を統合しました。'))
    }
    p.alsoFormats = kept
  }

  checkExtras(req.op, p.extra, 'params.extra', log)
}

function checkTexture(req: TextureRequest, log: IssueLog): void {
  if (req.model !== null && !(RETEXTURE_MODELS as readonly string[]).includes(req.model)) {
    log.note('texture_model_unknown', 'model', 'block', text(`Meshy 贴图没有模型「${req.model}」。`, `Meshy retexture has no model "${req.model}".`, `Meshy のテクスチャにモデル「${req.model}」はありません。`))
  }
  const prompt = req.prompt
  switch (prompt.kind) {
    case 'text':
      prompt.text = checkPrompt(prompt.text, 'prompt.text', log)
      if (prompt.styleImage !== null) {
        log.fixed(
          'style_image_unsupported',
          'prompt.styleImage',
          'warn',
          'image',
          null,
          text('Meshy 贴图只能在文字和参考图中二选一，已移除风格参考图。', 'Meshy retexture takes either text or an image; the style image was removed.', 'Meshy のテクスチャはテキストか参考画像のどちらか一方のみ指定できます。スタイル参考画像を取り除きました。')
        )
        prompt.styleImage = null
      }
      break
    case 'image':
      break
    case 'multiview': {
      const count = Object.values(prompt.views).filter((v) => v !== undefined && v !== null).length
      if (count === 0) log.note('views_missing', 'prompt.views', 'block', text('多视图贴图至少需要 1 张图片。', 'Multi-view texturing needs at least one image.', 'マルチビューのテクスチャ生成には画像が 1 枚以上必要です。'))
      else if (count > 4) log.note('views_too_many', 'prompt.views', 'block', text(`多视图贴图最多 4 张图片，当前 ${count} 张。`, `Multi-view texturing takes at most 4 images; ${count} were given.`, `マルチビューのテクスチャ生成は最大 4 枚です（現在 ${count} 枚）。`))
      if (req.model !== RETEXTURE_MULTIVIEW_MODEL) {
        log.fixed(
          'multiview_texture_needs_meshy_7',
          'model',
          'info',
          req.model,
          RETEXTURE_MULTIVIEW_MODEL,
          text('多视图贴图必须使用 Meshy 7，已切换。', 'Multi-view texturing needs Meshy 7; switched.', 'マルチビューのテクスチャ生成には Meshy 7 が必要なため、切り替えました。')
        )
        req.model = RETEXTURE_MULTIVIEW_MODEL
      }
      break
    }
    case 'original':
      log.note('texture_prompt_original_unsupported', 'prompt', 'block', text('Meshy 不能沿用原始参考重新贴图，请提供文字描述或参考图。', 'Meshy cannot retexture from the original reference. Add a text prompt or a reference image.', 'Meshy は元の参考画像を使ったテクスチャのやり直しができません。テキストの説明か参考画像を指定してください。'))
      break
  }

  if (req.textureQuality === 'fast') {
    log.fixed('texture_fast_unavailable', 'textureQuality', 'info', 'fast', 'standard', text('Meshy 没有「极速」贴图档，将使用标准档（2K）。', 'Meshy has no “Fast” texture tier; standard (2K) is used.', 'Meshy のテクスチャ品質に「高速」はないため、標準（2K）を使います。'))
    req.textureQuality = 'standard'
  } else if (req.textureQuality !== 'standard' && req.model === 'meshy-6-lite') {
    log.fixed('texture_tier_unavailable', 'textureQuality', 'warn', req.textureQuality, 'standard', text('Meshy 6 Lite 只支持 2K 贴图，已改为标准档。', 'Meshy 6 Lite supports 2K textures only; changed to standard.', 'Meshy 6 Lite は 2K テクスチャのみ対応のため、標準に変更しました。'))
    req.textureQuality = 'standard'
  }
  if (req.seed !== null) {
    log.fixed('texture_seed_unsupported', 'seed', 'warn', req.seed, null, text('Meshy 贴图不支持随机种子，已忽略。', 'Meshy retexture has no seed; ignored.', 'Meshy のテクスチャにシードはないため、無視しました。'))
    req.seed = null
  }
  if (req.partNames !== null) {
    log.fixed('part_names_unsupported', 'partNames', 'warn', [...req.partNames], null, text('Meshy 不能只给指定部件贴图，将对整个模型贴图。', 'Meshy cannot texture selected parts only; the whole model will be textured.', 'Meshy は指定したパーツだけにテクスチャを付けられないため、モデル全体にテクスチャを付けます。'))
    req.partNames = null
  }
  checkExtras('texture', req.extra, 'extra', log)
}

function clampFaces(value: number | null, path: string, log: IssueLog): number | null {
  if (value === null) return null
  const clamped = clampInt(value, FACES_REMESH.min, FACES_REMESH.max)
  if (clamped !== value) {
    log.fixed(
      'faces_out_of_range',
      path,
      'warn',
      value,
      clamped,
      text(`Meshy 重拓扑的目标面数范围是 ${FACES_REMESH.min.toLocaleString('en-US')}–${FACES_REMESH.max.toLocaleString('en-US')}，已调整为 ${clamped.toLocaleString('en-US')}。`, `Meshy remesh accepts ${FACES_REMESH.min.toLocaleString('en-US')}–${FACES_REMESH.max.toLocaleString('en-US')} faces; adjusted to ${clamped.toLocaleString('en-US')}.`, `Meshy のリトポロジーの目標ポリゴン数の範囲は ${FACES_REMESH.min.toLocaleString('en-US')}–${FACES_REMESH.max.toLocaleString('en-US')} です。${clamped.toLocaleString('en-US')} に調整しました。`)
    )
  }
  return clamped
}

function checkRemesh(req: RemeshRequest, log: IssueLog, upstream: UpstreamFacts | null): void {
  if (req.mode !== 'decimate') {
    log.fixed(
      'remesh_mode_single',
      'mode',
      'warn',
      req.mode,
      'decimate',
      text('Meshy 不支持「智能重拓扑」，已改为减面。', 'Meshy has no smart retopology; changed to decimation.', 'Meshy は「スマートリトポロジー」に対応していないため、ポリゴン削減に変更しました。')
    )
    req.mode = 'decimate'
  }
  req.targetFaces = clampFaces(req.targetFaces, 'targetFaces', log)
  if (!req.bakeTextures && upstream?.textured !== false) {
    log.fixed('remesh_keeps_textures', 'bakeTextures', 'info', false, true, text('Meshy 重拓扑始终保留原贴图。', 'Meshy remesh always keeps the original textures.', 'Meshy のリトポロジーでは元のテクスチャが常に引き継がれます。'))
    req.bakeTextures = true
  }
  if (upstream?.rigged === true) {
    log.note('remesh_drops_rig', 'source', 'warn', text('重拓扑会丢失骨骼绑定，请在重拓扑之后再绑骨。', 'Remeshing removes the rig. Rig after remeshing.', 'リトポロジーするとリグが失われます。リトポロジーのあとでリギングしてください。'))
  }
  checkExtras('remesh', req.extra, 'extra', log)
}

function checkRig(req: RigRequest, log: IssueLog, upstream: UpstreamFacts | null): void {
  if (req.rigType === 'auto') {
    log.fixed('rig_type_auto_unavailable', 'rigType', 'info', 'auto', 'biped', text('Meshy 仅支持人形（双足）绑骨，已改为人形。', 'Meshy rigs humanoid (biped) models only; changed to humanoid.', 'Meshy のリギングは人型（二足）のみ対応のため、人型に変更しました。'))
    req.rigType = 'biped'
  } else if (req.rigType !== 'biped') {
    log.note(
      'rig_type_unsupported',
      'rigType',
      'block',
      text('Meshy 仅支持人形（双足）绑骨。非人形模型请使用 Tripo。', 'Meshy rigs humanoid (biped) models only. Use Tripo for other creatures.', 'Meshy のリギングは人型（二足）のみ対応です。人型以外のモデルには Tripo を使ってください。')
    )
  }
  if (req.skeleton !== 'provider') {
    log.fixed('skeleton_spec_unsupported', 'skeleton', 'warn', req.skeleton, 'provider', text('Meshy 绑骨不支持 Mixamo 命名，已改用 Meshy 的骨骼命名。', 'Meshy rigs do not support Mixamo naming; Meshy’s own bone names are used.', 'Meshy のリギングは Mixamo 形式の名前に対応していないため、Meshy 独自のボーン名を使います。'))
    req.skeleton = 'provider'
  }
  if (req.model !== null) {
    log.fixed('rig_model_unavailable', 'model', 'info', req.model, null, text('Meshy 绑骨不支持选择模型版本，已忽略。', 'Meshy rigging has no model versions to choose from; ignored.', 'Meshy のリギングではモデルバージョンを選べないため、無視しました。'))
    req.model = null
  }
  if (upstream !== null && !upstream.textured) {
    log.note('rig_requires_texture', 'source', 'block', text('Meshy 绑骨仅支持带贴图的人形模型，请先生成贴图。', 'Meshy rigs textured humanoid models only; texture the model first.', 'Meshy のリギングはテクスチャ付きの人型モデルのみ対応です。先にテクスチャを生成してください。'))
  }
  if (req.extra.texture_image_url !== undefined && req.extra.texture_image_url !== null) {
    // deprecated by Meshy: the image becomes the only texture, PBR maps are dropped
    log.note(
      'rig_texture_image_deprecated',
      'extra.texture_image_url',
      'block',
      text('texture_image_url 会替换模型自带的贴图并丢失 PBR 贴图，请移除此参数。', 'texture_image_url replaces the model’s own textures and drops the PBR maps. Remove it.', 'texture_image_url を指定すると、モデルのテクスチャが置き換わり、PBR テクスチャも失われます。このパラメーターを削除してください。')
    )
  }
  checkExtras('rig', req.extra, 'extra', log)
}

function checkTextMotion(req: AnimateRequest, log: IssueLog, upstream: UpstreamFacts | null): void {
  const motion = req.textMotion
  if (motion == null) return
  if (req.animations.length !== 1 || req.animations[0] !== TEXT_MOTION_PRESET) {
    log.fixed('text_motion_preset', 'animations', 'info', [...req.animations], [TEXT_MOTION_PRESET], text('填写了文字动作描述时，本次仅生成该文字动作。预设动作请另行提交。', 'With a motion description, this task makes only that text motion. Submit preset motions separately.', 'モーションの説明文がある場合、今回はそのテキストモーションだけを作成します。プリセットモーションは別に送信してください。'))
    req.animations = [TEXT_MOTION_PRESET]
  }
  const words = motion.prompt.trim()
  if (words.length === 0) {
    log.note('motion_prompt_missing', 'textMotion.prompt', 'block', text(`请输入一句动作描述（最多 ${TEXT_MOTION_PROMPT_MAX} 个字符），例如「a person waves with the right hand」。`, `Describe the motion in one sentence (at most ${TEXT_MOTION_PROMPT_MAX} characters), e.g. "a person waves with the right hand".`, `モーションの説明を 1 文で入力してください（最大 ${TEXT_MOTION_PROMPT_MAX} 文字）。例：「a person waves with the right hand」。`))
  } else if (charCount(words) > TEXT_MOTION_PROMPT_MAX || words !== motion.prompt) {
    const cut = truncateChars(words, TEXT_MOTION_PROMPT_MAX)
    log.fixed(cut === words ? 'motion_prompt_trimmed' : 'motion_prompt_too_long', 'textMotion.prompt', cut === words ? 'info' : 'warn', motion.prompt, cut, cut === words ? text('已移除动作描述首尾的空白。', 'Leading and trailing spaces were removed from the motion description.', 'モーションの説明の前後の空白を取り除きました。') : text(`动作描述最多 ${TEXT_MOTION_PROMPT_MAX} 个字符，超出部分已截断。`, `Motion descriptions are limited to ${TEXT_MOTION_PROMPT_MAX} characters. The rest was cut off.`, `モーションの説明は最大 ${TEXT_MOTION_PROMPT_MAX} 文字です。超えた分は切り捨てました。`))
    req.textMotion = { ...motion, prompt: cut }
  }
  const range = TEXT_MOTION_DURATION
  const wanted = req.textMotion?.durationSec ?? null
  if (wanted === null) {
    req.textMotion = { ...(req.textMotion ?? motion), durationSec: range.default }
    log.fixed('motion_duration_default', 'textMotion.durationSec', 'info', null, range.default, text(`Meshy 的文字动作必须指定时长，将使用 ${range.default} 秒。`, `Meshy text motions need a duration; ${range.default} s is used.`, `Meshy のテキストモーションには長さの指定が必要なため、${range.default} 秒を使います。`))
  } else {
    const snapped = Math.min(range.max, Math.max(range.min, Math.round(wanted / range.step) * range.step))
    if (snapped !== wanted) {
      log.fixed('motion_duration_out_of_range', 'textMotion.durationSec', 'warn', wanted, snapped, text(`Meshy 的动作时长是 ${range.min}–${range.max} 秒、以 ${range.step} 秒为步长，已调整为 ${snapped}。`, `Meshy clip durations are ${range.min}–${range.max} s in ${range.step} s steps; adjusted to ${snapped}.`, `Meshy のモーションの長さは ${range.min}–${range.max} 秒で、${range.step} 秒刻みです。${snapped} に調整しました。`))
      req.textMotion = { ...(req.textMotion ?? motion), durationSec: snapped }
    }
  }
  if (upstream !== null && upstream.rigType != null && upstream.rigType !== 'biped') {
    log.note('text_motion_biped_only', 'source', 'block', text('Meshy 的文字动作仅适用于人形（双足）绑骨。', 'Meshy text motions work on humanoid (biped) rigs only.', 'Meshy がテキストモーションを適用できるのは、人型（二足）のリグのみです。'))
  }
}

function checkAnimate(req: AnimateRequest, log: IssueLog, upstream: UpstreamFacts | null, endpoint: string): void {
  if (req.textMotion != null) {
    checkTextMotion(req, log, upstream)
    if (req.inPlace) {
      log.fixed('in_place_unsupported', 'inPlace', 'warn', true, false, text('Meshy 不支持原地动画，请在引擎中处理根运动。', 'Meshy cannot make in-place clips; handle root motion in the engine.', 'Meshy は「その場アニメーション」に対応していません。ルートモーションはエンジン側で処理してください。'))
      req.inPlace = false
    }
    if (!req.withGeometry) {
      log.fixed('with_geometry_forced', 'withGeometry', 'warn', false, true, text('Meshy 的动画文件始终包含蒙皮网格。', 'Meshy clips always include the skinned mesh.', 'Meshy のアニメーションファイルには常にスキンメッシュが含まれます。'))
      req.withGeometry = true
    }
    if (upstream !== null && upstream.op !== 'rig') {
      log.note('animate_needs_rig_task', 'source', 'block', text('Meshy 动画只能用于 Meshy 的绑骨任务。', 'Meshy animation needs a Meshy rig task as its source.', 'Meshy のアニメーションは、Meshy のリギングタスクにのみ使えます。'))
    }
    checkExtras('animate', req.extra, 'extra', log)
    return
  }
  const deduped = unique(req.animations)
  if (deduped.length !== req.animations.length) {
    log.fixed('animations_duplicate', 'animations', 'info', [...req.animations], [...deduped], text('已移除重复的动作。', 'Duplicate motions were removed.', '重複したモーションを取り除きました。'))
    req.animations = deduped
  }
  if (req.animations.length === 0) {
    log.note('animations_missing', 'animations', 'block', text('请至少选择 1 个动作。', 'Pick at least one motion.', 'モーションを 1 つ以上選択してください。'))
  } else if (req.animations.length > ANIMATIONS_MAX) {
    log.note('animations_too_many', 'animations', 'block', text(`Meshy 每个任务最多 ${ANIMATIONS_MAX} 个动作，当前 ${req.animations.length} 个。`, `Meshy takes at most ${ANIMATIONS_MAX} motions per task; ${req.animations.length} were given.`, `Meshy は 1 タスクにつきモーションを最大 ${ANIMATIONS_MAX} 個まで適用できます（現在 ${req.animations.length} 個）。`))
  }
  req.animations.forEach((id, index) => {
    if (!/^\d{1,5}$/.test(id) || Number(id) > ACTION_ID_MAX) {
      log.note('animation_id_invalid', `animations.${index}`, 'block', text(`「${id}」不是有效的 Meshy 动作 ID（应为动作库中的数字 ID）。`, `"${id}" is not a valid Meshy action ID (a number from the animation library).`, `「${id}」は有効な Meshy のモーション ID ではありません（モーションライブラリの数字の ID を指定してください）。`))
    }
  })
  const wrongSkeleton = knownMismatches(endpoint, req.animations)
  if (wrongSkeleton.length > 0) {
    const ids = wrongSkeleton.map((entry) => entry.id)
    const families = [...new Set(wrongSkeleton.map((entry) => entry.rigType))]
    log.note(
      'animation_rig_type_mismatch',
      'animations',
      'block',
      text(
        `以下动作适用于${families.map((family) => (family === 'quadruped' ? '四足' : family)).join('、')}骨架：${ids.join('、')}。Meshy 绑骨为双足骨架，请移除这些动作。`,
        `These motions are made for another skeleton (${families.join(', ')}): ${ids.join(', ')}. Meshy rigs are bipeds; remove them.`,
        `次のモーションは別のスケルトン（${families.join('、')}）用です：${ids.join('、')}。Meshy のリギングは二足のため、取り除いてください。`
      )
    )
  }
  if (req.inPlace) {
    log.fixed('in_place_unsupported', 'inPlace', 'warn', true, false, text('Meshy 不支持原地动画，请在引擎中处理根运动。', 'Meshy cannot make in-place clips; handle root motion in the engine.', 'Meshy は「その場アニメーション」に対応していません。ルートモーションはエンジン側で処理してください。'))
    req.inPlace = false
  }
  if (!req.withGeometry) {
    log.fixed('with_geometry_forced', 'withGeometry', 'warn', false, true, text('Meshy 的动画文件始终包含蒙皮网格。', 'Meshy clips always include the skinned mesh.', 'Meshy のアニメーションファイルには常にスキンメッシュが含まれます。'))
    req.withGeometry = true
  }
  if (upstream !== null && upstream.op !== 'rig') {
    log.note('animate_needs_rig_task', 'source', 'block', text('Meshy 动画只能用于 Meshy 的绑骨任务。', 'Meshy animation needs a Meshy rig task as its source.', 'Meshy のアニメーションは、Meshy のリギングタスクにのみ使えます。'))
  }
  checkExtras('animate', req.extra, 'extra', log)
}

function checkConvert(req: ConvertRequest, log: IssueLog, upstream: UpstreamFacts | null): void {
  if (!CONVERT_FORMATS.includes(req.format)) {
    log.note('convert_format_unsupported', 'format', 'block', text(`Meshy 不能转换为 ${req.format}（可选：${CONVERT_FORMATS.join(' / ')}）。`, `Meshy cannot convert to ${req.format} (available: ${CONVERT_FORMATS.join(' / ')}).`, `Meshy は ${req.format} に変換できません（選択可能：${CONVERT_FORMATS.join(' / ')}）。`))
  } else if (req.quad && !QUAD_FORMATS.includes(req.format)) {
    log.note('convert_quad_format', 'format', 'block', text(`${req.format} 只能保存三角面，四边面请选择 ${QUAD_FORMATS.join(' / ')}。`, `${req.format} stores triangles only; pick ${QUAD_FORMATS.join(' / ')} for quads.`, `${req.format} に保存できるのは三角ポリゴンのみです。四角ポリゴンには ${QUAD_FORMATS.join(' / ')} を選んでください。`))
  }
  req.targetFaces = clampFaces(req.targetFaces, 'targetFaces', log)

  if (convertNeedsRemesh(req)) {
    // quads and face limits run on /v2/remesh, which accepts fewer source tasks than /v2/convert
    const source = req.source
    const chainedOp = source.kind === 'task' ? source.handle.op : source.kind === 'provider' ? null : (upstream?.op ?? null)
    const offered = MESHY_CATALOG.opCaps.convert?.source.taskOps ?? []
    if (chainedOp !== null && (source.kind === 'task' || offered.includes(chainedOp)) && !remeshAcceptsTaskOf(chainedOp)) {
      log.note(
        'convert_remesh_source_unsupported',
        'source',
        source.kind === 'version' ? 'warn' : 'block',
        text(
          '此模型在格式转换时不支持四边面和目标面数，请移除这两项。',
          'This model cannot be converted with quads or a face target. Remove both.',
          'このモデルの形式変換では、四角ポリゴンと目標ポリゴン数を指定できません。両方を外してください。'
        )
      )
    }
  }

  // options of Tripo's converter, done in local post-processing for Meshy
  const unsupported = (path: string, from: JsonValue, to: JsonValue, zh: string, en: string, ja: string): void => {
    log.fixed('convert_option_unsupported', path, 'warn', from, to, text(`Meshy 的格式转换不支持${zh}，已忽略。请使用本地后处理。`, `Meshy format conversion cannot ${en}; ignored. Use local post-processing.`, `Meshy の形式変換は${ja}に対応していないため、無視しました。ローカルの後処理を使ってください。`))
  }
  if (req.textureSize !== null) {
    unsupported('textureSize', req.textureSize, null, '调整贴图尺寸', 'resize textures', 'テクスチャサイズの変更')
    req.textureSize = null
  }
  if (req.textureFormat !== null) {
    unsupported('textureFormat', req.textureFormat, null, '指定贴图格式', 'choose the texture format', 'テクスチャ形式の指定')
    req.textureFormat = null
  }
  if (req.pivotToBottomCenter) {
    unsupported('pivotToBottomCenter', true, false, '将轴心移到底部中心', 'move the pivot to the bottom center', 'ピボットの底面中央への移動')
    req.pivotToBottomCenter = false
  }
  if (req.flattenBottom) {
    unsupported('flattenBottom', true, false, '压平底面', 'flatten the bottom', '底面の平坦化')
    req.flattenBottom = false
  }
  if (req.scaleFactor !== 1) {
    unsupported('scaleFactor', req.scaleFactor, 1, '缩放', 'scale the model', '拡大縮小')
    req.scaleFactor = 1
  }
  if (req.forwardAxis !== null) {
    unsupported('forwardAxis', req.forwardAxis, null, '指定朝向轴', 'set the forward axis', '前方向の軸の指定')
    req.forwardAxis = null
  }
  if (req.withAnimation) {
    unsupported('withAnimation', true, false, '保留骨骼与动画', 'keep the skeleton and clips', 'ボーンとアニメーションの保持')
    req.withAnimation = false
  }
  if (req.animateInPlace) {
    unsupported('animateInPlace', true, false, '原地动画', 'make clips play in place', 'その場アニメーション')
    req.animateInPlace = false
  }
  if (req.packUv) {
    unsupported('packUv', true, false, '重排 UV', 'repack UVs', 'UV の再配置')
    req.packUv = false
  }
  if (req.bake) {
    unsupported('bake', true, false, '烘焙贴图', 'bake textures', 'テクスチャのベイク')
    req.bake = false
  }
  if (upstream !== null && (upstream.rigged || upstream.animated)) {
    log.note(
      'convert_rigged_unsupported',
      'source',
      'block',
      text('Meshy 的格式转换可能丢失骨骼和动画。绑骨和动画任务已提供 GLB 和 FBX，请直接使用。', 'Meshy conversion may lose the skeleton and clips. Rig and animation tasks already deliver GLB and FBX; use those files.', 'Meshy の形式変換ではボーンとアニメーションが失われる場合があります。リギングとアニメーションのタスクには GLB と FBX が含まれているので、そちらを使ってください。')
    )
  }
  checkExtras('convert', req.extra, 'extra', log)
}

export function validateMeshy<R extends CloudRequest>(request: R, upstream: UpstreamFacts | null | undefined, endpoint: string): ParamValidation<R> {
  const log = new IssueLog()
  const req: CloudRequest = structuredClone(request)
  const facts = upstream ?? null
  switch (req.op) {
    case 'text_to_3d':
    case 'image_to_3d':
    case 'multiview_to_3d':
      checkGeneration(req, log)
      break
    case 'texture':
      checkTexture(req, log)
      break
    case 'remesh':
      checkRemesh(req, log, facts)
      break
    case 'rig':
      checkRig(req, log, facts)
      break
    case 'animate':
      checkAnimate(req, log, facts, endpoint)
      break
    case 'convert':
      checkConvert(req, log, facts)
      break
    case 'segment':
      log.note('op_unsupported', 'op', 'block', text('Meshy 不支持模型分割。', 'Meshy has no segmentation.', 'Meshy はモデル分割に対応していません。'))
      break
  }
  return { ok: log.ok, request: req as R, issues: log.issues }
}
