import { shortLabel, text } from '@shared/common'
import type { JsonValue } from '@shared/common'
import type { ViewSlot } from '@shared/domain/image'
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
import {
  ALSO_FORMATS,
  CONVERT_FORMATS,
  FACES_PRO,
  HUNYUAN_CATALOG,
  HUNYUAN_ID,
  HUNYUAN_LOW_POLY_MODEL,
  MOTION_DURATION,
  NORMALISED_WIRE_KEYS,
  PROMPT_MAX_MOTION,
  VIEWS_3_1,
  canonicalModel,
  hunyuanModel
} from './catalog'
import { TEXT_MOTION_PRESET, findMotionPreset } from './motions'
import { checkExtraParams } from '../shared/extras'
import { IssueLog, charCount, clampInt, truncateChars, unique } from '../shared/issues'

function checkExtras(op: CloudOp, extra: ExtraParams, path: string, log: IssueLog): void {
  const specs = HUNYUAN_CATALOG.extras.filter((e) => e.op === op)
  checkExtraParams({ zh: '混元生3D', en: 'Hunyuan3D', ja: 'Hunyuan3D' }, specs, NORMALISED_WIRE_KEYS[op] ?? [], extra, path, log)
}

function checkPrompt(value: string, max: number, path: string, log: IssueLog): string {
  if (value.trim().length === 0) {
    log.note('prompt_empty', path, 'block', text('提示词不能为空。', 'The prompt must not be empty.', 'プロンプトを入力してください。'))
    return value
  }
  if (charCount(value) <= max) return value
  const cut = truncateChars(value, max)
  log.fixed('prompt_too_long', path, 'warn', value, cut, text(`提示词上限为 ${max} 个字符，已截断，请检查结尾是否完整。`, `Prompts are limited to ${max} characters. The text was cut: check its ending.`, `プロンプトは最大 ${max} 文字で、超えた分は切り捨てました。末尾が途切れていないか確認してください。`))
  return cut
}

function cannotHonour(log: IssueLog, code: string, path: string, from: JsonValue, to: JsonValue, zh: string, en: string, ja: string): void {
  log.fixed(code, path, 'warn', from, to, text(`混元生3D ${zh}。此设置已忽略。`, `Hunyuan3D ${en}. The setting is ignored.`, `Hunyuan3D は${ja}。この設定は無視しました。`))
}

function filledSlots(views: Partial<Record<ViewSlot, unknown>>): ViewSlot[] {
  return (Object.keys(views) as ViewSlot[]).filter((slot) => views[slot] !== undefined && views[slot] !== null)
}

