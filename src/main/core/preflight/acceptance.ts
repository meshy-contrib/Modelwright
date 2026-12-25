// Grades a version against a preset. `manual` = not measured, `skipped` = does not apply or no input.
// Grade: D = a row fails, C = a row warns or nothing is measured yet, B = auto-fixed rows, A = the rest.
// Gate C (Unity) is judged from the delivery receipt and does not count for the grade.

import { text } from '@shared/common'
import type { Bounds3, LocalizedText, Vec3 } from '@shared/common'
import { ACCEPTANCE_RULES, ACCEPTANCE_STATS_RULES, ACCEPTANCE_THRESHOLDS, QUALITY_ISSUE_RULE } from '@shared/data/checklists'
import type { AcceptanceRuleRow } from '@shared/data/checklists'
import type { AssetVersion, Grade, MeshStats, QualityIssue, QualityReport } from '@shared/domain/asset'
import { geometryRecipeOf } from '@shared/domain/asset'
import type { Delivery, DeliveryColliderKind, DeliveryExpectation, DeliveryInspection } from '@shared/domain/engine'
import type { ColliderMode, PipelineManifest, PostProcessOverrides } from '@shared/domain/postprocess'
import { COLLIDER_NODE_PREFIX, LOD_MIN_TRIANGLES, MESH_COLLIDER_NODE_PREFIX, PIPELINE_MANIFEST_SCHEMA, SIMPLIFY_ERROR_STEPS } from '@shared/domain/postprocess'
import type { AcceptanceCheck, AcceptanceGate, AcceptanceReport, AcceptanceRuleId, AcceptanceStatus, AcceptanceUnity } from '@shared/domain/preflight'
import type { PivotRule, ResolvedPreset, ScaleAxis } from '@shared/domain/preset'
import { colliderRequestFor } from '../presets/postprocess'
import { fitWithinCap } from '@shared/mesh/textureFit'
import { floorPow2, isPow2 } from '../presets/resolve'
import { count, fmt, joinTexts } from './rows'
import type { AcceptanceInput } from './types'

interface Outcome {
  /** `problem` becomes fail / warn / pass by the row's severity. */
  status: AcceptanceStatus | 'problem'
  detail?: LocalizedText | null
  value?: number | string | null
  limit?: number | string | null
  autoFix?: AcceptanceCheck['autoFix']
  fixed?: boolean
  waitsFor?: 'delivery'
}

interface UnityFacts {
  state: AcceptanceUnity['state']
  delivery: Delivery | null
  expected: DeliveryExpectation | null
  inspection: DeliveryInspection | null
  /** Metres, null = not reported. */
  measuredSize: Vec3 | null
  materialsBuilt: number | null
}

interface Targets {
  tris: { target: number; max: number } | null
  explicitTris: number | null
  budgetAttempt: BudgetAttempt | null
  texturePx: number | null
  /** Size typed by the user (metres along `axis`), null = the preset's. */
  explicitSize: { axis: ScaleAxis; meters: number } | null
  colliderMode: ColliderMode | null
  explicitPivot: boolean
}

interface Ctx {
  version: AssetVersion
  stats: MeshStats | null
  quality: QualityReport | null
  pipeline: PipelineManifest | null
  preset: ResolvedPreset | null
  /** Preset for the mesh size: `preset`, or the one assumed for an import. */
  budget: ResolvedPreset | null
  targets: Targets
  canReprocess: boolean
  /** Size, pivot, grid and LOD rows apply (post-processed version or GLB). */
  local: boolean
  hasSkin: boolean
  rigSkipped: boolean
  textured: boolean
  bounds: Bounds3 | null
  size: Vec3 | null
  unity: UnityFacts
}

const FIXED_NOTE: LocalizedText = { zh: '已在本地后处理中自动修复', en: 'Fixed automatically by local post-processing', ja: 'ローカル後処理で自動的に修復済みです' }
const NOT_LOCAL: Outcome = {
  status: 'skipped',
  detail: {
    zh: 'FBX / OBJ 模型不进行本地后处理，尺寸与轴心在导入 Unity 时设置',
    en: 'FBX / OBJ models are not post-processed locally; size and pivot are applied on import into Unity',
    ja: 'FBX / OBJ モデルはローカル後処理の対象外です。サイズとピボットは Unity へのインポート時に設定されます'
  }
}
const NOT_MEASURED: LocalizedText = {
  zh: '尚未测量，评级为暂定',
  en: 'Not measured yet, so the grade is provisional',
  ja: '未測定のため、評価は暫定です'
}

interface BudgetAttempt {
  /** 形变容差 of the run, share of the model's extent. */
  errorBound: number
}

/** Set when the version's run already decimated towards `judged` and stopped at its tolerance. */
function budgetAttemptOf(version: AssetVersion, stats: MeshStats | null, judged: { target: number; max: number } | null): BudgetAttempt | null {
  const recipe = geometryRecipeOf(version.recipe)
  const pipeline = version.pipeline
  // wrapper runs (skinned models) remove no triangles
  if (judged === null || recipe.kind !== 'postprocess' || pipeline === null || !pipeline.transform.baked) return null
  const outcome = pipeline.budget
  if (outcome === null) return null
  if (outcome !== undefined) {
    return outcome.before > outcome.max && outcome.target <= judged.target ? { errorBound: outcome.errorBound } : null
  }
  // older manifests lack the outcome: a result above the run's maximum stopped at its tolerance
  const ran = recipe.options.triangleBudget
  if (ran === null || stats === null || stats.triangles <= ran.max || ran.target > judged.target) return null
  return { errorBound: recipe.options.simplifyError }
}

function targetsOf(version: AssetVersion, stats: MeshStats | null, preset: ResolvedPreset | null, budget: ResolvedPreset | null): Targets {
  const recipe = geometryRecipeOf(version.recipe)
  const chosen = recipe.kind === 'postprocess' ? recipe.overrides : null
  const triangleTarget = chosen?.triangleTarget ?? null
  const rule = preset?.local.collider ?? null
  const tris = triangleTarget !== null ? { target: triangleTarget, max: triangleTarget } : budget !== null ? { target: budget.tris.target, max: budget.tris.max } : null
  return {
    tris,
    explicitTris: triangleTarget,
    budgetAttempt: budgetAttemptOf(version, stats, tris),
    texturePx: chosen?.textureMaxSize ?? preset?.texture.px ?? null,
    explicitSize:
      chosen !== null && chosen.sizeMeters !== null ? { axis: preset?.scale.axis ?? 'longest', meters: chosen.sizeMeters } : null,
    colliderMode: chosen?.colliderMode ?? (rule !== null ? colliderRequestFor(rule, preset?.local.colliderMaxTris ?? 1000).mode : null),
    explicitPivot: recipe.kind === 'postprocess' && recipe.options.normalize.pivotPoint !== null
  }
}

function fix(canReprocess: boolean, zh: string, en: string, ja: string, overrides: Partial<PostProcessOverrides>): AcceptanceCheck['autoFix'] {
  return canReprocess ? { label: { zh, en, ja }, overrides } : null
}

function issuesOf(ctx: Ctx, id: AcceptanceRuleId): { open: QualityIssue[]; fixed: boolean } {
  const all = (ctx.quality?.issues ?? []).filter((i) => QUALITY_ISSUE_RULE[i.code] === id)
  return { open: all.filter((i) => !i.fixed), fixed: all.some((i) => i.fixed) }
}

function sizeOf(bounds: Bounds3): Vec3 {
  return [bounds.max[0] - bounds.min[0], bounds.max[1] - bounds.min[1], bounds.max[2] - bounds.min[2]]
}

function diagonal(size: Vec3): number {
  return Math.hypot(size[0], size[1], size[2])
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000
}

/** 0.02 -> "2%", 0.005 -> "0.5%" */
function tolerance(share: number): string {
  return `${Number((share * 100).toFixed(2))}%`
}

const TO_REMESH = text('请改用云端「重拓扑」减面', 'use a cloud remesh to reduce it', 'クラウドの「リトポロジー」でポリゴンを削減してください')

function pivotPoint(rule: PivotRule, b: Bounds3): Vec3 | null {
  const cx = (b.min[0] + b.max[0]) / 2
  const cy = (b.min[1] + b.max[1]) / 2
  const cz = (b.min[2] + b.max[2]) / 2
  switch (rule) {
    case 'bottom-center':
      return [cx, b.min[1], cz]
    case 'center':
      return [cx, cy, cz]
    case 'grid-corner':
      return [b.max[0], b.min[1], b.min[2]]
    case 'grip':
    case 'keep-origin':
      return null
  }
}

function pivotTolerance(size: Vec3): number {
  return Math.max(ACCEPTANCE_THRESHOLDS.pivotToleranceMinMeters, diagonal(size) * ACCEPTANCE_THRESHOLDS.pivotToleranceShare)
}

