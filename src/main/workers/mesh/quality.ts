// Grades a model for game use. Open borders, a few non-manifold edges, NPOT textures and tiling UVs are `info`.

import type { Material } from '@gltf-transform/core'
import type { LocalizedText } from '@shared/common'
import type { Grade, QualityIssue, QualityIssueCode, QualityReport, TopologyReport } from '@shared/domain/asset'
import type { InspectRequest } from '@main/core/mesh/types'
import { concatGeometry } from './geometry'
import { materialHasTexture, textureSize } from './inspect'
import type { Analysis } from './inspect'
import { buildTopology } from './topology'
import type { ValidatorSummary } from './validate'

export type GradeLimits = NonNullable<InspectRequest['limits']>

export const NEUTRAL_LIMITS: GradeLimits = {
  triangleBudgetMax: null,
  textureMaxSize: null,
  materialsMax: null,
  bonesMax: null,
  influencesMax: null,
  maxVertsPerMesh: null,
  minTexelDensityPxPerM: null
}

const DEFAULT_INFLUENCES = 4
const NON_MANIFOLD_WARN_SHARE = 0.05

function issue(
  code: QualityIssueCode,
  severity: QualityIssue['severity'],
  message: LocalizedText,
  value: number | null,
  limit: number | null,
  autoFixable: boolean
): QualityIssue {
  return { code, severity, message, value, limit, autoFixable, fixed: false }
}

const percent = (share: number): string => `${(share * 100).toFixed(share < 0.01 ? 2 : 1)}%`

function isPowerOfTwo(n: number): boolean {
  return n > 0 && (n & (n - 1)) === 0
}

function weightedPercentile(order: Uint32Array, values: Float64Array, weights: Float64Array, total: number, q: number): number {
  let acc = 0
  const target = total * q
  for (let i = 0; i < order.length; i++) {
    const k = order[i]!
    acc += weights[k]!
    if (acc >= target) return values[k]!
  }
  const last = order[order.length - 1]
  return last === undefined ? 0 : values[last]!
}

/** Pixels per metre, area-weighted over the textured LOD0 triangles. */
function measureTexelDensity({ prims, textureUvs }: Analysis): { median: number; p10: number; p90: number } | null {
  const density: number[] = []
  const area: number[] = []
  const sizes = new Map<Material, [number, number] | null>()
  for (let index = 0; index < prims.length; index++) {
    const prim = prims[index]!
    const uv = textureUvs[index]!.uv
    if (prim.material === null || uv === null) continue
    let size = sizes.get(prim.material)
    if (size === undefined) {
      const base = prim.material.getBaseColorTexture()
      const s = base ? textureSize(base) : null
      size = s ? [s.width, s.height] : null
      sizes.set(prim.material, size)
    }
    if (size === null) continue
    const pixels = size[0] * size[1]
    const pos = prim.position
    const idx = prim.indices
    for (let t = 0; t < idx.length; t += 3) {
      const a = idx[t]!, b = idx[t + 1]!, c = idx[t + 2]!
      const ux = pos[b * 3]! - pos[a * 3]!, uy = pos[b * 3 + 1]! - pos[a * 3 + 1]!, uz = pos[b * 3 + 2]! - pos[a * 3 + 2]!
      const vx = pos[c * 3]! - pos[a * 3]!, vy = pos[c * 3 + 1]! - pos[a * 3 + 1]!, vz = pos[c * 3 + 2]! - pos[a * 3 + 2]!
      const world = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2
      if (!(world > 0)) continue
      const s1 = uv[b * 2]! - uv[a * 2]!, t1 = uv[b * 2 + 1]! - uv[a * 2 + 1]!
      const s2 = uv[c * 2]! - uv[a * 2]!, t2 = uv[c * 2 + 1]! - uv[a * 2 + 1]!
      const uvArea = Math.abs(s1 * t2 - s2 * t1) / 2
      density.push(Math.sqrt((uvArea * pixels) / world))
      area.push(world)
    }
  }
  if (density.length === 0) return null
  const values = Float64Array.from(density)
  const weights = Float64Array.from(area)
  const order = new Uint32Array(values.length)
  for (let i = 0; i < order.length; i++) order[i] = i
  order.sort((x, y) => values[x]! - values[y]!)
  let total = 0
  for (let i = 0; i < weights.length; i++) total += weights[i]!
  // palette-mapped models put every triangle on a single texel (zero UV area)
  if (!(weightedPercentile(order, values, weights, total, 0.5) > 0)) return null
  return {
    median: weightedPercentile(order, values, weights, total, 0.5),
    p10: weightedPercentile(order, values, weights, total, 0.1),
    p90: weightedPercentile(order, values, weights, total, 0.9)
  }
}