function checkGeneration(req: GenerateRequest, log: IssueLog): void {
  const p = req.params
  const canonical = canonicalModel(p.model)
  if (canonical !== p.model) {
    log.fixed('model_renamed', 'params.model', 'info', p.model, canonical, text(`模型「${p.model}」在 TokenHub 上的名称为 ${canonical}，已改用新名称。`, `Model "${p.model}" is ${canonical} on TokenHub; renamed.`, `モデル「${p.model}」は TokenHub では ${canonical} という名前のため、新しい名前に切り替えました。`))
    p.model = canonical
  }
  let model = hunyuanModel(p.model)
  if (model === undefined) {
    log.note('model_unknown', 'params.model', 'block', text(`混元生3D 没有模型「${p.model}」。`, `Hunyuan3D has no model "${p.model}".`, `Hunyuan3D にモデル「${p.model}」はありません。`))
    checkExtras(req.op, p.extra, 'params.extra', log)
    return
  }

  // LowPoly (智能拓扑) is 3.0 only: "选择 hy-3d-3.1 版本时，low_poly 参数不可用"
  if (p.lowPoly && !model.lowPoly) {
    const lowPolyModel = hunyuanModel(HUNYUAN_LOW_POLY_MODEL)
    if (lowPolyModel !== undefined) {
      const from = shortLabel(model.label)
      log.fixed('low_poly_needs_3_0', 'params.model', 'warn', p.model, lowPolyModel.id, text(`混元的低模模式仅 3.0 支持，已从${from.zh} 切换到 3.0。`, `Hunyuan LowPoly needs 3.0; switched from ${from.en} to 3.0.`, `Hunyuan のローポリモードは 3.0 でのみ使えるため、${from.ja} から 3.0 に切り替えました。`))
      p.model = lowPolyModel.id
      model = lowPolyModel
    }
  }
  const name = shortLabel(model.label)
  if (!model.ops.includes(req.op)) {
    if (model.kind === 'express') {
      log.note('model_op_unsupported', 'params.model', 'block', text('极速版不支持多视图生成，请使用 3.0 / 3.1。', 'Express does not support multi-view generation; use 3.0 / 3.1.', '高速版はマルチビュー生成に対応していません。3.0 / 3.1 を使ってください。'))
    } else {
      log.note('model_op_unsupported', 'params.model', 'block', text(`${name.zh} 的多视图仅接受图片链接，不支持本地图片。请使用 3.1 或 3.0。`, `${name.en} takes views as links only, not local pictures. Use 3.1 or 3.0.`, `${name.ja} のマルチビューは画像のリンクのみ対応で、ローカルの画像は使えません。3.1 か 3.0 を使ってください。`))
    }
  }

  if (req.op === 'text_to_3d') {
    req.prompt = checkPrompt(req.prompt, model.promptMax, 'prompt', log)
    if (req.negativePrompt !== null) {
      cannotHonour(log, 'negative_prompt_unsupported', 'negativePrompt', req.negativePrompt, null, '不支持反向提示词', 'has no negative prompt', 'ネガティブプロンプトに対応していません')
      req.negativePrompt = null
    }
  }

  if (req.op === 'multiview_to_3d') {
    const slots = filledSlots(req.views)
    if (!slots.includes('front')) {
      log.note('front_view_missing', 'views.front', 'block', text('多视图生成必须提供正面视图。', 'Multi-view generation needs the front view.', 'マルチビュー生成には正面ビューが必要です。'))
    } else if (slots.length < 2) {
      log.note('views_too_few', 'views', 'block', text('多视图生成除正面外至少还需要 1 个视角。只有一张图时，请使用图生 3D。', 'Multi-view generation needs at least one view besides the front. With a single image, use image to 3D.', 'マルチビュー生成には、正面のほかに 1 つ以上のビューが必要です。画像が 1 枚だけの場合は「画像から 3D」を使ってください。'))
    }
    for (const slot of slots) {
      if (slot === 'front' || model.views.includes(slot)) continue
      const needsNewer = VIEWS_3_1.includes(slot)
      log.note(
        'view_unsupported',
        `views.${slot}`,
        'block',
        needsNewer
          ? text(`视角 ${slot} 仅 3.1 支持，请切换到 3.1 或移除该视角。`, `The ${slot} view needs 3.1; switch to 3.1 or remove the view.`, `${slot} ビューは 3.1 のみ対応です。3.1 に切り替えるか、このビューを外してください。`)
          : text(`该模型不支持视角 ${slot}。`, `This model has no ${slot} view.`, `このモデルは ${slot} ビューに対応していません。`)
      )
    }
  }

  if (p.lowPoly && !p.texture) {
    log.fixed('low_poly_always_textured', 'params.texture', 'warn', false, true, text('混元的低模模式始终生成贴图，已开启贴图。', 'Hunyuan LowPoly always produces textures; texturing was switched on.', 'Hunyuan のローポリモードは常にテクスチャを生成するため、テクスチャをオンにしました。'))
    p.texture = true
  }
  if (p.pbr && !p.texture) {
    log.fixed('pbr_implies_texture', 'params.texture', 'info', false, true, text('PBR 贴图需要先生成贴图，已开启贴图。', 'PBR maps need textures; texturing was switched on.', 'PBR マップにはテクスチャが必要なため、テクスチャをオンにしました。'))
    p.texture = true
  }
  if (p.textureQuality === 'extreme' && model.texRes) {
    // kept
  } else if (p.textureQuality !== 'standard') {
    log.fixed('texture_tier_unavailable', 'params.textureQuality', p.textureQuality === 'fast' ? 'info' : 'warn', p.textureQuality, 'standard', text('所选模型不支持此贴图质量，已设为标准。', 'The selected model does not support this texture quality; standard is used.', '選択したモデルはこのテクスチャ品質に対応していないため、標準に設定しました。'))
    p.textureQuality = 'standard'
  }
  if (p.geometryQuality !== 'standard') {
    cannotHonour(log, 'geometry_detailed_unavailable', 'params.geometryQuality', p.geometryQuality, 'standard', '不支持「超清」几何精度，可用目标面数控制细节', 'has no “Ultra” geometry; use the face target for detail', 'ジオメトリ精度の「超高精細」に対応していません。ディテールは目標ポリゴン数で調整してください')
    p.geometryQuality = 'standard'
  }
  if (p.topology === 'quad' && !p.lowPoly) {
    log.fixed('quad_needs_low_poly', 'params.topology', 'warn', 'quad', 'triangle', text('混元仅在低模模式（3.0）下输出四边面，已改为三角面。', 'Hunyuan outputs quads only in LowPoly mode (3.0); changed to triangles.', 'Hunyuan が四角ポリゴンを出力するのはローポリモード（3.0）のみのため、三角ポリゴンに変更しました。'))
    p.topology = 'triangle'
  }
  if (p.topology === 'quad') {
    log.note('quad_outputs_obj', 'params.topology', 'info', text('四边面结果为 OBJ 或 FBX 格式，本地后处理将跳过该模型。', 'Quad results come as OBJ or FBX, and local post-processing skips them.', '四角ポリゴンの結果は OBJ または FBX 形式になり、ローカルの後処理はスキップされます。'))
  }
  // Sketch is documented for one image with an optional prompt (/137181)
  if (p.extra['sketch'] === true && !model.sketch) {
    log.fixed('sketch_unsupported', 'params.extra.sketch', 'warn', true, null, text(`${name.zh} 不支持草图模式，将按普通模式生成。`, `${name.en} has no sketch mode; the normal mode is used.`, `${name.ja} にはスケッチモードがないため、通常モードで生成します。`))
    delete p.extra['sketch']
  }
  if (p.extra['sketch'] === true && req.op !== 'image_to_3d') {
    log.fixed('sketch_needs_image', 'params.extra.sketch', 'warn', true, null, text('草图模式仅支持单图生成，将按普通模式生成。', 'Sketch mode works with a single image only; the normal mode is used.', 'スケッチモードは画像 1 枚からの生成でのみ使えるため、通常モードで生成します。'))
    delete p.extra['sketch']
  }

  if (p.targetFaces !== null) {
    if (!model.faceCount) {
      cannotHonour(log, 'faces_unsupported', 'params.targetFaces', p.targetFaces, null, '极速版不能指定面数，由本地后处理减面', 'Express takes no face count; local post-processing reduces faces', '高速版ではポリゴン数を指定できません。ローカル後処理で削減します')
      p.targetFaces = null
    } else if (p.lowPoly) {
      log.fixed('faces_ignored_low_poly', 'params.targetFaces', 'warn', p.targetFaces, null, text('混元的低模模式不能指定面数，由本地后处理减面。', 'Hunyuan LowPoly takes no face count; local post-processing reduces faces.', 'Hunyuan のローポリモードではポリゴン数を指定できません。ローカル後処理で削減します。'))
      p.targetFaces = null
    } else {
      const range = model.faces ?? FACES_PRO
      const clamped = clampInt(p.targetFaces, range.min, range.max)
      if (clamped !== p.targetFaces) {
        log.fixed('faces_out_of_range', 'params.targetFaces', 'warn', p.targetFaces, clamped, text(`面数范围是 ${range.min.toLocaleString('en-US')}–${range.max.toLocaleString('en-US')}，已调整为 ${clamped.toLocaleString('en-US')}。`, `The face count range is ${range.min.toLocaleString('en-US')}–${range.max.toLocaleString('en-US')} faces; adjusted to ${clamped.toLocaleString('en-US')}.`, `ポリゴン数の範囲は ${range.min.toLocaleString('en-US')}–${range.max.toLocaleString('en-US')} です。${clamped.toLocaleString('en-US')} に調整しました。`))
        p.targetFaces = clamped
      }
    }
  }

  if (p.parts) {
    cannotHonour(log, 'parts_unsupported', 'params.parts', true, false, '不支持分部件生成', 'cannot generate separate parts', 'パーツ分け生成に対応していません')
    p.parts = false
  }
  if (p.pose !== null) {
    cannotHonour(log, 'pose_unsupported', 'params.pose', p.pose, null, '不支持指定姿势，请在提示词或参考图中体现 A / T 姿势', 'has no pose option; put the A / T pose into the prompt or the reference', 'ポーズの指定に対応していません。A / T ポーズはプロンプトか参考画像で指定してください')
    p.pose = null
  }
  if (p.autoSize) {
    cannotHonour(log, 'auto_size_unsupported', 'params.autoSize', true, false, '不支持估算真实尺寸，将使用预设尺寸', 'cannot estimate a real-world size; the preset’s size is used', '実寸サイズの推定に対応していません。プリセットのサイズを使います')
    p.autoSize = false
  }
  if (p.delight !== null) {
    cannotHonour(log, 'delight_unsupported', 'params.delight', p.delight, null, '不支持去光照', 'does not support de-lighting', 'ライティング除去に対応していません')
    p.delight = null
  }
  if (p.enhanceInput !== null) {
    cannotHonour(log, 'enhance_input_unsupported', 'params.enhanceInput', p.enhanceInput, null, '不支持输入图增强', 'does not support input enhancement', '入力画像の補正に対応していません')
    p.enhanceInput = null
  }
  if (p.seed !== null) {
    cannotHonour(log, 'seed_unsupported', 'params.seed', p.seed, null, '不支持随机种子', 'does not support seeds', 'シードの指定に対応していません')
    p.seed = null
  }
  if (p.textureSeed !== null) {
    cannotHonour(log, 'texture_seed_unsupported', 'params.textureSeed', p.textureSeed, null, '不支持贴图随机种子', 'does not support texture seeds', 'テクスチャのシードの指定に対応していません')
    p.textureSeed = null
  }

  if (p.alsoFormats.length > 0) {
    const before: JsonValue = [...p.alsoFormats]
    const wanted = unique(p.alsoFormats)
    if (!model.extraFormat) {
      cannotHonour(log, 'also_formats_unsupported', 'params.alsoFormats', before, [], '极速版一次只能输出一种格式', 'Express delivers a single format per task', '高速版では 1 回のタスクで 1 つの形式のみ出力します')
      p.alsoFormats = []
    } else {
      // GLB and OBJ always come back; one of STL / USDZ / FBX can be added
      const usable = wanted.filter((f) => ALSO_FORMATS.includes(f))
      const kept = usable.slice(0, 1)
      if (kept.length !== p.alsoFormats.length || kept[0] !== p.alsoFormats[0]) {
        const dropped = wanted.filter((f) => !kept.includes(f) && f !== 'glb' && f !== 'obj')
        if (dropped.length > 0) {
          log.fixed('also_formats_limited', 'params.alsoFormats', 'warn', before, [...kept], text(`混元每个任务只能附加 1 种格式（${ALSO_FORMATS.join(' / ')}），已移除：${dropped.join('、')}。`, `Hunyuan adds one extra format per task (${ALSO_FORMATS.join(' / ')}); dropped: ${dropped.join(', ')}.`, `Hunyuan は 1 タスクにつき追加形式を 1 つだけ指定できます（${ALSO_FORMATS.join(' / ')}）。次を取り除きました：${dropped.join('、')}。`))
        } else {
          log.fixed('also_formats_normalised', 'params.alsoFormats', 'info', before, [...kept], text('默认已包含 GLB 和 OBJ，重复项已合并。', 'GLB and OBJ are always returned; duplicates were merged.', 'GLB と OBJ は常に返されるため、重複を統合しました。'))
        }
        p.alsoFormats = kept
      }
    }
  }

  checkExtras(req.op, p.extra, 'params.extra', log)
}