function topologyRow(ctx: Ctx, id: AcceptanceRuleId, value: number | null): Outcome {
  if (ctx.quality === null) return { status: 'skipped' }
  const { open, fixed } = issuesOf(ctx, id)
  if (open.length > 0) {
    return {
      status: 'problem',
      detail: joinTexts(open.map((i) => i.message)),
      value: value ?? open[0]?.value ?? null,
      autoFix: open.some((i) => i.autoFixable) ? fix(ctx.canReprocess, '本地清理并修复', 'Clean and repair locally', 'ローカルでクリーンアップして修復', {}) : null
    }
  }
  return { status: 'pass', value, fixed }
}

type Evaluate = (ctx: Ctx) => Outcome

const MANUAL: Evaluate = () => ({ status: 'manual' })

// gate C: inside Unity

/** QG-U-02: allowed float noise of the prefab root (metres, degrees, factor). */
const ROOT_POSITION_EPSILON = 0.0005
const ROOT_ROTATION_EPSILON = 0.01
const ROOT_SCALE_EPSILON = 0.0005
/** QG-U-03: allowed difference for a GLB, share of the longest side. */
const UNITY_BOUNDS_TOLERANCE = 0.05
/** Lower limit of that tolerance, metres. */
const UNITY_BOUNDS_FLOOR_METERS = 0.001
/** QG-U-03: for FBX / OBJ, where the plugin's `fitToBounds` acts beyond ×1.5. */
const UNITY_FIT_BAND = 1.5
/** QG-U-03: skinned meshes are measured in the bind pose without their bones. */
const UNITY_RIGGED_BAND = 10
/** `skinStretch` of a skin torn in the rest pose (Tripo measures 1.03, a broken Hunyuan file 1.7). */
const SKIN_STRETCH_TORN = 1.3

const COLLIDER_NAME: Record<DeliveryColliderKind, LocalizedText> = {
  box: text('Box', 'Box', 'Box'),
  sphere: text('Sphere', 'Sphere', 'Sphere'),
  capsule: text('Capsule', 'Capsule', 'Capsule'),
  mesh: text('Mesh', 'Mesh', 'メッシュ'),
  convex: text('凸包 Mesh', 'convex Mesh', '凸包メッシュ'),
  other: text('其他', 'other', 'その他')
}

/** Warning codes that end the wait for a receipt. */
const WAIT_ENDED: ReadonlySet<string> = new Set(['import_unconfirmed', 'editor_quit', 'editor_disconnected', 'wait_stopped', 'app_exited'])

function awaitsUnity(delivery: Delivery): boolean {
  if (delivery.status === 'notified' || delivery.status === 'deferred') return true
  return delivery.status === 'written' && delivery.serviceLevel === 'B' && !delivery.warnings.some((warning) => warning.code !== undefined && WAIT_ENDED.has(warning.code))
}

const IN_PROJECT: ReadonlySet<Delivery['status']> = new Set<Delivery['status']>(['written', 'notified', 'deferred', 'imported'])

/** Latest acknowledged import, else the latest delivery without a pending receipt, else one on its way. */
function unityFactsOf(all: readonly Delivery[]): UnityFacts {
  const deliveries = all.filter((delivery) => IN_PROJECT.has(delivery.status))
  let receipt: Delivery | null = null
  for (const delivery of deliveries) {
    if (delivery.ack === null || delivery.status !== 'imported') continue
    if (receipt === null || receipt.ack === null || delivery.ack.at > receipt.ack.at) receipt = delivery
  }
  if (receipt !== null && receipt.ack !== null) {
    return {
      state: 'receipt',
      delivery: receipt,
      expected: receipt.expected ?? null,
      inspection: receipt.ack.inspection ?? null,
      measuredSize: receipt.ack.measuredSize,
      materialsBuilt: receipt.ack.materials
    }
  }
  const newest = (of: readonly Delivery[]): Delivery | null => of.reduce<Delivery | null>((best, d) => (best === null || d.updatedAt > best.updatedAt ? d : best), null)
  const settled = newest(deliveries.filter((delivery) => !awaitsUnity(delivery)))
  const about = settled ?? newest(deliveries)
  const state: UnityFacts['state'] = settled !== null ? 'delivered' : about !== null ? 'importing' : 'not_delivered'
  return { state, delivery: about, expected: about?.expected ?? null, inspection: null, measuredSize: null, materialsBuilt: null }
}

/** Waits until the version is delivered. `judge` returning null = `manual`. */
function unityRow(ctx: Ctx, judge: (facts: UnityFacts) => Outcome | null): Outcome {
  if (ctx.unity.state === 'not_delivered' || ctx.unity.state === 'importing') return { status: 'skipped', waitsFor: 'delivery' }
  return judge(ctx.unity) ?? { status: 'manual' }
}

function vector(v: Vec3): string {
  return v.map((n) => fmt(round3(n))).join(', ')
}

function dimensions(v: Vec3): string {
  return v.map((n) => fmt(round3(n))).join(' × ')
}

function counted(n: number, singular: string, plural = `${singular}s`): string {
  return `${count(n)} ${n === 1 ? singular : plural}`
}

function turned(degrees: number): number {
  const rest = ((degrees % 360) + 360) % 360
  return Math.min(rest, 360 - rest)
}

function bytesText(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'] as const
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  const digits = unit === 0 || value >= 100 ? 0 : value >= 10 ? 1 : 2
  return `${value.toLocaleString('en-US', { maximumFractionDigits: digits })} ${units[unit] ?? 'B'}`
}

