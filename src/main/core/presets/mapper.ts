// Preset -> provider mapping, driven by catalog data. Triangle targets within the provider's low-poly ceiling take the
// low-poly path (a `low_poly` family model, then a model's low-poly mode), higher ones the high-detail model with a
// face limit. Follow-up ops run in the order segment, remesh, texture, rig, convert.

import { clamp, shortLabel } from '@shared/common'
import type { LocalizedText } from '@shared/common'
import { viewSlotName } from '@shared/data/checklists'
import { LOW_POLY_FALLBACK_CEILING, SEGMENTED_GENERATION_MIN_FACES } from '@shared/data/presets'
import type { MappingNote, PresetInputMode, ProviderPresetMapping, ResolvedPreset } from '@shared/domain/preset'
import { defaultRigChoice, defaultRigOutFormat } from '@shared/domain/provider'
import type {
  ChainOpSpec,
  CloudOp,
  GenerateOp,
  GenerationParams,
  IntRange,
  Model3dDescriptor,
  Model3dFeature,
  Model3dProviderCatalog,
  OpModelOption,
  RigType,
  SourceCaps,
  TextureQuality
} from '@shared/domain/provider'

export interface MapOptions {
  preferredModel?: string | null
  avoidRoutes?: readonly MappingRoute[]
}

export type MappingRoute = 'low_poly_model' | 'low_poly_mode' | 'high_detail'

type Route = MappingRoute

function note(code: string, severity: MappingNote['severity'], zh: string, en: string, ja: string): MappingNote {
  return { code, severity, message: { zh, en, ja } }
}

function quadsLeaveGlb(catalog: Model3dProviderCatalog): boolean {
  const formats = catalog.opCaps.convert?.quadFormats ?? []
  const rig = catalog.opCaps.rig
  return formats.length > 0 && !formats.includes('glb') && catalog.ops.includes('rig') && rig !== undefined && defaultRigOutFormat(rig) === 'glb'
}

/** Unless quads were chosen by hand, a rigged preset takes triangles where quads come as FBX (no local GLB steps). */
export function glbKeepingTopology(resolved: ResolvedPreset, quadChosen: boolean, catalog: Model3dProviderCatalog): { resolved: ResolvedPreset; note: MappingNote | null } {
  if (resolved.topology !== 'quad' || quadChosen || !resolved.rig.apply || !quadsLeaveGlb(catalog)) return { resolved, note: null }
  return {
    resolved: { ...resolved, topology: 'triangle' },
    note: note(
      'quad_rig_triangles',
      'info',
      `${catalog.label.zh} 的四边面结果仅提供 FBX，已改用三角面。如需四边面，可在「拓扑」中选择。`,
      `${catalog.label.en} delivers quads only as FBX, so triangles are used. For quads, choose them under “Topology”.`,
      `${catalog.label.ja} の四角ポリゴンの結果は FBX のみのため、三角ポリゴンを使います。四角ポリゴンが必要な場合は「トポロジー」で選んでください。`
    )
  }
}

function opOf(input: PresetInputMode): GenerateOp {
  return input.mode === 'text' ? 'text_to_3d' : input.mode === 'image' ? 'image_to_3d' : 'multiview_to_3d'
}

function has(model: Model3dDescriptor, feature: Model3dFeature): boolean {
  return model.features.includes(feature)
}

function defaultOption(options: readonly OpModelOption[]): string | null {
  return options.find((o) => o.default)?.id ?? null
}

function byPreference(a: Model3dDescriptor, b: Model3dDescriptor): number {
  const rank = (m: Model3dDescriptor): number => (m.default ? 0 : m.status === 'stable' ? 1 : m.status === 'preview' ? 2 : 3)
  return rank(a) - rank(b)
}

const TIER_FEATURE: Record<TextureQuality, Model3dFeature | null> = {
  fast: 'texture_fast',
  standard: null,
  detailed: 'texture_detailed',
  extreme: 'texture_extreme'
}

/** The providers' tiers correspond to 2K / 4K / 8K textures. */
export const DETAILED_TEXTURE_PX = 4096
const EXTREME_TEXTURE_PX = 8192

function textureQualityFor(px: number, supported: (q: TextureQuality) => boolean): TextureQuality {
  if (px >= EXTREME_TEXTURE_PX && supported('extreme')) return 'extreme'
  if (px >= DETAILED_TEXTURE_PX && supported('detailed')) return 'detailed'
  return 'standard'
}

/** Catalog extra that takes the asset type id (used by the demo provider). */
const ASSET_TYPE_EXTRA = 'asset_type'

function extraFor(catalog: Model3dProviderCatalog, op: GenerateOp, model: Model3dDescriptor, resolved: ResolvedPreset): GenerationParams['extra'] {
  const extra = { ...model.defaults.extra }
  const knob = catalog.extras.find((e) => e.op === op && e.key === ASSET_TYPE_EXTRA && e.type === 'enum')
  if (knob?.values?.includes(resolved.assetType) === true) extra[ASSET_TYPE_EXTRA] = resolved.assetType
  return extra
}