function checkTexture(req: TextureRequest, log: IssueLog): void {
  if (req.model !== null) {
    log.fixed('texture_model_unavailable', 'model', 'info', req.model, null, text('混元纹理生成没有可选模型版本。', 'Hunyuan texturing has no selectable model version.', 'Hunyuan のテクスチャ生成には、選べるモデルバージョンがありません。'))
    req.model = null
  }
  const prompt = req.prompt
  switch (prompt.kind) {
    case 'text':
      log.note('texture_text_unsupported', 'prompt', 'block', text('混元纹理生成不支持文字描述，请提供参考图或多视图参考图。', 'Hunyuan texturing takes no text prompt. Add a reference image or several views.', 'Hunyuan のテクスチャ生成はテキストの説明に対応していません。参考画像またはマルチビューの参考画像を指定してください。'))
      break
    case 'image':
      break
    case 'multiview': {
      const slots = filledSlots(prompt.views)
      if (!slots.includes('front')) {
        log.note('front_view_missing', 'prompt.views.front', 'block', text('多视图贴图必须提供正面视图。', 'Multi-view texturing needs the front view.', 'マルチビューのテクスチャ生成には正面ビューが必要です。'))
      }
      break
    }
    case 'original':
      log.note('texture_prompt_original_unsupported', 'prompt', 'block', text('混元不能沿用原始参考重新贴图，请提供参考图。', 'Hunyuan cannot retexture from the original reference. Add a reference image.', 'Hunyuan は元の参考画像を使ったテクスチャのやり直しができません。参考画像を指定してください。'))
      break
  }
  if (req.textureQuality !== 'standard') {
    log.fixed('texture_tier_unavailable', 'textureQuality', 'info', req.textureQuality, 'standard', text('混元纹理生成不支持选择贴图质量，请使用附加参数「贴图分辨率」（720–4096）。', 'Hunyuan texturing has no quality setting. Use the “Texture size” extra (720–4096).', 'Hunyuan のテクスチャ生成は品質の選択に対応していません。追加パラメーター「テクスチャ解像度」（720–4096）を使ってください。'))
    req.textureQuality = 'standard'
  }
  if (req.seed !== null) {
    cannotHonour(log, 'texture_seed_unsupported', 'seed', req.seed, null, '纹理生成不支持随机种子', 'does not support seeds for texturing', 'テクスチャ生成ではシードを指定できません')
    req.seed = null
  }
  if (req.partNames !== null) {
    cannotHonour(log, 'part_names_unsupported', 'partNames', [...req.partNames], null, '不支持仅为指定部件贴图', 'cannot texture selected parts only', '指定したパーツだけにテクスチャを付けることはできません')
    req.partNames = null
  }
  checkExtras('texture', req.extra, 'extra', log)
}