const UNITY_ROWS = {
  materials: (ctx: Ctx): Outcome =>
    unityRow(ctx, ({ inspection, expected, materialsBuilt }) => {
      if (inspection === null) return null
      const problems: LocalizedText[] = []
      if (inspection.emptySlots > 0) {
        const one = inspection.emptySlots === 1
        problems.push(
          text(
            `有 ${count(inspection.emptySlots)} 个材质槽没有材质，在 Unity 中显示为洋红色`,
            `${counted(inspection.emptySlots, 'material slot')} ${one ? 'has' : 'have'} no material: Unity draws ${one ? 'it' : 'them'} magenta`,
            `${count(inspection.emptySlots)} 個のマテリアルスロットにマテリアルがなく、Unity ではマゼンタで表示されます`
          )
        )
      }
      const broken = inspection.brokenMaterials
      if (broken.length > 0) {
        problems.push(
          text(
            `有 ${count(broken.length)} 个材质的着色器在此项目中不可用，在 Unity 中显示为洋红色：${broken.join('、')}`,
            `The shader of ${counted(broken.length, 'material')} does not work in this project, so Unity draws ${broken.length === 1 ? 'it' : 'them'} magenta: ${broken.join(', ')}`,
            `${count(broken.length)} 個のマテリアルのシェーダーがこのプロジェクトで使えないため、Unity ではマゼンタで表示されます：${broken.join('、')}`
          )
        )
      }
      const listed = expected?.materials ?? 0
      if (listed > 0 && materialsBuilt !== null && materialsBuilt < listed) {
        problems.push(
          text(
            `模型有 ${count(listed)} 个材质，Unity 中仅生成 ${count(materialsBuilt)} 个`,
            `The model has ${counted(listed, 'material')}; only ${count(materialsBuilt)} ${materialsBuilt === 1 ? 'was' : 'were'} created in Unity`,
            `モデルには ${count(listed)} 個のマテリアルがありますが、Unity で作成されたのは ${count(materialsBuilt)} 個だけです`
          )
        )
      }
      if (problems.length > 0) return { status: 'problem', detail: joinTexts(problems), value: inspection.emptySlots + broken.length, limit: 0 }
      if (inspection.materialSlots === 0) return null
      return {
        status: 'pass',
        detail:
          inspection.materialSlots === 1
            ? text('1 个材质槽，材质在 Unity 中可正常显示', 'One material slot, and its material displays correctly in Unity', 'マテリアルスロットは 1 個で、マテリアルは Unity で正しく表示できます')
            : text(`${count(inspection.materialSlots)} 个材质槽，材质在 Unity 中均可正常显示`, `${count(inspection.materialSlots)} material slots, and every material displays correctly in Unity`, `マテリアルスロットは ${count(inspection.materialSlots)} 個で、どのマテリアルも Unity で正しく表示できます`),
        value: inspection.materialSlots
      }
    }),

  transform: (ctx: Ctx): Outcome =>
    unityRow(ctx, ({ inspection, expected }) => {
      if (inspection === null) return null
      if (expected !== null && !expected.createPrefab) return { status: 'skipped', detail: text('本次发送未生成预制体', 'This send built no prefab', '今回の送信ではプレハブは作成されませんでした') }
      const { rootPosition, rootRotation, rootScale } = inspection
      const off =
        rootPosition.some((v) => Math.abs(v) > ROOT_POSITION_EPSILON) ||
        rootRotation.some((v) => turned(v) > ROOT_ROTATION_EPSILON) ||
        rootScale.some((v) => Math.abs(v - 1) > ROOT_SCALE_EPSILON)
      const zh = `位置 (${vector(rootPosition)})，旋转 (${vector(rootRotation)})，缩放 (${vector(rootScale)})`
      const en = `position (${vector(rootPosition)}), rotation (${vector(rootRotation)}), scale (${vector(rootScale)})`
      if (!off) return { status: 'pass', detail: text(`预制体根节点：${zh}`, `Prefab root: ${en}`, `プレハブのルート：位置 (${vector(rootPosition)})、回転 (${vector(rootRotation)})、スケール (${vector(rootScale)})`) }
      return { status: 'problem', detail: text(`预制体根节点：${zh}；应为位置 0、旋转 0、缩放 1`, `The prefab root has ${en}; expected position 0, rotation 0, scale 1`, `プレハブのルート：位置 (${vector(rootPosition)})、回転 (${vector(rootRotation)})、スケール (${vector(rootScale)})（正しくは位置 0、回転 0、スケール 1）`) }
    }),

  bounds: (ctx: Ctx): Outcome =>
    unityRow(ctx, ({ expected, measuredSize, delivery }) => {
      const wanted = expected?.boundsSize ?? null
      if (expected === null || wanted === null || measuredSize === null) return null
      const longestWanted = Math.max(...wanted)
      const longestMeasured = Math.max(...measuredSize)
      if (!(longestWanted > 0) || !(longestMeasured > 0)) return null
      const sizes = text(`导入后 ${dimensions(measuredSize)} 米，应为 ${dimensions(wanted)} 米`, `Imported: ${dimensions(measuredSize)} m; expected: ${dimensions(wanted)} m`, `インポート後 ${dimensions(measuredSize)} m、想定サイズ ${dimensions(wanted)} m`)
      const value = round3(longestMeasured)
      const limit = round3(longestWanted)
      const band = delivery !== null && delivery.kind !== 'static' ? UNITY_RIGGED_BAND : expected.fitToBounds ? UNITY_FIT_BAND : null
      if (band !== null) {
        const ratio = longestMeasured / longestWanted
        const rigged = band === UNITY_RIGGED_BAND
        const how = rigged
          ? text('带骨骼的模型按绑定姿势测量', 'a rigged model is measured in its bind pose', 'ボーン付きモデルはバインドポーズで測定します')
          : text('FBX / OBJ 在导入时按目标尺寸缩放', 'FBX / OBJ models are scaled to the target size on import', 'FBX / OBJ はインポート時に目標サイズに合わせてスケールされます')
        if (ratio <= band && ratio >= 1 / band) return { status: 'pass', detail: joinTexts([sizes, how]), value, limit }
        return {
          status: 'problem',
          detail: joinTexts([sizes, text(`最长边为预期尺寸的 ${fmt(Number(ratio.toPrecision(3)))} 倍，请检查单位与缩放`, `the longest side is ${fmt(Number(ratio.toPrecision(3)))}× the expected size: check units and scale`, `最長辺が想定サイズの ${fmt(Number(ratio.toPrecision(3)))} 倍です。単位とスケールを確認してください`)]),
          value,
          limit
        }
      }
      // axis conventions differ between importers, compare the dimensions sorted
      const descending = (a: number, b: number): number => b - a
      const a = [...wanted].sort(descending)
      const b = [...measuredSize].sort(descending)
      const worst = Math.max(...a.map((side, i) => Math.abs(side - (b[i] ?? 0))))
      const allowed = Math.max(longestWanted * UNITY_BOUNDS_TOLERANCE, UNITY_BOUNDS_FLOOR_METERS)
      if (worst <= allowed) return { status: 'pass', detail: sizes, value, limit }
      return {
        status: 'problem',
        detail: joinTexts([
          sizes,
          text(
            `相差 ${fmt(round3(worst))} 米，允许不超过 ${fmt(round3(allowed))} 米`,
            `off by ${fmt(round3(worst))} m; at most ${fmt(round3(allowed))} m is allowed`,
            `${fmt(round3(worst))} m ずれています（許容は ${fmt(round3(allowed))} m まで）`
          )
        ]),
        value,
        limit
      }
    }),

  avatar: (ctx: Ctx): Outcome =>
    unityRow(ctx, ({ inspection, expected, delivery }) => {
      if (inspection === null) return null
      if (inspection.skinStretch >= SKIN_STRETCH_TORN) {
        return {
          status: 'problem',
          detail: text(
            '绑定姿势与骨架不匹配，模型会扭曲。请重新绑骨，或改用 Tripo / Meshy 的动作版本',
            'the bind poses do not fit the skeleton and the model is distorted. Rig it again, or use a Tripo / Meshy animated version',
            'バインドポーズとスケルトンが合っておらず、モデルが歪みます。リギングをやり直すか、Tripo / Meshy のモーション付きバージョンを使ってください'
          )
        }
      }
      // 神经元绑定 (`PipelineManifest.neuronRig`) delivers a Generic rig without an avatar
      const neuron = ctx.pipeline?.neuronRig ?? null
      if (neuron !== null && neuron.joints > 0 && (inspection.avatar === 'none' || inspection.avatar === 'generic')) {
        return inspection.animationClips > 0
          ? {
              status: 'pass',
              detail: text(
                `神经元绑定已按 Generic 骨架导入，Animator 已配置 ${inspection.animationClips} 个动作`,
                `Neuron rig imported as a Generic rig; the Animator carries ${counted(inspection.animationClips, 'clip')}`,
                `ニューロンリグを Generic スケルトンとしてインポートし、Animator には ${inspection.animationClips} 個のモーションが設定されています`
              )
            }
          : {
              status: 'problem',
              detail: text(
                '神经元绑定的动作片段未加入 Animator。请确认 Unity 项目已安装 glTFast，然后重新发送',
                'The neuron rig’s clips did not reach the Animator. Make sure glTFast is installed in the project, then send again',
                'ニューロンリグのクリップが Animator に届いていません。Unity プロジェクトに glTFast がインストールされているか確認して、もう一度送信してください'
              )
            }
      }
      switch (inspection.avatar) {
        case 'humanoid': {
          const parts: LocalizedText[] = [
            inspection.animationClips > 0
              ? text(`Unity 生成了有效的 Humanoid Avatar，Animator 已配置 ${inspection.animationClips} 个动作`, `Unity built a valid Humanoid avatar; the Animator carries ${counted(inspection.animationClips, 'clip')}`, `Unity で有効な Humanoid Avatar が作成され、Animator には ${inspection.animationClips} 個のモーションが設定されています`)
              : text('Unity 生成了有效的 Humanoid Avatar', 'Unity built a valid Humanoid avatar', 'Unity で有効な Humanoid Avatar が作成されました')
          ]
          if (inspection.clothVertices > 0) {
            parts.push(text(`裙摆保形已处理 ${count(inspection.clothVertices)} 个顶点`, `skirt stabilizer re-skinned ${counted(inspection.clothVertices, 'vertex', 'vertices')}`, `スカートの形状維持で ${count(inspection.clothVertices)} 個の頂点を処理しました`))
          }
          if (inspection.faceVertices > 0) {
            parts.push(text(`面部平滑已处理 ${count(inspection.faceVertices)} 个顶点`, `face smoothing adjusted ${counted(inspection.faceVertices, 'vertex', 'vertices')}`, `顔のスムージングで ${count(inspection.faceVertices)} 個の頂点を処理しました`))
          }
          return { status: 'pass', detail: joinTexts(parts) }
        }
        case 'generic':
          return {
            status: 'problem',
            detail:
              expected?.animationType === 'humanoid'
                ? text('人形骨骼自动映射失败，Unity 已改用 Generic 骨架', 'The humanoid mapping failed, so Unity switched to a Generic rig', '人型ボーンの自動マッピングに失敗したため、Unity は Generic スケルトンに切り替えました')
                : text('本次按 Generic 骨架导入，未生成 Humanoid Avatar', 'Imported with a Generic rig this time; no Humanoid avatar was built', '今回は Generic スケルトンとしてインポートしたため、Humanoid Avatar は作成されていません')
          }
        case 'invalid':
          return { status: 'problem', detail: text('Unity 生成的 Avatar 无效', 'The avatar Unity built is not valid', 'Unity が作成した Avatar が無効です') }
        case 'none':
          return {
            status: 'problem',
            detail:
              delivery?.format === 'glb'
                ? text('本次按 GLB 发送，骨架为 Generic。需要 Humanoid 时请改用 FBX 发送', 'Sent as GLB this time, so the rig is Generic. Send as FBX for a Humanoid one', '今回は GLB で送信したため、スケルトンは Generic です。Humanoid にするには FBX で送信してください')
                : text('导入的模型没有 Avatar', 'The imported model has no avatar', 'インポートしたモデルに Avatar がありません')
          }
      }
    }),

  staticSetup: (ctx: Ctx): Outcome =>
    unityRow(ctx, ({ inspection, expected, delivery }) => {
      if (inspection === null || expected === null) return null
      const wantsCollider = expected.collider !== 'none'
      if (!wantsCollider && !expected.staticFlags && expected.lodLevels === 0) {
        return { status: 'skipped', detail: text('本次发送未设置碰撞体、静态标记和 LODGroup', 'This send included no collider, static flags or LODGroup', '今回の送信では、コライダー、スタティック設定、LODGroup を指定していません') }
      }
      const found: LocalizedText[] = []
      const problems: LocalizedText[] = []
      const colliders = inspection.colliders
      // The plugin keeps colliders already on the prefab, a chosen box / capsule may not have taken effect.
      const picked = delivery?.options.collider
      if ((picked === 'box' || picked === 'capsule') && colliders.length > 0 && !colliders.includes(picked)) {
        const kinds = [...new Set(colliders)].map((kind) => COLLIDER_NAME[kind])
        const asked = COLLIDER_NAME[picked]
        problems.push(
          text(
            `已选择 ${asked.zh} 碰撞体，但预制体沿用了已有的 ${kinds.map((k) => k.zh).join('、')}。如需更换，请在 Unity 中删除预制体上的碰撞体后重新发送`,
            `A ${asked.en} collider was asked for; the prefab kept its existing ${kinds.map((k) => k.en).join(', ')}. To change it, remove the collider from the prefab in Unity and send again`,
            `${asked.ja} コライダーを指定しましたが、プレハブは既存の ${kinds.map((k) => k.ja).join('、')} のままです。変更するには、Unity でプレハブのコライダーを削除してから再送信してください`
          )
        )
      }
      if (colliders.length > 0) {
        const kinds = [...new Set(colliders)].map((kind) => COLLIDER_NAME[kind])
        found.push(text(`碰撞体 ${count(colliders.length)} 个（${kinds.map((k) => k.zh).join('、')}）`, `${counted(colliders.length, 'collider')} (${kinds.map((k) => k.en).join(', ')})`, `コライダー ${count(colliders.length)} 個（${kinds.map((k) => k.ja).join('、')}）`))
      } else if (wantsCollider) {
        problems.push(text('预制体上没有碰撞体', 'The prefab has no collider', 'プレハブにコライダーがありません'))
      }
      if (expected.staticFlags) {
        if (inspection.staticFlags) found.push(text('静态标记已设置', 'static flags set', 'スタティック設定済み'))
        else problems.push(text('预制体没有设置静态标记', 'The prefab has no static flags', 'プレハブにスタティック設定がありません'))
      }
      if (expected.lodLevels > 0) {
        if (inspection.lodLevels === expected.lodLevels) found.push(text(`LODGroup ${count(inspection.lodLevels)} 级`, `LODGroup with ${counted(inspection.lodLevels, 'level')}`, `LODGroup ${count(inspection.lodLevels)} 段階`))
        else if (inspection.lodLevels === 0) problems.push(text(`预制体上没有 LODGroup（应为 ${count(expected.lodLevels)} 级）`, `The prefab has no LODGroup (expected ${counted(expected.lodLevels, 'LOD level')})`, `プレハブに LODGroup がありません（想定は ${count(expected.lodLevels)} 段階）`))
        else problems.push(text(`LODGroup 为 ${count(inspection.lodLevels)} 级，应为 ${count(expected.lodLevels)} 级`, `The LODGroup has ${counted(inspection.lodLevels, 'level')}; ${count(expected.lodLevels)} expected`, `LODGroup は ${count(inspection.lodLevels)} 段階ですが、想定は ${count(expected.lodLevels)} 段階です`))
      }
      if (problems.length > 0) return { status: 'problem', detail: joinTexts([...problems, ...found]), value: colliders.length }
      return { status: 'pass', detail: found.length > 0 ? { zh: found.map((f) => f.zh).join('，'), en: found.map((f) => f.en).join(', '), ja: found.map((f) => f.ja).join('、') } : null, value: colliders.length }
    })
}