function fallbackParams(catalog: Model3dProviderCatalog): GenerationParams {
  const model = [...catalog.models].sort(byPreference)[0]
  if (model !== undefined) return { ...model.defaults, model: model.id, alsoFormats: [...model.defaults.alsoFormats], extra: { ...model.defaults.extra } }
  return {
    model: '',
    texture: true,
    pbr: false,
    textureQuality: 'standard',
    geometryQuality: 'standard',
    targetFaces: null,
    topology: 'triangle',
    lowPoly: false,
    parts: false,
    pose: null,
    autoSize: false,
    delight: null,
    enhanceInput: null,
    seed: null,
    textureSeed: null,
    alsoFormats: [],
    extra: {}
  }
}

interface RouteChoice {
  model: Model3dDescriptor
  route: Route
}

function chooseRoute(
  models: readonly Model3dDescriptor[],
  resolved: ResolvedPreset,
  quadFaces: number,
  preferredModel: string | null,
  avoid: readonly Route[]
): RouteChoice | null {
  const wantQuad = resolved.topology === 'quad'
  const triTarget = resolved.tris.target
  const required: Model3dFeature[] = []
  if (wantQuad && models.some((m) => has(m, 'quad'))) required.push('quad')
  if (resolved.parts && models.some((m) => has(m, 'parts'))) required.push('parts')
  const capable = (m: Model3dDescriptor): boolean => required.every((f) => has(m, f))
  const quadAtGeneration = (m: Model3dDescriptor): boolean => wantQuad && has(m, 'quad')

  const withinCeiling = (range: IntRange | null, m: Model3dDescriptor): boolean =>
    range !== null ? (quadAtGeneration(m) ? quadFaces : triTarget) <= range.max : triTarget <= LOW_POLY_FALLBACK_CEILING

  const sorted = [...models].sort(byPreference)
  const sculpt = resolved.geometry === 'detailed'

  const lowPolyModel =
    avoid.includes('low_poly_model') || sculpt
      ? undefined
    : sorted.find((m) => m.family === 'low_poly' && capable(m) && withinCeiling(quadAtGeneration(m) ? (m.facesQuad ?? m.faces) : m.faces, m))
  if (lowPolyModel !== undefined) return { model: lowPolyModel, route: 'low_poly_model' }

  const highDetail = sorted.filter((m) => m.family === 'high_detail')
  const preferred = preferredModel !== null ? highDetail.find((m) => m.id === preferredModel) : undefined
  const ordered = preferred !== undefined ? [preferred, ...highDetail.filter((m) => m !== preferred)] : highDetail

  const lowPolyMode = ordered.find((m) => {
    if (sculpt || avoid.includes('low_poly_mode') || !has(m, 'low_poly') || !capable(m)) return false
    if (resolved.parts && has(m, 'parts')) return false
    if (!quadAtGeneration(m)) return withinCeiling(m.facesLowPoly, m)
    if (m.facesLowPolyQuad !== null) return withinCeiling(m.facesLowPolyQuad, m)
    return m.facesLowPoly === null && withinCeiling(null, m)
  })
  if (lowPolyMode !== undefined) return { model: lowPolyMode, route: 'low_poly_mode' }

  const plain = avoid.includes('high_detail') ? undefined : (ordered.find(capable) ?? ordered[0])
  if (plain !== undefined) return { model: plain, route: 'high_detail' }

  const lastResort = sorted.find(capable) ?? sorted[0]
  return lastResort !== undefined ? { model: lastResort, route: lastResort.family === 'low_poly' ? 'low_poly_model' : 'high_detail' } : null
}

/** Stable models first; a preview model when it alone has a wanted feature or input mode. */
function chooseAmong(
  candidates: readonly Model3dDescriptor[],
  resolved: ResolvedPreset,
  quadFaces: number,
  preferredModel: string | null,
  avoid: readonly Route[]
): RouteChoice | null {
  const stable = candidates.filter((m) => m.status === 'stable' || m.id === preferredModel)
  const fromStable = stable.length > 0 ? chooseRoute(stable, resolved, quadFaces, preferredModel, avoid) : null
  if (fromStable === null || stable.length === candidates.length) return fromStable ?? chooseRoute(candidates, resolved, quadFaces, preferredModel, avoid)
  const wanted: Model3dFeature[] = []
  if (resolved.topology === 'quad') wanted.push('quad')
  if (resolved.parts) wanted.push('parts')
  const served = (choice: RouteChoice): number => wanted.filter((f) => has(choice.model, f)).length
  if (served(fromStable) === wanted.length) return fromStable
  const fromAll = chooseRoute(candidates, resolved, quadFaces, preferredModel, avoid)
  return fromAll !== null && served(fromAll) > served(fromStable) ? fromAll : fromStable
}

function faceRange(choice: RouteChoice, quadAtGeneration: boolean): IntRange | null {
  const m = choice.model
  if (choice.route === 'low_poly_mode') return quadAtGeneration ? m.facesLowPolyQuad : m.facesLowPoly
  return quadAtGeneration ? (m.facesQuad ?? m.faces) : m.faces
}