function checkRemesh(req: RemeshRequest, log: IssueLog, upstream: UpstreamFacts | null): void {
  if (req.mode !== 'retopology') {
    log.fixed('remesh_mode_single', 'mode', 'warn', req.mode, 'retopology', text('混元仅提供「智能拓扑」（50 积分），不支持云端减面。如需减面，请使用本地后处理。', 'Hunyuan offers smart topology only (50 credits), no cloud decimation. To reduce faces, use local post-processing.', 'Hunyuan にあるのは「スマートトポロジー」（50 クレジット）のみで、クラウドでのポリゴン削減には対応していません。ポリゴン削減にはローカルの後処理を使ってください。'))
    req.mode = 'retopology'
  }
  if (req.targetFaces !== null) {
    log.fixed('faces_unsupported', 'targetFaces', 'warn', req.targetFaces, null, text('智能拓扑不能指定面数，请使用附加参数「减面档位」。', 'Smart topology takes no face count. Use the “Face reduction level” extra.', 'スマートトポロジーではポリゴン数を指定できません。追加パラメーター「ポリゴン削減レベル」を使ってください。'))
    req.targetFaces = null
  }
  if (req.bakeTextures) {
    log.fixed('bake_textures_unsupported', 'bakeTextures', 'warn', true, false, text('智能拓扑可能丢失贴图。如需贴图，请在之后执行纹理生成。', 'Smart topology may lose the textures. If you need them, run texture generation afterwards.', 'スマートトポロジーではテクスチャが失われる場合があります。テクスチャが必要なら、あとでテクスチャ生成を実行してください。'))
    req.bakeTextures = false
  }
  if (upstream?.rigged === true) {
    log.note('remesh_drops_rig', 'source', 'warn', text('重拓扑会丢失骨骼绑定，请在重拓扑之后再绑骨。', 'Remeshing removes the rig. Rig after remeshing.', 'リトポロジーするとリグが失われます。リトポロジーのあとでリギングしてください。'))
  }
  checkExtras('remesh', req.extra, 'extra', log)
}