/** D any open error, C any open warning, B only fixed findings, A nothing. */
export function gradeOf(issues: readonly QualityIssue[]): Grade {
  let fixed = false
  let warn = false
  for (const i of issues) {
    if (i.severity === 'info') continue
    if (i.fixed) fixed = true
    else if (i.severity === 'error') return 'D'
    else warn = true
  }
  if (warn) return 'C'
  return fixed ? 'B' : 'A'
}

export interface GradeInput {
  analysis: Analysis
  limits: GradeLimits | null
  validator: ValidatorSummary
}

export function gradeDocument(input: GradeInput): QualityReport {
  const { analysis, validator } = input
  const limits = input.limits ?? NEUTRAL_LIMITS
  const { stats, prims } = analysis
  const issues: QualityIssue[] = []
  // geometry fixes run on static models only
  const editable = !stats.hasSkin && stats.animations === 0

  if (limits.triangleBudgetMax !== null && stats.triangles > limits.triangleBudgetMax) {
    const over = stats.triangles > limits.triangleBudgetMax * 1.5
    issues.push(
      issue(
        'triangles.over_budget',
        over ? 'error' : 'warn',
        {
          zh: `三角面数 ${stats.triangles.toLocaleString('en-US')} 超出预算 ${limits.triangleBudgetMax.toLocaleString('en-US')}`,
          en: `${stats.triangles.toLocaleString('en-US')} triangles exceed the budget of ${limits.triangleBudgetMax.toLocaleString('en-US')}`,
          ja: `三角ポリゴン数 ${stats.triangles.toLocaleString('en-US')} が上限 ${limits.triangleBudgetMax.toLocaleString('en-US')} を超えています`
        },
        stats.triangles,
        limits.triangleBudgetMax,
        editable
      )
    )
  }

  if (stats.triangles >= 1000 && stats.vertices / stats.triangles > 1.5) {
    const ratio = stats.vertices / stats.triangles
    issues.push(
      issue(
        'vertices.high_ratio',
        'info',
        { zh: `顶点 / 三角面比为 ${ratio.toFixed(2)}，UV 或法线切分较多`, en: `Vertex / triangle ratio ${ratio.toFixed(2)}: heavy UV or normal splitting`, ja: `頂点 / 三角ポリゴンの比が ${ratio.toFixed(2)} で、UV や法線による分割が多くなっています` },
        Number(ratio.toFixed(3)),
        1.5,
        false
      )
    )
  }
  if (limits.maxVertsPerMesh !== null && stats.maxMeshVertices > limits.maxVertsPerMesh) {
    issues.push(
      issue(
        'vertices.over_mesh_limit',
        'warn',
        {
          zh: `单个网格有 ${stats.maxMeshVertices.toLocaleString('en-US')} 个顶点，超过 ${limits.maxVertsPerMesh.toLocaleString('en-US')} 的上限`,
          en: `A mesh has ${stats.maxMeshVertices.toLocaleString('en-US')} vertices, above the limit of ${limits.maxVertsPerMesh.toLocaleString('en-US')}`,
          ja: `1 つのメッシュの頂点数が ${stats.maxMeshVertices.toLocaleString('en-US')} で、上限 ${limits.maxVertsPerMesh.toLocaleString('en-US')} を超えています`
        },
        stats.maxMeshVertices,
        limits.maxVertsPerMesh,
        editable
      )
    )
  }

  if (limits.materialsMax !== null && stats.materials > limits.materialsMax) {
    issues.push(
      issue(
        'materials.over_limit',
        'warn',
        { zh: `材质数量 ${stats.materials} 超过上限 ${limits.materialsMax}`, en: `${stats.materials} materials exceed the limit of ${limits.materialsMax}`, ja: `マテリアル数 ${stats.materials} が上限 ${limits.materialsMax} を超えています` },
        stats.materials,
        limits.materialsMax,
        false
      )
    )
  }
  const usedMaterials = new Set<Material>()
  for (const prim of prims) if (prim.material !== null) usedMaterials.add(prim.material)
  let blend = 0
  for (const material of usedMaterials) if (material.getAlphaMode() === 'BLEND') blend++
  if (blend > 0) {
    issues.push(
      issue('materials.blend', 'info', { zh: `${blend} 个材质使用半透明混合，渲染开销较高`, en: `Materials with alpha blending, which costs more to render: ${blend}`, ja: `${blend} 個のマテリアルが半透明ブレンドを使用しています（描画負荷が高くなります）` }, blend, null, false)
    )
  }

  // topology, all LOD0 prims together
  let topology: TopologyReport | null = null
  if (prims.length > 0) {
    const { position, indices } = concatGeometry(prims)
    topology = buildTopology(position, indices).report
    const edges = Math.max(1, topology.totalEdges)
    if (topology.boundaryEdges > 0) {
      issues.push(
        issue('topology.boundary_edges', 'info', { zh: `模型不封闭：${topology.boundaryEdges} 条开放边`, en: `The mesh is not closed: ${topology.boundaryEdges} open edges`, ja: `メッシュが閉じていません：開いたエッジが ${topology.boundaryEdges} 本あります` }, topology.boundaryEdges, 0, false)
      )
    }
    if (topology.nonManifoldEdges > 0) {
      // a large share points at duplicated faces
      const share = topology.nonManifoldEdges / edges
      issues.push(
        issue(
          'topology.non_manifold',
          share > NON_MANIFOLD_WARN_SHARE ? 'warn' : 'info',
          { zh: `${topology.nonManifoldEdges} 条非流形边（占 ${percent(share)}）`, en: `${topology.nonManifoldEdges} non-manifold edges (${percent(share)})`, ja: `非多様体エッジが ${topology.nonManifoldEdges} 本あります（${percent(share)}）` },
          topology.nonManifoldEdges,
          0,
          false
        )
      )
    }
    if (topology.inconsistentEdges / edges > 0.001) {
      issues.push(
        issue(
          'topology.inconsistent_winding',
          'warn',
          { zh: `${topology.inconsistentEdges} 条边两侧的面朝向不一致`, en: `${topology.inconsistentEdges} edges join faces with opposite orientations`, ja: `${topology.inconsistentEdges} 本のエッジで、両側の面の向きが一致していません` },
          topology.inconsistentEdges,
          0,
          false
        )
      )
    }
    if (topology.degenerate > 0) {
      const share = topology.degenerate / Math.max(1, topology.triangles)
      issues.push(
        issue(
          'topology.degenerate',
          share > 0.001 ? 'warn' : 'info',
          { zh: `${topology.degenerate.toLocaleString('en-US')} 个退化三角面（面积为零）`, en: `${topology.degenerate.toLocaleString('en-US')} degenerate (zero-area) triangles`, ja: `面積ゼロの退化した三角ポリゴンが ${topology.degenerate.toLocaleString('en-US')} 個あります` },
          topology.degenerate,
          0,
          editable
        )
      )
    }
    if (topology.inverted) {
      issues.push(issue('topology.inverted', 'error', { zh: '主体的面整体朝内（法线反转）', en: 'The faces of the main body point inward (inverted normals)', ja: 'モデル本体の面が全体的に内側を向いています（法線が反転）' }, null, null, editable))
    }
    if (topology.floaters > 0) {
      issues.push(
        issue('topology.floaters', 'warn', { zh: `发现 ${topology.floaters} 个悬浮碎块`, en: `${topology.floaters} floating fragments found`, ja: `浮いている小さな破片が ${topology.floaters} 個あります` }, topology.floaters, 0, editable)
      )
    }
  }

  // attributes
  let missingNormals = 0
  let missingUv = 0
  let nonFinite = 0
  for (let index = 0; index < prims.length; index++) {
    const prim = prims[index]!
    if (prim.normal === null) missingNormals++
    const sampled = analysis.textureUvs[index]!
    if (materialHasTexture(prim.material)) {
      if (sampled.uv === null || sampled.missing) missingUv++
      else {
        let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity
        for (let i = 0; i < sampled.uv.length; i += 2) {
          const u = sampled.uv[i]!, v = sampled.uv[i + 1]!
          if (u < u0) u0 = u
          if (u > u1) u1 = u
          if (v < v0) v0 = v
          if (v > v1) v1 = v
        }
        if (!(u1 - u0 > 0) && !(v1 - v0 > 0)) missingUv++
      }
    }
    const pos = prim.position
    for (let i = 0; i < pos.length; i++) {
      if (!Number.isFinite(pos[i]!)) {
        nonFinite++
        break
      }
    }
  }
  if (missingNormals > 0) {
    issues.push(issue('attributes.missing_normals', 'warn', { zh: `${missingNormals} 个网格部分缺少法线`, en: `Mesh parts without normals: ${missingNormals}`, ja: `${missingNormals} 個のメッシュ部分に法線がありません` }, missingNormals, 0, editable))
  }
  if (missingUv > 0) {
    issues.push(issue('attributes.missing_uv', 'error', { zh: `${missingUv} 个带贴图的网格部分缺少 UV`, en: `Textured mesh parts without UVs: ${missingUv}`, ja: `テクスチャ付きの ${missingUv} 個のメッシュ部分に UV がありません` }, missingUv, 0, false))
  }
  if (nonFinite > 0) {
    issues.push(issue('attributes.nan', 'error', { zh: '顶点坐标包含无效数值（NaN / Inf）', en: 'Vertex positions contain invalid values (NaN / Inf)', ja: '頂点座標に無効な数値（NaN / Inf）が含まれています' }, nonFinite, 0, editable))
  }

  if (stats.uv0.outOfRangeShare > 0.01) {
    issues.push(
      issue(
        'uv.out_of_range',
        'info',
        { zh: `${percent(stats.uv0.outOfRangeShare)} 的 UV 超出 0–1 范围`, en: `${percent(stats.uv0.outOfRangeShare)} of the UVs lie outside 0–1`, ja: `UV の ${percent(stats.uv0.outOfRangeShare)} が 0–1 の範囲外です` },
        Number(stats.uv0.outOfRangeShare.toFixed(4)),
        0,
        false
      )
    )
  }

  let largest = 0
  let npot = 0
  // without KTX2 / Basis, which cannot be re-encoded (no decoder)
  let largestResizable = 0
  for (const texture of stats.textures) {
    largest = Math.max(largest, texture.width, texture.height)
    if (texture.mimeType !== 'image/ktx2') largestResizable = Math.max(largestResizable, texture.width, texture.height)
    if (texture.width > 0 && (!isPowerOfTwo(texture.width) || !isPowerOfTwo(texture.height))) npot++
  }
  if (limits.textureMaxSize !== null && largest > limits.textureMaxSize) {
    const resizable = largestResizable > limits.textureMaxSize
    issues.push(
      issue(
        'texture.over_size',
        'warn',
        resizable
          ? { zh: `贴图尺寸 ${largest} 像素超过上限 ${limits.textureMaxSize}`, en: `Texture size ${largest} px exceeds the limit of ${limits.textureMaxSize}`, ja: `テクスチャサイズ ${largest} px が上限 ${limits.textureMaxSize} を超えています` }
          : {
              zh: `贴图尺寸 ${largest} 像素超过上限 ${limits.textureMaxSize}，且为 KTX2 / Basis 格式，无法在本地缩小`,
              en: `Texture size ${largest} px exceeds the limit of ${limits.textureMaxSize}. It is KTX2 / Basis, so it cannot be resized locally`,
              ja: `テクスチャサイズ ${largest} px が上限 ${limits.textureMaxSize} を超えています。KTX2 / Basis 形式のため、ローカルでは縮小できません`
            },
        largest,
        limits.textureMaxSize,
        resizable
      )
    )
  }
  if (npot > 0) {
    issues.push(issue('texture.npot', 'info', { zh: `${npot} 张贴图的尺寸不是 2 的幂`, en: `Textures whose size is not a power of two: ${npot}`, ja: `${npot} 枚のテクスチャのサイズが 2 のべき乗ではありません` }, npot, 0, false))
  }

  const texelDensity = measureTexelDensity(analysis)
  if (texelDensity !== null) {
    if (limits.minTexelDensityPxPerM !== null && texelDensity.median < limits.minTexelDensityPxPerM) {
      issues.push(
        issue(
          'texture.low_texel_density',
          'warn',
          {
            zh: `贴图密度中位数 ${Math.round(texelDensity.median)} px/m 低于 ${limits.minTexelDensityPxPerM} px/m`,
            en: `Median texel density ${Math.round(texelDensity.median)} px/m is below ${limits.minTexelDensityPxPerM} px/m`,
            ja: `テクスチャ密度の中央値 ${Math.round(texelDensity.median)} px/m が ${limits.minTexelDensityPxPerM} px/m を下回っています`
          },
          Math.round(texelDensity.median),
          limits.minTexelDensityPxPerM,
          false
        )
      )
    }
    if (texelDensity.p10 > 0 && texelDensity.p90 / texelDensity.p10 > 4) {
      const spread = texelDensity.p90 / texelDensity.p10
      issues.push(
        issue(
          'texture.uneven_texel_density',
          'info',
          { zh: `贴图密度不均匀（高低相差 ${spread.toFixed(1)} 倍）`, en: `Uneven texel density (${spread.toFixed(1)}× between dense and sparse areas)`, ja: `テクスチャ密度にムラがあります（密な部分と疎な部分で ${spread.toFixed(1)} 倍の差）` },
          Number(spread.toFixed(2)),
          4,
          false
        )
      )
    }
  }

  const longest = Math.max(stats.size[0], stats.size[1], stats.size[2])
  if (stats.triangles > 0 && (longest < 0.01 || longest > 100)) {
    issues.push(
      issue(
        'bounds.implausible',
        'warn',
        { zh: `模型最长边为 ${longest.toPrecision(3)} 米，尺寸不合理`, en: `The longest side is ${longest.toPrecision(3)} m, which is not a plausible size`, ja: `モデルの最長辺が ${longest.toPrecision(3)} m で、サイズが不自然です` },
        Number(longest.toPrecision(6)),
        longest < 0.01 ? 0.01 : 100,
        true
      )
    )
  }

  if (stats.hasSkin) {
    if (limits.bonesMax !== null && stats.bones > limits.bonesMax) {
      issues.push(
        issue('skin.too_many_bones', 'warn', { zh: `骨骼数量 ${stats.bones} 超过上限 ${limits.bonesMax}`, en: `${stats.bones} bones exceed the limit of ${limits.bonesMax}`, ja: `ボーン数 ${stats.bones} が上限 ${limits.bonesMax} を超えています` }, stats.bones, limits.bonesMax, false)
      )
    }
    const influences = limits.influencesMax ?? DEFAULT_INFLUENCES
    if (stats.maxInfluences > influences) {
      issues.push(
        issue(
          'skin.too_many_influences',
          'warn',
          { zh: `单个顶点最多受 ${stats.maxInfluences} 根骨骼影响，超过上限 ${influences}`, en: `Up to ${stats.maxInfluences} bones influence one vertex, above the limit of ${influences}`, ja: `1 頂点あたり最大 ${stats.maxInfluences} 本のボーンが影響しており、上限 ${influences} を超えています` },
          stats.maxInfluences,
          influences,
          true
        )
      )
    }
  }

  if (validator.errors > 0) {
    const codes = validator.errorCodes.slice(0, 3).join(', ')
    issues.push(
      issue(
        'validator.errors',
        'error',
        { zh: `glTF 校验发现 ${validator.errors} 个错误（${codes}）`, en: `Errors found by the glTF validation: ${validator.errors} (${codes})`, ja: `glTF の検証で ${validator.errors} 件のエラーが見つかりました（${codes}）` },
        validator.errors,
        0,
        false
      )
    )
  }

  return {
    grade: gradeOf(issues),
    stats,
    issues,
    topology,
    texelDensity: texelDensity === null ? null : { median: Math.round(texelDensity.median * 10) / 10 },
    validator
  }
}