interface DetailTier {
  model: Model3dDescriptor
  geometryQuality: GenerationParams['geometryQuality']
  max: number
}

/** Next tier for `wanted` triangles, null = nothing higher. The model's own detailed tier comes before other models. */
function detailTierFor(chosen: Model3dDescriptor, candidates: readonly Model3dDescriptor[], wanted: number): DetailTier | null {
  const standardMax = chosen.faces?.max
  if (standardMax === undefined || wanted <= standardMax) return null
  const detailedOf = (m: Model3dDescriptor): DetailTier | null =>
    has(m, 'geometry_detailed') && m.facesDetailedMax !== null ? { model: m, geometryQuality: 'detailed', max: m.facesDetailedMax } : null
  const others = candidates
    .filter((m) => m !== chosen && m.family === 'high_detail' && m.faces !== null && (m.status === 'stable' || m.status === chosen.status))
    .filter((m) => chosen.features.every((f) => has(m, f)))
    .sort(byPreference)
  const tiers: DetailTier[] = []
  const own = detailedOf(chosen)
  if (own !== null) tiers.push(own)
  for (const m of others) tiers.push({ model: m, geometryQuality: 'standard', max: m.faces?.max ?? 0 })
  for (const m of others) {
    const detailed = detailedOf(m)
    if (detailed !== null) tiers.push(detailed)
  }
  const higher = tiers.filter((t) => t.max > standardMax)
  return higher.find((t) => t.max >= wanted) ?? higher.reduce<DetailTier | null>((best, t) => (best === null || t.max > best.max ? t : best), null)
}

export interface RoutedMapping {
  mapping: ProviderPresetMapping
  route: MappingRoute | null
}