function checkRig(req: RigRequest, log: IssueLog): void {
  if (req.rigType !== 'auto') {
    const documented = HUNYUAN_CATALOG.opCaps.rig?.rigTypes.includes(req.rigType) ?? false
    log.fixed(
      'rig_type_decided_by_service',
      'rigType',
      documented ? 'info' : 'warn',
      req.rigType,
      'auto',
      documented
        ? text('混元绑骨不能指定骨骼类型，由服务端自动判断。', 'Hunyuan rigging takes no skeleton type; the service detects it.', 'Hunyuan のリギングではスケルトンの種類を指定できず、サービス側が自動で判断します。')
        : text(`混元绑骨支持人形和单个两足 / 四足 / 飞鸟模型，不包含「${req.rigType}」，可能失败。`, `Hunyuan rigging covers humanoids and single biped, quadruped or bird models, not "${req.rigType}". It may fail.`, `Hunyuan のリギングは人型と、単体の二足 / 四足 / 鳥型のモデルに対応しています。「${req.rigType}」は対象外のため、失敗する場合があります。`)
    )
    req.rigType = 'auto'
  }
  if (req.skeleton !== 'provider') {
    cannotHonour(log, 'skeleton_spec_unsupported', 'skeleton', req.skeleton, 'provider', '不支持 Mixamo 骨骼命名', 'cannot output Mixamo bone names', 'Mixamo 形式のボーン名で出力できません')
    req.skeleton = 'provider'
  }
  if (req.outFormat !== 'fbx') {
    cannotHonour(log, 'rig_format_fixed', 'outFormat', req.outFormat, 'fbx', '绑骨结果固定为 FBX', 'always returns the rigged result as FBX', 'リギング結果を常に FBX で返します')
    req.outFormat = 'fbx'
  }
  if (req.heightMeters !== null) {
    cannotHonour(log, 'height_unsupported', 'heightMeters', req.heightMeters, null, '绑骨不支持指定身高，尺寸在引擎导入时处理', 'rigging takes no height; scale is handled at engine import', 'リギングでは身長を指定できません。サイズはエンジンへのインポート時に調整します')
    req.heightMeters = null
  }
  if (req.model !== null) {
    log.fixed('rig_model_unavailable', 'model', 'info', req.model, null, text('混元绑骨不支持选择模型版本，已忽略。', 'Hunyuan rigging has no model versions to choose from; ignored.', 'Hunyuan のリギングではモデルバージョンを選べないため、無視しました。'))
    req.model = null
  }
  checkExtras('rig', req.extra, 'extra', log)
}