const EVALUATORS: Record<AcceptanceRuleId, Evaluate> = {
  'QG-GEO-01': (ctx) => {
    if (ctx.quality !== null) {
      const { open } = issuesOf(ctx, 'QG-GEO-01')
      const errors = ctx.quality.validator?.errors ?? 0
      if (open.length > 0 || errors > 0) {
        return {
          status: 'problem',
          detail: open.length > 0 ? joinTexts(open.map((i) => i.message)) : text(`glTF 校验发现 ${count(errors)} 个错误，模型文件不规范`, `glTF validation errors: ${count(errors)}. The model file is not well-formed`, `glTF の検証で ${count(errors)} 件のエラーが見つかりました。モデルファイルの形式が正しくありません`),
          value: errors
        }
      }
      return { status: 'pass' }
    }
    return ctx.stats !== null ? { status: 'pass' } : { status: 'skipped' }
  },

  'QG-GEO-02': (ctx) => {
    if (ctx.targets.tris === null || ctx.stats === null) return { status: 'skipped' }
    const { target, max } = ctx.targets.tris
    const triangles = ctx.stats.triangles
    if (triangles <= max) {
      const seams = ctx.pipeline?.budget?.seamsCollapsed === true
      return {
        status: 'pass',
        value: triangles,
        limit: max,
        fixed: issuesOf(ctx, 'QG-GEO-02').fixed,
        detail: seams
          ? text(
              `LOD0 有 ${count(triangles)} 个三角面，在预算上限 ${count(max)} 以内。减面跨越了 UV 接缝，接缝附近的贴图可能拉伸`,
              `LOD0 has ${count(triangles)} triangles, within the budget maximum of ${count(max)}. The decimation crossed UV seams, so the texture may stretch next to them`,
              `LOD0 は ${count(triangles)} ポリゴンで、上限 ${count(max)} 以内です。UV シームをまたいで削減したため、シーム付近のテクスチャが伸びる可能性があります`
            )
          : null
      }
    }
    const over = text(
      `LOD0 有 ${count(triangles)} 个三角面，超过预算上限 ${count(max)}`,
      `LOD0 has ${count(triangles)} triangles, over the budget maximum of ${count(max)}`,
      `LOD0 は ${count(triangles)} ポリゴンで、上限 ${count(max)} を超えています`
    )
    // skinned meshes and FBX / OBJ cannot be decimated locally
    if (ctx.hasSkin) {
      return {
        status: 'problem',
        detail: joinTexts([over, text('已绑骨的模型不支持本地减面', 'a rigged model cannot be decimated locally', 'リギング済みのモデルはローカルでポリゴン削減できません'), TO_REMESH]),
        value: triangles,
        limit: max
      }
    }
    if (!ctx.canReprocess) {
      return {
        status: 'problem',
        detail: joinTexts([over, text('FBX / OBJ 模型不支持本地减面', 'FBX / OBJ models cannot be decimated locally', 'FBX / OBJ モデルはローカルでポリゴン削減できません'), TO_REMESH]),
        value: triangles,
        limit: max
      }
    }
    const attempt = ctx.targets.budgetAttempt
    if (attempt === null) {
      return {
        status: 'problem',
        detail: over,
        value: triangles,
        limit: max,
        autoFix: fix(true, `本地减面到 ${count(target)} 个三角面`, `Decimate locally to ${count(target)} triangles`, `ローカルで ${count(target)} ポリゴンまで削減`, {})
      }
    }
    const bound = tolerance(attempt.errorBound)
    const stuck = text(
      `在 ${bound} 形变容差内仅能减到 ${count(triangles)} 个三角面，预算上限为 ${count(max)}`,
      `Within a shape tolerance of ${bound}, the mesh only came down to ${count(triangles)} triangles; the budget maximum is ${count(max)}`,
      `変形の許容誤差 ${bound} の範囲では ${count(triangles)} ポリゴンまでしか減らせず、上限は ${count(max)} です`
    )
    const next = SIMPLIFY_ERROR_STEPS.find((step) => step > attempt.errorBound + 1e-9)
    if (next === undefined) {
      return {
        status: 'problem',
        detail: joinTexts([stuck, text('形变容差已为最大档，无法继续本地减面', 'the tolerance is already at its widest, so local decimation ends here', '変形の許容誤差がすでに最大のため、ローカルのポリゴン削減はここまでです'), TO_REMESH]),
        value: triangles,
        limit: max
      }
    }
    const explicit = ctx.targets.explicitTris
    return {
      status: 'problem',
      detail: stuck,
      value: triangles,
      limit: max,
      autoFix: fix(
        true,
        `放宽形变容差到 ${tolerance(next)} 再减面`,
        `Widen the shape tolerance to ${tolerance(next)} and decimate again`,
        `変形の許容誤差を ${tolerance(next)} に広げて再度ポリゴン削減`,
        explicit !== null ? { triangleTarget: explicit, simplifyError: next } : { simplifyError: next }
      )
    }
  },

  'QG-GEO-03': (ctx) => {
    const limit = ctx.budget?.local.maxVertsPerMesh ?? null
    if (limit === null || ctx.stats === null) return { status: 'skipped' }
    const vertices = ctx.stats.maxMeshVertices
    if (vertices <= limit) return { status: 'pass', value: vertices, limit, fixed: issuesOf(ctx, 'QG-GEO-03').fixed }
    return {
      status: 'problem',
      detail: text(
        `最大的网格有 ${count(vertices)} 个顶点，超过目标平台单个网格的上限 ${count(limit)} 个`,
        `The largest mesh has ${count(vertices)} vertices, over the platform's limit of ${count(limit)} per mesh`,
        `最大のメッシュが ${count(vertices)} 頂点で、対象プラットフォームの 1 メッシュあたりの上限 ${count(limit)} 頂点を超えています`
      ),
      value: vertices,
      limit,
      autoFix: ctx.hasSkin ? null : fix(ctx.canReprocess, '本地拆分超限网格', 'Split the oversized mesh locally', 'ローカルで上限超過のメッシュを分割', {})
    }
  },

  'QG-GEO-04': (ctx) => topologyRow(ctx, 'QG-GEO-04', ctx.quality?.topology?.degenerate ?? null),
  'QG-GEO-05': (ctx) => topologyRow(ctx, 'QG-GEO-05', ctx.quality?.topology?.floaters ?? null),
  'QG-GEO-06': (ctx) => topologyRow(ctx, 'QG-GEO-06', ctx.quality?.topology?.inconsistentEdges ?? null),

  'QG-GEO-07': (ctx) => {
    const topology = ctx.quality?.topology ?? null
    if (topology === null) return { status: 'skipped' }
    return {
      status: 'pass',
      detail: text(
        `开放边 ${topology.boundaryEdges}，非流形边 ${topology.nonManifoldEdges}（共 ${topology.totalEdges} 条边）`,
        `${topology.boundaryEdges} open edges, ${topology.nonManifoldEdges} non-manifold edges (of ${topology.totalEdges})`,
        `開いたエッジ ${topology.boundaryEdges}、非多様体エッジ ${topology.nonManifoldEdges}（全 ${topology.totalEdges} エッジ）`
      ),
      value: `${topology.boundaryEdges} / ${topology.nonManifoldEdges}`
    }
  },

  'QG-GEO-08': MANUAL,

  // symmetry is not measured
  'QG-GEO-09': (ctx) => (ctx.preset !== null && ctx.preset.symmetry !== 'symmetric' ? { status: 'skipped' } : { status: 'manual' }),

  'QG-XF-01': (ctx) => {
    if (!ctx.local) return NOT_LOCAL
    const explicit = ctx.targets.explicitSize
    if (ctx.size === null || (explicit === null && ctx.preset === null)) return { status: 'skipped' }
    const axis = explicit?.axis ?? ctx.preset?.scale.axis ?? 'longest'
    const measured = round3(axis === 'height' ? ctx.size[1] : Math.max(ctx.size[0], ctx.size[1], ctx.size[2]))
    const axisZh = axis === 'height' ? '高度' : '最长边'
    const axisEn = axis === 'height' ? 'height' : 'longest side'
    if (explicit === null && ctx.preset !== null && ctx.preset.scale.source === 'provider_auto') {
      const { min, max } = ctx.preset.scale
      if (measured >= min && measured <= max) return { status: 'pass', value: measured, limit: `${fmt(min)}–${fmt(max)}` }
      return {
        status: 'warn',
        detail: text(
          `服务商估算的${axisZh}为 ${fmt(measured)} 米，超出该类型的合理范围 ${fmt(min)}–${fmt(max)} 米`,
          `The provider's estimated ${axisEn} is ${fmt(measured)} m, outside the plausible ${fmt(min)}–${fmt(max)} m for this type`,
          `プロバイダーが推定した${axis === 'height' ? '高さ' : '最長辺'}は ${fmt(measured)} m で、この種類の妥当な範囲 ${fmt(min)}–${fmt(max)} m を外れています`
        ),
        value: measured,
        limit: `${fmt(min)}–${fmt(max)}`
      }
    }
    const meters = explicit?.meters ?? ctx.preset?.scale.meters ?? 0
    const deviation = meters > 0 ? Math.abs(measured - meters) / meters : Infinity
    if (deviation <= ACCEPTANCE_THRESHOLDS.scaleTolerance) return { status: 'pass', value: measured, limit: meters }
    return {
      status: 'problem',
      detail: text(
        `${axisZh}为 ${fmt(measured)} 米，目标是 ${fmt(meters)} 米（允许相差 ${ACCEPTANCE_THRESHOLDS.scaleTolerance * 100}%）`,
        `The ${axisEn} is ${fmt(measured)} m; the target is ${fmt(meters)} m (within ${ACCEPTANCE_THRESHOLDS.scaleTolerance * 100}%)`,
        `${axis === 'height' ? '高さ' : '最長辺'}は ${fmt(measured)} m で、目標は ${fmt(meters)} m です（許容差 ${ACCEPTANCE_THRESHOLDS.scaleTolerance * 100}%）`
      ),
      value: measured,
      limit: meters,
      autoFix: fix(ctx.canReprocess, `缩放到 ${fmt(meters)} 米`, `Scale to ${fmt(meters)} m`, `${fmt(meters)} m にスケール`, { sizeMeters: meters })
    }
  },

  'QG-XF-02': MANUAL,

  'QG-XF-03': (ctx) => {
    if (!ctx.local) return NOT_LOCAL
    const rule = ctx.pipeline?.transform.pivot ?? ctx.preset?.local.pivot ?? null
    if (rule === null || ctx.bounds === null || ctx.size === null) return { status: 'skipped' }
    if (rule === 'keep-origin') return { status: 'pass' }
    if (ctx.targets.explicitPivot) return { status: 'pass' }
    if (rule === 'grip') return { status: 'manual' }
    const point = pivotPoint(rule, ctx.bounds)
    if (point === null) return { status: 'skipped' }
    const offset = round3(Math.hypot(point[0], point[1], point[2]))
    const tolerance = round3(pivotTolerance(ctx.size))
    if (offset <= tolerance) return { status: 'pass', value: offset, limit: tolerance }
    return {
      status: 'problem',
      detail: text(
        `轴心偏离规定位置 ${fmt(offset)} 米，允许不超过 ${fmt(tolerance)} 米`,
        `The pivot is ${fmt(offset)} m off its expected position; at most ${fmt(tolerance)} m is allowed`,
        `ピボットが規定の位置から ${fmt(offset)} m ずれています（許容は ${fmt(tolerance)} m まで）`
      ),
      value: offset,
      limit: tolerance,
      autoFix: fix(ctx.canReprocess, '按规则重置轴心', 'Re-pivot by rule', 'ルールに従ってピボットを再設定', { pivot: rule })
    }
  },

  'QG-XF-04': (ctx) => {
    if (!ctx.local) return NOT_LOCAL
    const rule = ctx.pipeline?.transform.pivot ?? ctx.preset?.local.pivot ?? null
    if (ctx.bounds === null || ctx.size === null || (rule !== 'bottom-center' && rule !== 'grid-corner')) return { status: 'skipped' }
    if (ctx.targets.explicitPivot) return { status: 'skipped' }
    const minY = round3(ctx.bounds.min[1])
    const tolerance = round3(pivotTolerance(ctx.size))
    if (Math.abs(minY) <= tolerance) return { status: 'pass', value: minY, limit: tolerance }
    return {
      status: 'problem',
      detail: text(
        `模型最低点位于 Y = ${fmt(minY)} 米，未贴地（应为 0，允许相差 ${fmt(tolerance)} 米）`,
        `The lowest point is at Y = ${fmt(minY)} m, not on the ground (expected 0, within ${fmt(tolerance)} m)`,
        `最も低い点が Y = ${fmt(minY)} m で、地面に接していません（期待値は 0、許容差 ${fmt(tolerance)} m）`
      ),
      value: minY,
      limit: tolerance,
      autoFix: fix(ctx.canReprocess, '让底部贴地', 'Put the base on the ground', '底面を地面に合わせる', { pivot: rule })
    }
  },

  'QG-XF-05': (ctx) => {
    const grid = ctx.preset?.scale.snapToGrid ?? null
    if (grid === null || grid <= 0 || ctx.size === null) return { status: 'skipped' }
    if (!ctx.local) return NOT_LOCAL
    // skip dimensions thinner than one grid step
    const off = ctx.size.filter((d) => d >= grid && Math.abs(d - Math.round(d / grid) * grid) > ACCEPTANCE_THRESHOLDS.gridToleranceMeters)
    if (off.length === 0) return { status: 'pass', limit: grid }
    return {
      status: 'problem',
      detail: text(
        `尺寸 ${ctx.size.map((d) => fmt(round3(d))).join(' × ')} 米未对齐 ${fmt(grid)} 米网格`,
        `Size ${ctx.size.map((d) => fmt(round3(d))).join(' × ')} m is not on the ${fmt(grid)} m grid`,
        `サイズ ${ctx.size.map((d) => fmt(round3(d))).join(' × ')} m が ${fmt(grid)} m のグリッドに合っていません`
      ),
      limit: grid,
      autoFix: fix(ctx.canReprocess, '重新对齐网格', 'Snap to the grid again', 'メッシュをもう一度グリッドに合わせる', {})
    }
  },

  'QG-TEX-01': (ctx) => {
    if (ctx.stats === null || !ctx.textured) return { status: 'skipped' }
    const { open, fixed } = issuesOf(ctx, 'QG-TEX-01')
    if (!ctx.stats.uv0.present || open.some((i) => i.code === 'attributes.missing_uv')) {
      return { status: 'problem', detail: text('模型带贴图，但网格没有 UV0，贴图无法正确显示', 'The model is textured but a mesh has no UV0, so the texture cannot be shown correctly', 'モデルにテクスチャがありますが、メッシュに UV0 がないため、テクスチャを正しく表示できません') }
    }
    const share = ctx.stats.uv0.outOfRangeShare
    if (share > ACCEPTANCE_THRESHOLDS.uvOutOfRangeShare) {
      return {
        status: 'warn',
        detail: text(
          `有 ${fmt(round3(share * 100))}% 的顶点 UV 超出 0–1 范围（建议不超过 ${ACCEPTANCE_THRESHOLDS.uvOutOfRangeShare * 100}%），制作图集或烘焙光照贴图时会出错`,
          `${fmt(round3(share * 100))}% of the vertices have UVs outside 0–1 (keep it under ${ACCEPTANCE_THRESHOLDS.uvOutOfRangeShare * 100}%); atlasing and lightmap baking will fail`,
          `頂点の ${fmt(round3(share * 100))}% で UV が 0–1 の範囲外です（推奨は ${ACCEPTANCE_THRESHOLDS.uvOutOfRangeShare * 100}% 以下）。アトラス化やライトマップのベイクでエラーになります`
        ),
        value: round3(share),
        limit: ACCEPTANCE_THRESHOLDS.uvOutOfRangeShare
      }
    }
    return { status: 'pass', value: round3(share), fixed }
  },

  'QG-TEX-02': (ctx) => {
    if (ctx.preset === null || ctx.stats === null) return { status: 'skipped' }
    const max = ctx.preset.materialsMax
    if (ctx.stats.materials <= max) return { status: 'pass', value: ctx.stats.materials, limit: max }
    return {
      status: 'problem',
      detail: text(`模型有 ${ctx.stats.materials} 个材质，目标平台最多 ${max} 个`, `The model has ${ctx.stats.materials} materials; the platform allows at most ${max}`, `モデルのマテリアルは ${ctx.stats.materials} 個で、対象プラットフォームの上限は ${max} 個です`),
      value: ctx.stats.materials,
      limit: max
    }
  },

  'QG-TEX-03': (ctx) => {
    // renderer statistics (FBX / OBJ) carry no texture list
    if (ctx.stats === null || ctx.stats.measuredBy !== 'pipeline' || ctx.stats.textures.length === 0) return { status: 'skipped' }
    const cap = ctx.targets.texturePx
    const largest = Math.max(...ctx.stats.textures.map((t) => Math.max(t.width, t.height)))
    const npot = ctx.stats.textures.filter((t) => !isPow2(t.width) || !isPow2(t.height))
    const fixed = issuesOf(ctx, 'QG-TEX-03').fixed
    if (cap !== null && largest > cap) {
      return {
        status: 'problem',
        detail: text(`最大的贴图边长 ${count(largest)} 像素，超过上限 ${count(cap)} 像素`, `The largest texture is ${count(largest)} px on its longest side, over the cap of ${count(cap)} px`, `最大のテクスチャは長辺 ${count(largest)} px で、上限 ${count(cap)} px を超えています`),
        value: largest,
        limit: cap,
        autoFix: fix(ctx.canReprocess, `缩小贴图到 ${count(cap)} 像素`, `Resize textures to ${count(cap)} px`, `テクスチャを ${count(cap)} px に縮小`, { textureMaxSize: cap })
      }
    }
    if (npot.length > 0) {
      // Offer a resize only when it makes all textures power-of-two. It fits the longer side and keeps the aspect ratio
      // (1500 × 900 becomes 1024 × 614). KTX2 cannot be resized.
      const target = floorPow2(Math.min(cap ?? largest, largest))
      const after = ctx.stats.textures.map((t) => (t.mimeType === 'image/ktx2' || t.width === 0 ? t : fitWithinCap(t.width, t.height, target)))
      const resolves = after.every((t) => t.width === 0 || (isPow2(t.width) && isPow2(t.height)))
      return {
        status: 'warn',
        detail: text(
          `有 ${npot.length} 张贴图的边长不是 2 的幂（如 512、1024），Unity 导入时会重新缩放`,
          'Unity rescales ' + counted(npot.length, 'texture') + ' on import: the size is not a power of two (512, 1024…)',
          `${npot.length} 枚のテクスチャのサイズが 2 のべき乗（512、1024 など）ではありません。Unity はインポート時にリサイズします`
        ),
        value: largest,
        limit: cap,
        autoFix: resolves ? fix(ctx.canReprocess, `重采样到 ${count(target)} 像素`, `Resample to ${count(target)} px`, `${count(target)} px にリサンプル`, { textureMaxSize: target }) : null
      }
    }
    return { status: 'pass', value: largest, limit: cap, fixed }
  },

  'QG-TEX-04': (ctx) => {
    if (ctx.preset === null) return { status: 'skipped' }
    if (ctx.stats === null || ctx.stats.measuredBy !== 'pipeline') return { status: 'skipped' }
    const slots = new Set(ctx.stats.textures.flatMap((t) => t.slots))
    const maps = ctx.preset.texture.maps
    const missing: LocalizedText[] = []
    if (!slots.has('baseColor')) missing.push(text('基础色', 'base color', 'ベースカラー'))
    if (maps.includes('normal') && !slots.has('normal')) missing.push(text('法线', 'normal', '法線'))
    if ((maps.includes('mask') || maps.includes('mask@half')) && !slots.has('metallicRoughness')) {
      missing.push(text('金属度 / 粗糙度', 'metallic / roughness', 'メタリック / ラフネス'))
    }
    if (missing.length === 0) return { status: 'pass' }
    return {
      status: 'problem',
      detail: text(`缺少预设要求的 ${missing.length} 种贴图：${missing.map((m) => m.zh).join('、')}`, 'The preset asks for ' + counted(missing.length, 'map') + ` the model does not have: ${missing.map((m) => m.en).join(', ')}`, `プリセットが必要とするテクスチャが ${missing.length} 種類足りません：${missing.map((m) => m.ja).join('、')}`),
      value: missing.length
    }
  },

  'QG-TEX-05': (ctx) => (ctx.textured ? { status: 'manual' } : { status: 'skipped' }),
  'QG-TEX-06': (ctx) => (ctx.textured ? { status: 'manual' } : { status: 'skipped' }),
  'QG-TEX-07': (ctx) => (ctx.textured ? { status: 'manual' } : { status: 'skipped' }),

  'QG-RIG-01': (ctx) => {
    const humanoid = ctx.preset !== null && ctx.preset.rig.apply && ctx.preset.rig.kind === 'humanoid'
    if (!humanoid || ctx.stats === null) return { status: 'skipped' }
    const min = ACCEPTANCE_THRESHOLDS.humanoidMinBones
    if (!ctx.hasSkin) {
      if (ctx.rigSkipped) {
        return {
          status: 'warn',
          detail: text('绑骨步骤失败或已跳过，已按静态角色评定。可在工作台重试绑骨', 'The rig step failed or was skipped, so the model is graded as a static character; retry rigging in the workspace', 'リギングのステップが失敗またはスキップされたため、静的キャラクターとして評価しました。ワークスペースでリギングを再試行できます'),
          value: 0,
          limit: min
        }
      }
      return { status: 'warn', detail: text('预设要求人形骨骼，但模型没有绑骨', 'The preset asks for a humanoid rig, but the model is not rigged', 'プリセットは人型ボーンを要求していますが、モデルがリギングされていません'), value: 0, limit: min }
    }
    if (ctx.stats.bones < min) {
      return {
        status: 'problem',
        detail: text(`仅有 ${ctx.stats.bones} 根骨骼，人形 Avatar 至少需要 ${min} 根`, `Only ${ctx.stats.bones} bones; a humanoid avatar needs at least ${min}`, `ボーンが ${ctx.stats.bones} 本しかありません。Humanoid Avatar には最低 ${min} 本必要です`),
        value: ctx.stats.bones,
        limit: min
      }
    }
    return { status: 'pass', value: ctx.stats.bones, limit: min }
  },

  'QG-RIG-02': (ctx) => {
    if (ctx.stats === null || !ctx.hasSkin) return { status: 'skipped' }
    const bonesMax = ctx.preset?.rig.bonesMax ?? ACCEPTANCE_THRESHOLDS.genericBonesMax
    const influencesMax = ctx.preset?.rig.influencesMax ?? ACCEPTANCE_THRESHOLDS.genericInfluencesMax
    const problems: LocalizedText[] = []
    if (ctx.stats.bones > bonesMax) problems.push(text(`有 ${ctx.stats.bones} 根骨骼，目标平台最多 ${bonesMax} 根`, `${ctx.stats.bones} bones; the platform allows at most ${bonesMax}`, `ボーンは ${ctx.stats.bones} 本で、対象プラットフォームの上限は ${bonesMax} 本です`))
    const tooManyInfluences = ctx.stats.maxInfluences > influencesMax
    if (tooManyInfluences) {
      problems.push(
        text(
          `每个顶点最多受 ${ctx.stats.maxInfluences} 根骨骼影响，目标平台最多 ${influencesMax} 根`,
          `Up to ${ctx.stats.maxInfluences} bone influences per vertex; the platform allows at most ${influencesMax}`,
          `1 頂点あたり最大 ${ctx.stats.maxInfluences} 本のボーンが影響し、対象プラットフォームの上限は ${influencesMax} 本です`
        )
      )
    }
    if (problems.length === 0) return { status: 'pass', value: ctx.stats.bones, limit: bonesMax, fixed: issuesOf(ctx, 'QG-RIG-02').fixed }
    return {
      status: 'problem',
      detail: joinTexts(problems),
      value: ctx.stats.bones,
      limit: bonesMax,
      // influences can be capped locally, bones cannot
      autoFix: tooManyInfluences ? fix(ctx.canReprocess, `限制为每顶点 ${influencesMax} 个权重`, `Cap at ${influencesMax} influences per vertex`, `頂点ごとのウェイト数を ${influencesMax} に制限`, {}) : null
    }
  },

  'QG-RIG-03': (ctx) => (ctx.hasSkin ? { status: 'manual' } : { status: 'skipped' }),
  'QG-RIG-04': (ctx) => (ctx.hasSkin ? unityRow(ctx, () => null) : { status: 'skipped' }),

  'QG-LOD-01': (ctx) => {
    // skinned models are wrapped and get no LOD chain
    if (ctx.hasSkin || ctx.pipeline?.transform.baked === false) return { status: 'skipped' }
    if (!ctx.local) {
      return { status: 'skipped', detail: text('FBX / OBJ 模型不进行本地后处理，不生成 LOD', 'FBX / OBJ models are not post-processed locally, so no LODs are built', 'FBX / OBJ モデルはローカル後処理の対象外のため、LOD は作成されません') }
    }
    const recipe = geometryRecipeOf(ctx.version.recipe)
    const expected = recipe.kind === 'postprocess' ? recipe.options.lods.levels.length : (ctx.preset?.lod.levels ?? 0)
    const triangles = ctx.pipeline !== null ? ctx.pipeline.lods.map((l) => l.triangles) : (ctx.stats?.lodTriangles ?? null)
    if (triangles === null) return { status: 'skipped' }
    const built = Math.max(0, triangles.length - 1)
    if (expected === 0 && built === 0) return { status: 'skipped' }
    // too few triangles for a level, or the post-processing could not build one
    if (built === 0 && ((triangles[0] ?? 0) < 2 * LOD_MIN_TRIANGLES || recipe.kind === 'postprocess')) return { status: 'skipped' }
    if (built === 0) {
      return {
        status: 'problem',
        detail: text(`需要 ${expected} 级 LOD，但未生成`, counted(expected, 'LOD level') + ' needed, but none were built', `LOD が ${expected} 段階必要ですが、作成されていません`),
        value: 0,
        limit: expected,
        autoFix: fix(ctx.canReprocess, `生成 ${expected} 级 LOD`, 'Build ' + counted(expected, 'LOD level'), `LOD を ${expected} 段階生成`, { lodLevels: expected })
      }
    }
    const ratios = triangles.slice(1).map((t, i) => {
      const previous = triangles[i] ?? 0
      return previous > 0 ? t / previous : 0
    })
    const { lodRatioMin, lodRatioMax } = ACCEPTANCE_THRESHOLDS
    const worst = ratios.reduce((a, b) => (Math.abs(b - 0.5) > Math.abs(a - 0.5) ? b : a), ratios[0] ?? 0.5)
    if (ratios.some((r) => r < lodRatioMin || r > lodRatioMax)) {
      return {
        status: 'problem',
        detail: text(
          `LOD 每一级与上一级的面数比为 ${ratios.map((r) => fmt(round3(r))).join('、')}，应在 ${lodRatioMin}–${lodRatioMax} 之间（每级约减半）`,
          `Each LOD level has ${ratios.map((r) => fmt(round3(r))).join(', ')} times the triangles of the one before; expected ${lodRatioMin}–${lodRatioMax} (about half per level)`,
          `LOD の各段階のポリゴン数が 1 つ前の ${ratios.map((r) => fmt(round3(r))).join('、')} 倍です。${lodRatioMin}–${lodRatioMax} の範囲（1 段階ごとにおよそ半分）が適切です`
        ),
        value: round3(worst),
        limit: `${lodRatioMin}–${lodRatioMax}`
      }
    }
    // the worker drops levels that are too small
    return {
      status: 'pass',
      detail: built < expected ? text(`已生成 ${built} / ${expected} 级（过小的层级已跳过）`, `${built} of ${expected} levels built (levels too small to matter were skipped)`, `${expected} 段階のうち ${built} 段階を作成しました（小さすぎる段階はスキップ）`) : null,
      value: round3(worst),
      limit: `${lodRatioMin}–${lodRatioMax}`
    }
  },

  'QG-COL-01': (ctx) => {
    if (ctx.pipeline === null) return { status: 'skipped' }
    const wanted = ctx.targets.colliderMode
    const colliders = ctx.pipeline.colliders
    if (colliders.length === 0) {
      if (wanted === null || wanted === 'none') return { status: 'skipped' }
      return {
        status: 'problem',
        detail: text('预设需要碰撞体，但本次后处理未生成', 'The preset asks for a collider, but this run built none', 'プリセットはコライダーを要求していますが、今回の後処理では作成されませんでした'),
        autoFix: fix(ctx.canReprocess, '生成碰撞体', 'Build the collider', 'コライダーを生成', { colliderMode: wanted })
      }
    }
    const problems: LocalizedText[] = []
    const convexMax = ACCEPTANCE_THRESHOLDS.convexColliderMaxTris
    const meshMax = ctx.preset?.local.colliderMaxTris ?? null
    let heaviest = 0
    for (const collider of colliders) {
      if (collider.type === 'convex') {
        heaviest = Math.max(heaviest, collider.triangles)
        if (collider.triangles > convexMax) {
          problems.push(text(`凸包 ${collider.node} 有 ${count(collider.triangles)} 个三角面，Unity 上限为 ${count(convexMax)}`, `Convex hull ${collider.node} has ${count(collider.triangles)} triangles; Unity's limit is ${count(convexMax)}`, `凸包 ${collider.node} は ${count(collider.triangles)} ポリゴンで、Unity の上限は ${count(convexMax)} です`))
        }
      }
    }
    for (const node of ctx.stats?.colliderNodes ?? []) {
      const name = node.node.split('/').pop() ?? node.node
      heaviest = Math.max(heaviest, node.triangles)
      if (name.startsWith(COLLIDER_NODE_PREFIX) && node.triangles > convexMax && !problems.some((p) => p.en.includes(name))) {
        problems.push(text(`凸包 ${name} 有 ${count(node.triangles)} 个三角面，Unity 上限为 ${count(convexMax)}`, `Convex hull ${name} has ${count(node.triangles)} triangles; Unity's limit is ${count(convexMax)}`, `凸包 ${name} は ${count(node.triangles)} ポリゴンで、Unity の上限は ${count(convexMax)} です`))
      }
      if (name.startsWith(MESH_COLLIDER_NODE_PREFIX) && meshMax !== null && node.triangles > meshMax) {
        problems.push(text(`网格碰撞体 ${name} 有 ${count(node.triangles)} 个三角面，上限为 ${count(meshMax)}`, `Mesh collider ${name} has ${count(node.triangles)} triangles; the limit is ${count(meshMax)}`, `メッシュコライダー ${name} は ${count(node.triangles)} ポリゴンで、上限は ${count(meshMax)} です`))
      }
    }
    if (ctx.bounds !== null && ctx.size !== null) {
      const reach = diagonal(ctx.size) * ACCEPTANCE_THRESHOLDS.colliderOversize
      const b = ctx.bounds
      const margin = diagonal(ctx.size) * (ACCEPTANCE_THRESHOLDS.colliderOversize - 1)
      const inside = (c: Vec3): boolean => c.every((v, i) => v >= (b.min[i] ?? 0) - margin && v <= (b.max[i] ?? 0) + margin)
      for (const collider of colliders) {
        const extent =
          collider.type === 'box'
            ? Math.max(...collider.size)
            : collider.type === 'sphere'
              ? collider.radius * 2
              : collider.type === 'capsule'
                ? Math.max(collider.height, collider.radius * 2)
                : null
        if (extent === null || collider.type === 'convex' || collider.type === 'mesh') continue
        if (extent > reach || !inside(collider.center)) {
          problems.push(text('碰撞体远大于模型，或中心偏离模型', 'The collider is far larger than the model, or centered outside it', 'コライダーがモデルよりかなり大きいか、中心がモデルの外にあります'))
          break
        }
      }
    }
    if (problems.length === 0) return { status: 'pass', value: colliders.length }
    const mode: ColliderMode = wanted !== null && wanted !== 'none' ? wanted : 'auto'
    return {
      status: 'problem',
      detail: joinTexts(problems),
      value: heaviest > 0 ? heaviest : colliders.length,
      limit: convexMax,
      autoFix: fix(ctx.canReprocess, '重新生成碰撞体', 'Rebuild the collider', 'コライダーを再生成', { colliderMode: mode })
    }
  },

  'QG-FILE-01': (ctx) => {
    // textures and MTL files keep the names the model refers to
    const file = ctx.version.modelPath.split('/').pop() ?? ctx.version.modelPath
    if (!/^[\x21-\x7e]+$/.test(file)) {
      return { status: 'problem', detail: text(`文件名含非 ASCII 字符或空格：${file}`, `The file name has non-ASCII characters or spaces: ${file}`, `ファイル名に ASCII 以外の文字またはスペースが含まれています：${file}`) }
    }
    const name = ctx.pipeline?.name ?? null
    if (name !== null && !/^[A-Za-z][A-Za-z0-9]*$/.test(name)) {
      return { status: 'problem', detail: text(`资产名「${name}」不是有效的英文标识符`, `The asset name "${name}" is not a valid ASCII identifier`, `アセット名「${name}」は有効な半角英数字の識別子ではありません`) }
    }
    return { status: 'pass' }
  },

  'QG-FILE-02': (ctx) => {
    const model = ctx.version.files.find((f) => f.role === 'model')
    const bytes = ctx.stats?.fileBytes ?? model?.bytes ?? null
    if (bytes === null || bytes <= 0) return { status: 'skipped' }
    const size = bytesText(bytes)
    return { status: 'pass', detail: text(`模型文件 ${size}`, `Model file ${size}`, `モデルファイル ${size}`), value: bytes }
  },

  'QG-FILE-03': (ctx) => {
    if (ctx.pipeline === null) return { status: 'skipped' }
    const problems: LocalizedText[] = []
    if (ctx.pipeline.schema !== PIPELINE_MANIFEST_SCHEMA) problems.push(text('后处理清单由其他版本的模匠生成', 'The post-processing manifest was made by another version of Modelwright', '後処理マニフェストは別のバージョンの Modelwright で作成されました'))
    if (!ctx.version.files.some((f) => f.role === 'manifest')) problems.push(text('此版本的文件中没有后处理清单', 'This version has no post-processing manifest file', 'このバージョンのファイルに後処理マニフェストがありません'))
    if (ctx.pipeline.versionId !== null && ctx.pipeline.versionId !== ctx.version.id) {
      problems.push(text('后处理清单属于另一个模型版本', 'The post-processing manifest belongs to another model version', '後処理マニフェストが別のモデルバージョンのものです'))
    }
    return problems.length === 0 ? { status: 'pass' } : { status: 'problem', detail: joinTexts(problems) }
  },

  'QG-VIS-01': MANUAL,
  'QG-U-01': UNITY_ROWS.materials,
  'QG-U-02': UNITY_ROWS.transform,
  'QG-U-03': UNITY_ROWS.bounds,
  'QG-U-04': (ctx) => (ctx.hasSkin && (ctx.preset === null || ctx.preset.rig.kind === 'humanoid') ? UNITY_ROWS.avatar(ctx) : { status: 'skipped' }),
  'QG-U-05': (ctx) => (ctx.version.kind === 'static' ? UNITY_ROWS.staticSetup(ctx) : { status: 'skipped' })
}