export function mapPresetWithRoute(
  resolved: ResolvedPreset,
  input: PresetInputMode,
  catalog: Model3dProviderCatalog,
  options: MapOptions = {}
): RoutedMapping {
  const op = opOf(input)
  const provider = catalog.id
  const withOp = catalog.models.filter((m) => m.ops.includes(op))
  const live = withOp.filter((m) => m.status !== 'deprecated')
  const candidates = live.length > 0 ? live : withOp
  const opAvailable = catalog.ops.includes(op) && (op !== 'multiview_to_3d' || catalog.multiview !== null)

  const wantQuad = resolved.topology === 'quad'
  const triTarget = resolved.tris.target
  // Unity splits each quad into two triangles
  const quadFaces = Math.max(1, Math.round(triTarget / 2))

  const choice = opAvailable ? chooseAmong(candidates, resolved, quadFaces, options.preferredModel ?? null, options.avoidRoutes ?? []) : null
  if (choice === null) {
    const what: LocalizedText =
      op === 'text_to_3d'
        ? { zh: '文字生成', en: 'text-to-3D', ja: 'テキストから 3D 生成' }
        : op === 'image_to_3d'
          ? { zh: '单图生成', en: 'image-to-3D', ja: '1 枚の画像から 3D 生成' }
          : { zh: '多视图生成', en: 'multi-view-to-3D', ja: 'マルチビューから 3D 生成' }
    return {
      route: null,
      mapping: {
        provider,
        op,
        supported: false,
        params: fallbackParams(catalog),
        chain: [],
        notes: [
          note(
            'input_mode_unsupported',
            'warn',
            `${catalog.label.zh} 没有支持${what.zh}的模型，请更换输入方式或服务商。`,
            `${catalog.label.en} has no model for ${what.en}; change the input mode or the provider.`,
            `${catalog.label.ja} には${what.ja}に対応するモデルがありません。入力方法かプロバイダーを変更してください。`
          )
        ]
      }
    }
  }

  const { route } = choice
  const notes: MappingNote[] = []
  const chain: ChainOpSpec[] = []
  const opCaps = catalog.opCaps
  const tier =
    route === 'high_detail' && !(wantQuad && has(choice.model, 'quad')) ? detailTierFor(choice.model, candidates, triTarget) : null
  const model = tier?.model ?? choice.model
  const modelName = shortLabel(model.label)
  const chosenName = shortLabel(choice.model.label)
  if (tier !== null) {
    const n = (value: number): string => value.toLocaleString('en-US')
    const from = choice.model.faces?.max ?? 0
    if (tier.model !== choice.model) {
      notes.push(
        note(
          'model_raised_for_faces',
          'info',
          `目标 ${n(triTarget)} 个三角面超过 ${chosenName.zh} 的上限 ${n(from)}，已改用 ${modelName.zh}（上限 ${n(tier.max)}）。`,
          `The target of ${n(triTarget)} triangles is above the ${n(from)} that ${chosenName.en} offers; ${modelName.en} is used instead (up to ${n(tier.max)}).`,
          `目標の ${n(triTarget)} 三角ポリゴンが ${chosenName.ja} の上限 ${n(from)} を超えているため、${modelName.ja} に変更しました（上限 ${n(tier.max)}）。`
        )
      )
    }
    if (tier.geometryQuality === 'detailed') {
      notes.push(
        note(
          'geometry_detailed_selected',
          'info',
          `目标 ${n(triTarget)} 个三角面超过 ${modelName.zh} 标准几何精度的上限 ${n(model.faces?.max ?? from)}，已改用「超清」几何精度（上限 ${n(tier.max)}，消耗更多积分）。`,
          `The target of ${n(triTarget)} triangles is above the ${n(model.faces?.max ?? from)} that ${modelName.en} offers with standard geometry; Ultra geometry is used (up to ${n(tier.max)}, at a higher cost).`,
          `目標の ${n(triTarget)} 三角ポリゴンが ${modelName.ja} の標準ジオメトリの上限 ${n(model.faces?.max ?? from)} を超えているため、「超高精細」に変更しました（上限 ${n(tier.max)}、消費クレジットが増えます）。`
        )
      )
    }
  }

  const sculptTier: DetailTier | null =
    tier === null &&
    resolved.geometry === 'detailed' &&
    route === 'high_detail' &&
    !(wantQuad && has(model, 'quad')) &&
    has(model, 'geometry_detailed') &&
    model.facesDetailedMax !== null
      ? { model, geometryQuality: 'detailed', max: model.facesDetailedMax }
      : null
  if (sculptTier !== null) {
    notes.push(
      note(
        'geometry_detailed_requested',
        'info',
        `展示级预设：已选择「超清」几何精度（${modelName.zh}，消耗更多积分，生成更慢）。`,
        `Showcase preset: Ultra geometry is selected (${modelName.en}; more credits, slower generation).`,
        `展示用プリセット：「超高精細」ジオメトリを選択しました（${modelName.ja}。消費クレジットが増え、生成に時間がかかります）。`
      )
    )
  }
  const detail = tier ?? sculptTier

  let previousOp: CloudOp = op
  const follows = (source: SourceCaps, after: CloudOp = previousOp): boolean => source.task && source.taskOps.includes(after)
  const plan = (spec: ChainOpSpec): void => {
    chain.push(spec)
    previousOp = spec.op
  }

  // topology and face target
  const quadAtGeneration = wantQuad && has(model, 'quad')
  const partsAtGeneration = resolved.parts && has(model, 'parts')
  const standardRange = faceRange({ model, route }, quadAtGeneration)
  const range: IntRange | null = detail !== null && standardRange !== null ? { min: standardRange.min, max: detail.max } : standardRange
  const wanted = quadAtGeneration ? quadFaces : resolved.platform === 'showcase' ? Math.max(triTarget, resolved.tris.max) : triTarget
  const unitZh = quadAtGeneration ? '四边面' : '三角面'
  const unitEn = quadAtGeneration ? 'quads' : 'triangles'
  let targetFaces: number | null = null
  let cannotHit = false
  if (range === null) {
    cannotHit = true
    notes.push(
      note(
        'faces_not_controllable',
        'info',
        `${modelName.zh} 不支持指定面数，实际面数由服务商决定。`,
        `${modelName.en} takes no face count; the provider decides the density.`,
        `${modelName.ja} はポリゴン数を指定できません。実際のポリゴン数はプロバイダーが決めます。`
      )
    )
  } else {
    targetFaces = Math.round(clamp(wanted, range.min, range.max))
    if (targetFaces > wanted) {
      cannotHit = true
      notes.push(
        note(
          'faces_raised_to_minimum',
          'info',
          `${modelName.zh} 最少 ${range.min.toLocaleString('en-US')} ${unitZh}，高于目标 ${wanted.toLocaleString('en-US')}。`,
          `${modelName.en} cannot go below ${range.min.toLocaleString('en-US')} ${unitEn}; the target is ${wanted.toLocaleString('en-US')}.`,
          `${modelName.ja} の最小ポリゴン数は ${range.min.toLocaleString('en-US')} で、目標の ${wanted.toLocaleString('en-US')} を上回っています。`
        )
      )
    } else if (targetFaces < wanted) {
      notes.push(
        note(
          'faces_lowered_to_maximum',
          'warn',
          `${modelName.zh} 最多 ${range.max.toLocaleString('en-US')} ${unitZh}，低于目标 ${wanted.toLocaleString('en-US')}，细节将少于预设。`,
          `${modelName.en} offers at most ${range.max.toLocaleString('en-US')} ${unitEn}, below the target of ${wanted.toLocaleString('en-US')}; expect less detail than the preset asks for.`,
          `${modelName.ja} の最大ポリゴン数は ${range.max.toLocaleString('en-US')} で、目標の ${wanted.toLocaleString('en-US')} を下回っているため、ディテールはプリセットより少なくなります。`
        )
      )
    }
    if (partsAtGeneration && targetFaces < SEGMENTED_GENERATION_MIN_FACES && range.max >= SEGMENTED_GENERATION_MIN_FACES) {
      targetFaces = SEGMENTED_GENERATION_MIN_FACES
      cannotHit = true
      notes.push(
        note(
          'parts_faces_raised',
          'info',
          `分部件生成至少需要 ${SEGMENTED_GENERATION_MIN_FACES.toLocaleString('en-US')} ${unitZh}，高于目标 ${wanted.toLocaleString('en-US')}。`,
          `Segmented generation needs at least ${SEGMENTED_GENERATION_MIN_FACES.toLocaleString('en-US')} ${unitEn}; the target is ${wanted.toLocaleString('en-US')}.`,
          `パーツ分け生成に必要なポリゴン数は ${SEGMENTED_GENERATION_MIN_FACES.toLocaleString('en-US')} 以上で、目標の ${wanted.toLocaleString('en-US')} を上回っています。`
        )
      )
    }
  }

  // parts
  if (resolved.parts && !partsAtGeneration) {
    const segment = opCaps.segment
    if (catalog.ops.includes('segment') && segment !== undefined && follows(segment.source)) {
      plan({ op: 'segment', granularity: null, model: defaultOption(segment.models), extra: {} })
      notes.push(
        note(
          'parts_via_segment',
          'info',
          `${modelName.zh} 不支持直接分部件生成，已在生成后追加「分割」步骤。`,
          `${modelName.en} cannot generate parts directly; a segmentation step was added after generation.`,
          `${modelName.ja} は直接パーツ分け生成できないため、生成後に「分割」ステップを追加しました。`
        )
      )
    } else {
      notes.push(
        note(
          'parts_unsupported',
          'warn',
          `${catalog.label.zh} 不支持分部件，模型将为一个整体（车轮、门等需自行拆分）。`,
          `${catalog.label.en} cannot generate separate parts: the model will be one piece, so split wheels, doors and the like yourself.`,
          `${catalog.label.ja} はパーツ分けに対応していないため、モデルは一体になります（車輪やドアなどは自分で分けてください）。`
        )
      )
    }
  }

  const wantPbr = resolved.texture.pbr
  // segmented generation comes untextured, texturing follows as its own op
  let textureAtGeneration = has(model, 'texture') && !partsAtGeneration
  let pbrAtGeneration = textureAtGeneration && wantPbr && has(model, 'pbr')
  let texturedInTheEnd = textureAtGeneration

  // quads: at generation, through a follow-up op, or none
  let quadVia: 'generation' | 'remesh' | 'convert' | null = quadAtGeneration ? 'generation' : null
  const convertCaps = opCaps.convert
  const textureCaps = opCaps.texture
  const textureCanFollow = (after: CloudOp): boolean =>
    textureCaps !== undefined && catalog.ops.includes('texture') && follows(textureCaps.source, after)
  if (wantQuad && !quadAtGeneration) {
    const remesh = opCaps.remesh
    const remeshMode =
      remesh !== undefined && remesh.quad && catalog.ops.includes('remesh') && follows(remesh.source)
        ? (remesh.modes.find((m) => m.mode === 'retopology' && m.facesQuad !== null) ?? remesh.modes.find((m) => m.facesQuad !== null))
        : undefined
    // a remeshed model has new UVs: texture it again unless the op bakes the texture across
    const textureLost = remeshMode !== undefined && !(textureAtGeneration && remeshMode.bakeTextures) && !textureCanFollow('remesh')
    if (remeshMode !== undefined && remeshMode.facesQuad !== null && !textureLost) {
      plan({
        op: 'remesh',
        mode: remeshMode.mode,
        targetFaces: Math.round(clamp(quadFaces, remeshMode.facesQuad.min, remeshMode.facesQuad.max)),
        topology: 'quad',
        bakeTextures: textureAtGeneration && remeshMode.bakeTextures,
        extra: {}
      })
      if (textureAtGeneration && !remeshMode.bakeTextures) {
        textureAtGeneration = false
        pbrAtGeneration = false
        texturedInTheEnd = false
      }
      quadVia = 'remesh'
      notes.push(
        note(
          'quad_via_remesh',
          'info',
          `${modelName.zh} 不支持直接输出四边面，已追加「重拓扑」步骤。`,
          `${modelName.en} cannot output quads directly; a remesh step was added.`,
          `${modelName.ja} は直接四角ポリゴンを出力できないため、「リトポロジー」ステップを追加しました。`
        )
      )
    } else if (
      convertCaps !== undefined &&
      catalog.ops.includes('convert') &&
      convertCaps.options.includes('quad') &&
      convertCaps.quadFormats[0] !== undefined
    ) {
      quadVia = 'convert'
    } else if (textureLost) {
      notes.push(
        note(
          'quad_unsupported',
          'warn',
          `${catalog.label.zh} 重拓扑为四边面后无法再贴图，为保留贴图将使用三角面（变形质量可能下降）。`,
          `${catalog.label.en} cannot texture a mesh after a quad remesh, so triangles are used to keep the texture (deformation quality may suffer).`,
          `${catalog.label.ja} は四角ポリゴンへのリトポロジー後にテクスチャを付けられません。テクスチャを残すため三角ポリゴンを使います（変形の品質が下がる場合があります）。`
        )
      )
    } else {
      notes.push(quadUnsupported(catalog))
    }
  }

  // texture through a follow-up op
  if (!textureAtGeneration) {
    if (textureCaps !== undefined && textureCanFollow(previousOp)) {
      plan({
        op: 'texture',
        prompt: { kind: 'original' },
        model: defaultOption(textureCaps.models),
        pbr: wantPbr && textureCaps.pbr,
        textureQuality: textureQualityFor(resolved.texture.px, (q) => textureCaps.qualities.includes(q)),
        seed: null,
        partNames: null,
        extra: {}
      })
      texturedInTheEnd = true
      notes.push(
        note(
          'texture_via_chain',
          'info',
          partsAtGeneration ? '分部件生成不带贴图，已追加「贴图」步骤。' : `${modelName.zh} 生成时不带贴图，已追加「贴图」步骤。`,
          partsAtGeneration
            ? 'Segmented generation comes untextured; a texturing step was added.'
            : `${modelName.en} generates no texture; a texturing step was added.`,
          partsAtGeneration ? 'パーツ分け生成ではテクスチャが付かないため、「テクスチャ」ステップを追加しました。' : `${modelName.ja} の生成ではテクスチャが付かないため、「テクスチャ」ステップを追加しました。`
        )
      )
      if (wantPbr && !textureCaps.pbr) {
        notes.push(note('pbr_unsupported', 'warn', '贴图步骤不支持 PBR，仅生成基础色。', 'The texturing step has no PBR output, so only the base color is generated.', 'テクスチャのステップは PBR に対応していないため、ベースカラーのみになります。'))
      }
    } else {
      notes.push(
        note(
          'texture_unsupported',
          'warn',
          '该组合无法在云端生成贴图，结果为白模。请在生成后使用「贴图」模块。',
          'This combination cannot be textured in the cloud, so the result is untextured. Use the “Texture” module afterwards.',
          'この組み合わせではクラウドでテクスチャを生成できないため、結果はクレイになります。生成後に「テクスチャ」モジュールを使ってください。'
        )
      )
    }
  } else if (wantPbr && !pbrAtGeneration) {
    notes.push(
      note(
        'pbr_unsupported',
        'warn',
        `${modelName.zh} 不支持 PBR，仅生成基础色贴图。`,
        `${modelName.en} has no PBR output, so only a base color texture is generated.`,
        `${modelName.ja} は PBR に対応していないため、ベースカラーのテクスチャのみになります。`
      )
    )
  }

  // remaining generation switches
  let pose = resolved.rig.pose
  if (pose !== null && !has(model, 'pose')) {
    pose = null
    notes.push(
      note(
        'pose_unsupported',
        'info',
        `${modelName.zh} 不支持指定姿势，请先将参考图转为 A / T 姿势再绑骨。`,
        `${modelName.en} has no pose control: change the reference to an A / T pose before rigging.`,
        `${modelName.ja} はポーズの指定に対応していません。リギングの前に、参考画像を A / T-pose にしてください。`
      )
    )
  }

  let autoSize = resolved.scale.source === 'provider_auto'
  if (autoSize && !has(model, 'auto_size')) {
    autoSize = false
    notes.push(
      note(
        'auto_size_unsupported',
        'warn',
        `${modelName.zh} 不支持真实尺寸估算，请手动填写尺寸。`,
        `${modelName.en} cannot estimate a real-world size; enter the size yourself.`,
        `${modelName.ja} は実寸サイズの推定に対応していません。サイズは手動で入力してください。`
      )
    )
  }

  let delight: boolean | null = null
  if (textureAtGeneration) {
    if (has(model, 'delight')) delight = resolved.texture.delight
    else if (resolved.texture.delight) {
      notes.push(
        note(
          'delight_unsupported',
          'info',
          `${modelName.zh} 不支持去除光照，参考图中的光影可能烘焙到贴图中。`,
          `${modelName.en} cannot remove lighting: light and shadow in the reference may be baked into the texture.`,
          `${modelName.ja} はライティングを除去できません。参考画像の光と影がテクスチャに焼き込まれる場合があります。`
        )
      )
    }
  }

  const painted = resolved.style === 'stylized' || resolved.style === 'anime_toon'
  const enhanceInput = op !== 'text_to_3d' && has(model, 'enhance_input') && painted ? false : null

  const params: GenerationParams = {
    ...model.defaults,
    model: model.id,
    texture: textureAtGeneration,
    pbr: pbrAtGeneration,
    textureQuality: textureAtGeneration
      ? textureQualityFor(resolved.texture.px, (q) => TIER_FEATURE[q] === null || has(model, TIER_FEATURE[q]))
      : 'standard',
    // `detailed` is the sculpt-grade mode and excludes the low-poly path
    geometryQuality: detail?.geometryQuality ?? 'standard',
    targetFaces,
    topology: quadAtGeneration ? 'quad' : 'triangle',
    lowPoly: route === 'low_poly_mode' ? true : route === 'low_poly_model' ? model.defaults.lowPoly : false,
    parts: partsAtGeneration,
    pose,
    autoSize,
    delight,
    enhanceInput,
    seed: null,
    textureSeed: null,
    alsoFormats: [],
    extra: extraFor(catalog, op, model, resolved)
  }

  // multi-view slots
  if (input.mode === 'multiview' && catalog.multiview !== null && input.views.length > 0) {
    const mv = catalog.multiview
    const missing = mv.required.filter((slot) => !input.views.includes(slot))
    if (missing.length > 0) {
      notes.push(
        note(
          'multiview_required_missing',
          'warn',
          `缺少必需的视图：${missing.map((slot) => viewSlotName(slot).zh).join('、')}。`,
          `Required views are missing: ${missing.map((slot) => viewSlotName(slot).en).join(', ')}.`,
          `必要なビューが不足しています：${missing.map((slot) => viewSlotName(slot).ja).join('、')}。`
        )
      )
    }
    if (mv.views.length > 0) {
      const allowed = new Set([...mv.views, ...(mv.modelViews[model.id] ?? [])])
      const extra = input.views.filter((slot) => !allowed.has(slot))
      if (extra.length > 0) {
        notes.push(
          note(
            'multiview_view_unsupported',
            'warn',
            `${modelName.zh} 不接受这些视图：${extra.map((slot) => viewSlotName(slot).zh).join('、')}。`,
            `${modelName.en} does not take these views: ${extra.map((slot) => viewSlotName(slot).en).join(', ')}.`,
            `${modelName.ja} は次のビューに対応していません：${extra.map((slot) => viewSlotName(slot).ja).join('、')}。`
          )
        )
      }
    }
    if (input.views.length < mv.min || input.views.length > mv.max) {
      notes.push(
        note(
          'multiview_count',
          'warn',
          `该服务商需要 ${mv.min}–${mv.max} 个视图，当前 ${input.views.length} 个。`,
          `This provider takes ${mv.min}–${mv.max} views; ${input.views.length} given.`,
          `このプロバイダーには ${mv.min}–${mv.max} 枚のビューが必要で、現在は ${input.views.length} 枚です。`
        )
      )
    }
  }

  // rig
  let rigged = false
  if (resolved.rig.apply) {
    const rig = opCaps.rig
    if (rig === undefined || !catalog.ops.includes('rig')) {
      notes.push(
        note(
          'rig_unsupported',
          'warn',
          `${catalog.label.zh} 不支持自动绑骨，结果为静态模型。`,
          `${catalog.label.en} has no auto-rig: the result is a static model.`,
          `${catalog.label.ja} は自動リギングに対応していないため、結果は静的なモデルになります。`
        )
      )
    } else {
      const humanoid = resolved.rig.kind === 'humanoid'
      const named: RigType | null = humanoid ? 'biped' : resolved.assetType === 'creature_quadruped' ? 'quadruped' : null
      const rigType: RigType | 'auto' | null = named !== null && rig.rigTypes.includes(named) ? named : rig.autoDetect ? 'auto' : null
      if (rigType === null) {
        notes.push(
          note(
            'rig_type_unsupported',
            'warn',
            humanoid ? `${catalog.label.zh} 不支持人形骨骼。` : `${catalog.label.zh} 仅支持人形骨骼，四足 / 非人形生物请更换服务商。`,
            humanoid
              ? `${catalog.label.en} cannot rig bipeds.`
              : `${catalog.label.en} rigs humanoids only; use another provider for quadrupeds and other creatures.`,
            humanoid ? `${catalog.label.ja} は人型ボーンに対応していません。` : `${catalog.label.ja} が対応しているのは人型ボーンのみです。四足や非人型の生き物には、別のプロバイダーを使ってください。`
          )
        )
      } else if (!follows(rig.source)) {
        notes.push(
          note(
            'rig_unsupported',
            'warn',
            `${catalog.label.zh} 的绑骨步骤无法衔接前面的云端步骤，结果为静态模型，可在生成后单独绑骨。`,
            `${catalog.label.en} cannot rig the result of the cloud step before it, so the result is a static model. Rig it separately after generation.`,
            `${catalog.label.ja} のリギングは前のクラウドステップの結果に使えないため、結果は静的なモデルになります。生成後に個別にリギングできます。`
          )
        )
      } else {
        // Skeletons are listed in order of preference. Tripo's animation presets need its own bone names, and its
        // FBX rig has no texture.
        const choice = defaultRigChoice(rig)
        plan({
          op: 'rig',
          rigType,
          skeleton: choice.skeleton,
          outFormat: choice.outFormat,
          heightMeters: resolved.scale.axis === 'height' && resolved.scale.source !== 'provider_auto' ? resolved.scale.meters : null,
          model: choice.model,
          extra: {}
        })
        rigged = true
        if (rig.requiresTextured && !texturedInTheEnd) {
          notes.push(
            note('rig_requires_texture', 'warn', '该服务商仅支持为带贴图的模型绑骨。', 'This provider rigs textured models only.', 'このプロバイダーでリギングできるのは、テクスチャ付きのモデルのみです。')
          )
        }
        if (rig.maxFaces !== null && triTarget > rig.maxFaces) {
          notes.push(
            note(
              'rig_face_limit',
              'warn',
              `绑骨输入最多 ${rig.maxFaces.toLocaleString('en-US')} 面，目标为 ${triTarget.toLocaleString('en-US')} 面。`,
              `Rigging accepts at most ${rig.maxFaces.toLocaleString('en-US')} faces; the target is ${triTarget.toLocaleString('en-US')}.`,
              `リギングできるのは最大 ${rig.maxFaces.toLocaleString('en-US')} ポリゴンで、目標は ${triTarget.toLocaleString('en-US')} ポリゴンです。`
            )
          )
        }
      }
    }
  }

  // quad through conversion (last step)
  if (quadVia === 'convert' && convertCaps !== undefined) {
    const format = convertCaps.quadFormats[0]
    if (format === undefined || !follows(convertCaps.source)) {
      quadVia = null
      notes.push(quadUnsupported(catalog))
    } else {
      const can = (o: (typeof convertCaps.options)[number]): boolean => convertCaps.options.includes(o)
      plan({
        op: 'convert',
        format,
        quad: true,
        targetFaces: can('targetFaces') ? quadFaces : null,
        textureSize:
          can('textureSize') && texturedInTheEnd
            ? Math.min(resolved.texture.px, convertCaps.textureSizeMax ?? resolved.texture.px)
            : null,
        textureFormat: convertCaps.textureFormats.includes('png') ? 'png' : null,
        pivotToBottomCenter: false,
        flattenBottom: false,
        scaleFactor: 1,
        forwardAxis: null,
        withAnimation: rigged && can('withAnimation'),
        animateInPlace: false,
        packUv: false,
        bake: false,
        extra: {}
      })
      notes.push(
        note(
          'quad_via_convert',
          'info',
          `${modelName.zh} 不支持直接输出四边面，已追加「格式转换」步骤（输出 ${format.toUpperCase()}）。`,
          `${modelName.en} cannot output quads directly; a conversion step was added (output ${format.toUpperCase()}).`,
          `${modelName.ja} は直接四角ポリゴンを出力できないため、「形式変換」ステップを追加しました（出力は ${format.toUpperCase()}）。`
        )
      )
    }
  }

  // the local step can decimate static triangle GLBs only
  if (cannotHit && quadVia === 'generation') notes.push(overshootNote('quad', triTarget))
  else if (cannotHit && quadVia === null) notes.push(overshootNote(rigged ? 'rigged' : 'local', triTarget))

  return { route, mapping: { provider, op, supported: true, params, chain, notes } }
}