const MOTION_EXTRAS = ['motion_prompt', 'motion_duration', 'enable_rewrite', 'enable_duration_est'] as const

function checkAnimate(req: AnimateRequest, log: IssueLog, upstream: UpstreamFacts | null): void {
  if (upstream !== null) {
    if (req.source.kind === 'previous' && !upstream.rigged) {
      log.note('animate_needs_rig', 'source', 'block', text('动作需要先绑骨：请在动作之前添加「绑骨」步骤。', 'Animation needs a rig: add a rig step before it.', 'モーションにはリグが必要です。モーションの前に「リギング」ステップを追加してください。'))
    } else if (req.source.kind === 'version' && upstream.op !== 'rig') {
      log.note('animate_needs_rig_task', 'source', 'block', text('只能为混元绑骨任务的直接结果添加动作，请先对该模型绑骨。', 'Motions can only be added to the direct result of a Hunyuan rig task. Rig this model first.', 'モーションを追加できるのは、Hunyuan のリギングタスクの直接の結果だけです。先にこのモデルをリギングしてください。'))
    }
  }
  if (req.source.kind === 'task' && (req.source.handle.provider !== HUNYUAN_ID || req.source.handle.op !== 'rig')) {
    log.note('animate_needs_rig_task', 'source', 'block', text('只能为混元绑骨任务的直接结果添加动作。', 'Motions can only be added to the direct result of a Hunyuan rig task.', 'モーションを追加できるのは、Hunyuan のリギングタスクの直接の結果だけです。'))
  }

  const uniqueIds = unique(req.animations)
  if (uniqueIds.length !== req.animations.length) {
    const from = [...req.animations]
    req.animations = uniqueIds
    log.fixed('animations_deduplicated', 'animations', 'info', from, uniqueIds, text('已移除重复的动作。', 'Duplicate motions were removed.', '重複したモーションを取り除きました。'))
  }
  if (req.animations.length === 0) {
    log.note('animations_empty', 'animations', 'block', text('请选择一个动作。', 'Pick a motion.', 'モーションを選択してください。'))
  } else if (req.animations.length > 1) {
    const kept = req.animations.slice(0, 1)
    log.fixed('animations_one_per_task', 'animations', 'warn', [...req.animations], kept, text('混元每个任务仅支持一个动作，已保留第一个。其余动作请另行提交。', 'Hunyuan makes one motion per task; the first one is kept. Submit the others separately.', 'Hunyuan は 1 タスクにつきモーションを 1 つしか作れないため、最初の 1 つだけを残しました。残りは改めて送信してください。'))
    req.animations = kept
  }
  const preset = req.animations[0]
  if (preset !== undefined && findMotionPreset(preset) === undefined) {
    log.note('animation_unknown', 'animations', 'block', text(`「${preset}」不是混元的动作。请从动作库中选择预设动作，或选择「文字描述动作」。`, `"${preset}" is not a Hunyuan motion. Pick a preset or “Motion from text”.`, `「${preset}」は Hunyuan のモーションではありません。モーションライブラリからプリセットを選ぶか、「文章で指定するモーション」を選んでください。`))
  }
  if (req.textMotion != null && preset !== TEXT_MOTION_PRESET) {
    log.fixed('text_motion_preset', 'animations', 'info', [...req.animations], [TEXT_MOTION_PRESET], text('已填写动作描述，本次仅生成该文字动作。', 'With a motion description, this task makes only that text motion.', 'モーションの説明文があるため、今回はそのテキストモーションだけを作成します。'))
    req.animations = [TEXT_MOTION_PRESET]
  }
  const text_ = (req.animations[0] ?? preset) === TEXT_MOTION_PRESET
  if (text_ && req.textMotion != null) {
    const words = req.textMotion.prompt.trim()
    if (words.length === 0) {
      log.note('motion_prompt_missing', 'textMotion.prompt', 'block', text('请输入一句动作描述（最多 128 个字符），例如「向前走几步后挥手」。', 'Describe the motion in one sentence (at most 128 characters), e.g. "walks forward and waves".', 'モーションの説明を 1 文で入力してください（最大 128 文字）。例：「前に数歩進んで手を振る」。'))
    } else {
      const cut = charCount(words) > PROMPT_MAX_MOTION ? truncateChars(words, PROMPT_MAX_MOTION) : words
      if (cut !== req.textMotion.prompt) {
        log.fixed(cut === words ? 'motion_prompt_trimmed' : 'motion_prompt_too_long', 'textMotion.prompt', cut === words ? 'info' : 'warn', req.textMotion.prompt, cut, cut === words ? text('已移除动作描述首尾的空白。', 'Leading and trailing spaces were removed from the motion description.', 'モーションの説明の前後の空白を取り除きました。') : text(`动作描述最多 ${PROMPT_MAX_MOTION} 个字符，已截断，请检查结尾是否完整。`, `Motion descriptions are limited to ${PROMPT_MAX_MOTION} characters. The text was cut: check its ending.`, `モーションの説明は最大 ${PROMPT_MAX_MOTION} 文字で、超えた分は切り捨てました。末尾が途切れていないか確認してください。`))
        req.textMotion = { ...req.textMotion, prompt: cut }
      }
    }
    const duration = req.textMotion.durationSec
    if (duration !== null) {
      const clamped = clampInt(Math.round(duration), MOTION_DURATION.min, MOTION_DURATION.max)
      if (clamped !== duration) {
        log.fixed('motion_duration_out_of_range', 'textMotion.durationSec', 'warn', duration, clamped, text(`文字动作时长是 ${MOTION_DURATION.min}–${MOTION_DURATION.max} 秒的整数，已调整为 ${clamped}。`, `The duration of a text motion is a whole number from ${MOTION_DURATION.min} to ${MOTION_DURATION.max} s; adjusted to ${clamped}.`, `テキストモーションの長さは ${MOTION_DURATION.min}–${MOTION_DURATION.max} 秒の整数です。${clamped} に調整しました。`))
        req.textMotion = { ...req.textMotion, durationSec: clamped }
      }
    }
  }
  const prompt = req.extra['motion_prompt']
  if (text_ && req.textMotion == null) {
    if (typeof prompt !== 'string' || prompt.trim().length === 0) {
      log.note('motion_prompt_missing', 'extra.motion_prompt', 'block', text('请在附加参数「文字描述动作」中用一句话描述动作（最多 128 个字符）。', 'Describe the motion in one sentence in the “Motion from text” extra (at most 128 characters).', '追加パラメーター「文章で指定するモーション」に、モーションの説明を 1 文で入力してください（最大 128 文字）。'))
    } else {
      const trimmed = prompt.trim()
      const cut = charCount(trimmed) > PROMPT_MAX_MOTION ? truncateChars(trimmed, PROMPT_MAX_MOTION) : trimmed
      if (cut !== prompt) {
        log.fixed(cut === trimmed ? 'motion_prompt_trimmed' : 'motion_prompt_too_long', 'extra.motion_prompt', cut === trimmed ? 'info' : 'warn', prompt, cut, cut === trimmed ? text('已移除动作描述首尾的空白。', 'Leading and trailing spaces were removed from the motion description.', 'モーションの説明の前後の空白を取り除きました。') : text(`动作描述最多 ${PROMPT_MAX_MOTION} 个字符，已截断，请检查结尾是否完整。`, `Motion descriptions are limited to ${PROMPT_MAX_MOTION} characters. The text was cut: check its ending.`, `モーションの説明は最大 ${PROMPT_MAX_MOTION} 文字で、超えた分は切り捨てました。末尾が途切れていないか確認してください。`))
        req.extra['motion_prompt'] = cut
      }
    }
    const duration = req.extra['motion_duration']
    if (typeof duration === 'number') {
      const clamped = clampInt(duration, MOTION_DURATION.min, MOTION_DURATION.max)
      if (clamped !== duration) {
        log.fixed('motion_duration_out_of_range', 'extra.motion_duration', 'warn', duration, clamped, text(`文字动作时长范围是 ${MOTION_DURATION.min}–${MOTION_DURATION.max} 秒，已调整为 ${clamped}。`, `Text motion duration is ${MOTION_DURATION.min}–${MOTION_DURATION.max} s; adjusted to ${clamped}.`, `テキストモーションの長さの範囲は ${MOTION_DURATION.min}–${MOTION_DURATION.max} 秒です。${clamped} に調整しました。`))
        req.extra['motion_duration'] = clamped
      }
    }
  } else if (!text_) {
    for (const key of MOTION_EXTRAS) {
      const value = req.extra[key]
      if (value === undefined || value === null) continue
      delete req.extra[key]
      log.fixed('motion_extra_ignored', `extra.${key}`, 'info', value, null, text(`「${key}」仅对「文字描述动作」有效，预设动作已忽略此项。`, `"${key}" applies to text motions only; ignored for a preset.`, `「${key}」はテキストモーションにのみ有効なため、プリセットモーションでは無視しました。`))
    }
    if (upstream !== null && upstream.rigType !== undefined && upstream.rigType !== null && upstream.rigType !== 'biped') {
      log.note('motion_presets_biped_only', 'animations', 'warn', text('混元的预设动作仅适用于人形角色，非人形绑骨可能失败。', 'Hunyuan preset motions are for humanoids only; other rigs may fail.', 'Hunyuan のプリセットモーションは人型キャラクター専用です。人型以外のリグでは失敗する場合があります。'))
    }
  }

  if (req.outFormat !== 'fbx') {
    cannotHonour(log, 'animate_format_fixed', 'outFormat', req.outFormat, 'fbx', '动作结果固定为 FBX', 'always returns the animated result as FBX', 'モーション結果を常に FBX で返します')
    req.outFormat = 'fbx'
  }
  if (req.inPlace) {
    cannotHonour(log, 'animate_in_place_unsupported', 'inPlace', true, false, '不支持原地动画', 'has no in-place option', '「その場アニメーション」に対応していません')
    req.inPlace = false
  }
  if (!req.withGeometry) {
    cannotHonour(log, 'animate_geometry_always', 'withGeometry', false, true, '动作结果始终带网格', 'always returns the motion with the mesh', 'モーション結果を常にメッシュ付きで返します')
    req.withGeometry = true
  }
  checkExtras('animate', req.extra, 'extra', log)
}