function statusFor(row: AcceptanceRuleRow, outcome: Outcome): AcceptanceStatus {
  if (outcome.status !== 'problem') return outcome.status
  return row.severity === 'block' ? 'fail' : row.severity === 'warn' ? 'warn' : 'pass'
}

export function gradeAcceptance(input: AcceptanceInput, createdAt: string): AcceptanceReport {
  const { version, quality } = input
  const source = input.preset !== null ? (input.presetSource ?? 'version') : null
  const assumed = source === 'asset_type' || source === 'defaults'
  const budget = input.preset
  const preset = assumed ? null : input.preset
  const stats = version.stats ?? quality?.stats ?? null
  const pipeline = version.pipeline
  const bounds: Bounds3 | null = pipeline?.bounds ?? (stats !== null ? { min: stats.bboxMin, max: stats.bboxMax } : null)
  const canReprocess = version.modelFormat === 'glb'
  const ctx: Ctx = {
    version,
    stats,
    quality,
    pipeline,
    preset,
    budget,
    targets: targetsOf(version, stats, preset, budget),
    canReprocess,
    local: pipeline !== null || canReprocess,
    hasSkin: stats?.hasSkin ?? version.flags.rigged,
    rigSkipped: version.rigSkipped !== null && version.rigSkipped !== undefined,
    textured: version.flags.textured || (stats?.textures.length ?? 0) > 0,
    bounds,
    size: bounds !== null ? sizeOf(bounds) : null,
    unity: unityFactsOf(input.deliveries ?? [])
  }
  const ticked = new Set<AcceptanceRuleId>(input.confirmed ?? [])

  const measured = stats !== null || quality !== null || pipeline !== null

  let anyFixed = false
  const checks: AcceptanceCheck[] = ACCEPTANCE_RULES.map((row) => {
    const evaluated = row.gate === 'C' || input.gates.includes(row.gate) || (measured && ACCEPTANCE_STATS_RULES.includes(row.id))
    const outcome: Outcome = !evaluated ? { status: 'skipped' } : EVALUATORS[row.id](ctx)
    const judged = statusFor(row, outcome)
    const confirmed = judged === 'manual' ? ticked.has(row.id) : null
    const status: AcceptanceStatus = confirmed === true ? 'pass' : judged
    const repaired = status === 'pass' && outcome.fixed === true
    if (repaired) anyFixed = true
    const unmeasuredNote = !measured && row.id === 'QG-GEO-01' && status === 'skipped' ? NOT_MEASURED : null
    return {
      id: row.id,
      gate: row.gate,
      severity: row.severity,
      status,
      label: row.label,
      detail: outcome.detail ?? (repaired ? FIXED_NOTE : unmeasuredNote),
      value: outcome.value ?? null,
      limit: outcome.limit ?? null,
      autoFix: status === 'fail' || status === 'warn' ? (outcome.autoFix ?? null) : null,
      waitsFor: status === 'skipped' ? (outcome.waitsFor ?? null) : null,
      confirmed
    }
  })

  const failed = checks.some((c) => c.gate !== 'C' && c.status === 'fail')
  const warned = checks.some((c) => c.gate !== 'C' && c.status === 'warn')
  const grade: Grade = failed ? 'D' : warned || !measured ? 'C' : anyFixed ? 'B' : 'A'
  const gates = (['A', 'B', 'C'] as const).filter((g) => input.gates.includes(g))
  // a GLB needs the pipeline manifest for gate B, FBX / OBJ do not
  const gatesJudged: AcceptanceGate[] = []
  if (measured && gates.includes('A')) gatesJudged.push('A')
  if (measured && gates.includes('B') && !(canReprocess && pipeline === null)) gatesJudged.push('B')
  const judgedAgainst = budget !== null && source !== null ? { assetType: budget.assetType, platform: budget.platform, style: budget.style, source } : null
  const about = ctx.unity.delivery
  const unity: AcceptanceUnity = {
    state: ctx.unity.state,
    deliveryId: about?.id ?? null,
    projectName: about?.projectName ?? null,
    at: about === null ? null : ctx.unity.state === 'receipt' ? (about.ack?.at ?? about.updatedAt) : about.updatedAt,
    inspected: ctx.unity.inspection !== null
  }
  const confirmed = ACCEPTANCE_RULES.map((row) => row.id).filter((id) => ticked.has(id))
  return { versionId: version.id, grade, checks, gates, provisional: !gatesJudged.includes('B'), gatesJudged, judgedAgainst, unity, confirmed, createdAt }
}