export function overshootNote(kind: 'local' | 'quad' | 'rigged', triTarget: number): MappingNote {
  switch (kind) {
    case 'local':
      return note('local_decimation', 'info', `将在本地减面到 ${triTarget.toLocaleString('en-US')} 三角面。`, `The mesh will be decimated locally to ${triTarget.toLocaleString('en-US')} triangles.`, `ローカルで ${triTarget.toLocaleString('en-US')} 三角ポリゴンまで削減します。`)
    case 'quad':
      return note(
        'quad_not_decimated_locally',
        'warn',
        `四边面结果不支持本地减面，实际面数可能高于预算（目标 ${triTarget.toLocaleString('en-US')} 三角面）。`,
        `Quad results cannot be decimated locally: the mesh may exceed the budget of ${triTarget.toLocaleString('en-US')} triangles.`,
        `四角ポリゴンの結果はローカルではポリゴン削減できません。実際のポリゴン数が予算（目標 ${triTarget.toLocaleString('en-US')} 三角ポリゴン）を超える場合があります。`
      )
    case 'rigged':
      return note(
        'rigged_not_decimated_locally',
        'warn',
        `已绑骨的模型不支持本地减面，实际面数可能高于预算（目标 ${triTarget.toLocaleString('en-US')} 三角面）。`,
        `A rigged model cannot be decimated locally: the mesh may exceed the budget of ${triTarget.toLocaleString('en-US')} triangles.`,
        `リギング済みのモデルはローカルではポリゴン削減できません。実際のポリゴン数が予算（目標 ${triTarget.toLocaleString('en-US')} 三角ポリゴン）を超える場合があります。`
      )
  }
}

function quadUnsupported(catalog: Model3dProviderCatalog): MappingNote {
  return note(
    'quad_unsupported',
    'warn',
    `${catalog.label.zh} 无法输出四边面，将使用三角面（变形质量可能下降）。`,
    `${catalog.label.en} cannot output quads; triangles will be used (deformation quality may suffer).`,
    `${catalog.label.ja} は四角ポリゴンを出力できないため、三角ポリゴンを使います（変形の品質が下がる場合があります）。`
  )
}