function checkConvert(req: ConvertRequest, log: IssueLog, upstream: UpstreamFacts | null): void {
  if (!CONVERT_FORMATS.includes(req.format)) {
    log.note('convert_format_unsupported', 'format', 'block', text(`混元只能转换为 ${CONVERT_FORMATS.join(' / ')}，不能转换为 ${req.format}。`, `Hunyuan converts to ${CONVERT_FORMATS.join(' / ')} only, not ${req.format}.`, `Hunyuan が変換できるのは ${CONVERT_FORMATS.join(' / ')} のみで、${req.format} には変換できません。`))
  }
  const unsupported = (path: string, from: JsonValue, to: JsonValue, zh: string, en: string, ja: string): void => {
    log.fixed('convert_option_unsupported', path, 'warn', from, to, text(`混元的格式转换不支持${zh}，已忽略。请使用本地后处理。`, `Hunyuan format conversion cannot ${en}; ignored. Use local post-processing.`, `Hunyuan の形式変換は${ja}に対応していないため、無視しました。ローカルの後処理を使ってください。`))
  }
  if (req.quad) {
    unsupported('quad', true, false, '四边面重拓扑', 'remesh to quads', '四角ポリゴンへのリトポロジー')
    req.quad = false
  }
  if (req.targetFaces !== null) {
    unsupported('targetFaces', req.targetFaces, null, '指定面数', 'set a face count', 'ポリゴン数の指定')
    req.targetFaces = null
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
  // FBX and GLB keep skeleton and clips, STL / USDZ / OBJ cannot
  if (upstream !== null && (upstream.rigged || upstream.animated) && req.format !== 'fbx' && req.format !== 'glb') {
    log.note('rigged_format_unsupported', 'format', 'block', text(`带骨骼 / 动画的模型只能转换为 FBX 或 GLB，不能转换为 ${req.format.toUpperCase()}。`, `Rigged or animated models can only be converted to FBX or GLB, not ${req.format.toUpperCase()}.`, `ボーンやアニメーションを含むモデルは FBX または GLB にのみ変換できます。${req.format.toUpperCase()} には変換できません。`))
  }
  checkExtras('convert', req.extra, 'extra', log)
}

function recommendOtherRig(log: IssueLog): void {
  log.note(
    'rig_deformation_limited',
    'op',
    'info',
    text(
      '需要动作的游戏角色建议使用 Tripo 或 Meshy 绑骨。',
      'For a game character that moves, use Tripo or Meshy rigging.',
      '動きのあるゲームキャラクターには、Tripo または Meshy のリギングをおすすめします。'
    )
  )
}

export function validateHunyuan<R extends CloudRequest>(request: R, upstream?: UpstreamFacts | null): ParamValidation<R> {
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
      checkRig(req, log)
      recommendOtherRig(log)
      break
    case 'animate':
      checkAnimate(req, log, facts)
      recommendOtherRig(log)
      break
    case 'convert':
      checkConvert(req, log, facts)
      break
    case 'segment':
      log.note('op_unsupported', 'op', 'block', text('不支持混元的组件生成。', 'Hunyuan component generation is not supported.', 'Hunyuan のコンポーネント生成には対応していません。'))
      break
  }
  return { ok: log.ok, request: req as R, issues: log.issues }
}