/** Graded by a share of the edges or triangles. Decimation raises it without adding a defect. */
const SHARE_GRADED: ReadonlyArray<{ code: QualityIssueCode; count: (topology: TopologyReport) => number }> = [
  { code: 'topology.non_manifold', count: (t) => t.nonManifoldEdges },
  { code: 'topology.inconsistent_winding', count: (t) => t.inconsistentEdges },
  { code: 'topology.degenerate', count: (t) => t.degenerate }
]

/** Findings that are gone get `fixed: true`. Share-graded ones stay `info` when their count did not rise. */
export function markFixed(before: QualityReport, after: QualityReport): QualityReport {
  const warnedBefore = new Set(before.issues.filter((i) => i.severity !== 'info').map((i) => i.code))
  const current = after.issues.map((found) => {
    if (found.severity !== 'warn' || warnedBefore.has(found.code)) return found
    const rule = SHARE_GRADED.find((r) => r.code === found.code)
    if (rule === undefined || before.topology === null || after.topology === null) return found
    return rule.count(after.topology) <= rule.count(before.topology) ? { ...found, severity: 'info' as const } : found
  })
  const open = new Set(current.map((i) => i.code))
  const fixed: QualityIssue[] = []
  for (const i of before.issues) {
    if (i.severity === 'info' || open.has(i.code)) continue
    fixed.push({ ...i, fixed: true })
  }
  const issues = [...current, ...fixed]
  return { ...after, issues, grade: gradeOf(issues) }
}
