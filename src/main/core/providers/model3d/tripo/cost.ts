// Tripo list prices in credits: a base per model series and input kind plus one add-on per option.

import type { LocalizedText } from '@shared/common'
import type { CloudRequest, ConvertRequest, CostEstimate, CostLine, GenerateRequest, TextureQuality } from '@shared/domain/provider'
import { line, listPriceEstimate } from '../shared/cost'
import { MODEL_P1, MODEL_P2, MODEL_V35 } from './wire'

type Series = 'H' | 'H35' | 'P1' | 'P2'

/** Untextured. H3.5 is at its preview price (h35-model page, 2026-12). */
const GENERATION_BASE: Record<Series, { text: number; image: number }> = {
  H: { text: 10, image: 20 },
  H35: { text: 30, image: 30 },
  P1: { text: 30, image: 40 },
  P2: { text: 100, image: 100 }
}

const TEXTURE_PRICE: Record<TextureQuality, number> = { fast: 10, standard: 10, detailed: 20, extreme: 30 }

const ADDON_GEOMETRY_DETAILED = 20
const ADDON_QUAD = 5
const ADDON_LOW_POLY = 10
const ADDON_PARTS = 20
const ADDON_GEOMETRY_DETAILED_H35 = 15
const ADDON_PARTS_H35 = 30

const CONVERT_BASIC = 5
const CONVERT_ADVANCED = 10
const REMESH_RETOPOLOGY = 30
const REMESH_DECIMATE = 10
const SEGMENT = 40
const RIG = 25
const ANIMATION_EACH = 10

const TEXTURE_TIER_LABEL: Record<TextureQuality, LocalizedText> = {
  fast: { zh: '贴图（极速）', en: 'Texture (fast)', ja: 'テクスチャ（高速）' },
  standard: { zh: '贴图（标准）', en: 'Texture (standard)', ja: 'テクスチャ（標準）' },
  detailed: { zh: '贴图（高清）', en: 'Texture (HD)', ja: 'テクスチャ（高精細）' },
  extreme: { zh: '贴图（8K）', en: 'Texture (8K)', ja: 'テクスチャ（8K）' }
}

function seriesOf(model: string): Series {
  return model === MODEL_P1 ? 'P1' : model === MODEL_P2 ? 'P2' : model === MODEL_V35 ? 'H35' : 'H'
}

function generationLines(r: GenerateRequest): CostLine[] {
  const p = r.params
  const series = seriesOf(p.model)
  const base = GENERATION_BASE[series][r.op === 'text_to_3d' ? 'text' : 'image']
  const seriesName: LocalizedText = series === 'H35' ? { zh: 'H3.5', en: 'H3.5', ja: 'H3.5' } : { zh: `${series} 系列`, en: `${series} series`, ja: `${series} シリーズ` }
  const input: LocalizedText =
    r.op === 'text_to_3d' ? { zh: '文生 3D', en: 'Text to 3D', ja: 'テキストから 3D' } : r.op === 'image_to_3d' ? { zh: '图生 3D', en: 'Image to 3D', ja: '画像から 3D' } : { zh: '多视图生 3D', en: 'Multi-view to 3D', ja: 'マルチビューから 3D' }
  const lines = [line(r.op, base, { zh: `${input.zh}（${seriesName.zh}，白模）`, en: `${input.en} (${seriesName.en}, untextured)`, ja: `${input.ja}（${seriesName.ja}、クレイ）` })]
  // PBR is included in the textured price, `generate_parts` forces both off
  if ((p.texture || p.pbr) && !p.parts) lines.push(line(r.op, TEXTURE_PRICE[p.textureQuality], TEXTURE_TIER_LABEL[p.textureQuality]))
  if (p.geometryQuality === 'detailed') lines.push(line(r.op, series === 'H35' ? ADDON_GEOMETRY_DETAILED_H35 : ADDON_GEOMETRY_DETAILED, { zh: '超清几何', en: 'Ultra geometry', ja: '超高精細ジオメトリ' }))
  if (p.topology === 'quad') lines.push(line(r.op, ADDON_QUAD, { zh: '四边面', en: 'Quad topology', ja: '四角ポリゴン' }))
  if (p.lowPoly) lines.push(line(r.op, ADDON_LOW_POLY, { zh: '智能低模', en: 'Smart low-poly', ja: 'スマートローポリ' }))
  if (p.parts) lines.push(line(r.op, series === 'H35' ? ADDON_PARTS_H35 : ADDON_PARTS, { zh: '分部件生成', en: 'Parts', ja: 'パーツ分け生成' }))
  return lines
}

/**
 * 5 credits for a plain format change, 10 with one of the eight keys of the pricing page.
 * Other options are not on the page: shown as 5–10, estimated at 10.
 */
function convertLine(r: ConvertRequest): CostLine {
  const threshold = r.extra['flatten_bottom_threshold']
  const pricedKeys =
    r.quad ||
    r.targetFaces !== null ||
    r.flattenBottom ||
    r.pivotToBottomCenter ||
    r.scaleFactor !== 1 ||
    (r.textureSize !== null && r.textureSize !== 4096) ||
    // JPEG is the documented default, except for FBX in the older docs
    (r.textureFormat === 'png' && r.format !== 'fbx') ||
    (typeof threshold === 'number' && threshold !== 0.01)
  if (pricedKeys) return line('convert', CONVERT_ADVANCED, { zh: '格式转换（高级选项）', en: 'Convert (advanced options)', ja: '形式変換（詳細オプション）' })
  const otherOptions =
    r.format === 'fbx' ||
    r.forwardAxis !== null ||
    !r.withAnimation ||
    r.animateInPlace ||
    r.packUv ||
    !r.bake ||
    Object.values(r.extra).some((v) => v !== null)
  if (otherOptions) return line('convert', CONVERT_ADVANCED, { zh: '格式转换（含附加选项，5–10）', en: 'Convert (with options, 5–10)', ja: '形式変換（追加オプション付き、5–10）' }, CONVERT_BASIC, CONVERT_ADVANCED)
  return line('convert', CONVERT_BASIC, { zh: '格式转换（仅格式）', en: 'Convert (format only)', ja: '形式変換（形式のみ）' })
}

function linesFor(r: CloudRequest): CostLine[] {
  switch (r.op) {
    case 'text_to_3d':
    case 'image_to_3d':
    case 'multiview_to_3d':
      return generationLines(r)
    case 'texture':
      return [line('texture', TEXTURE_PRICE[r.textureQuality], TEXTURE_TIER_LABEL[r.textureQuality])]
    case 'remesh':
      return r.mode === 'retopology'
        ? [line('remesh', REMESH_RETOPOLOGY, { zh: '智能重拓扑', en: 'Smart retopology', ja: 'スマートリトポロジー' })]
        : [line('remesh', REMESH_DECIMATE, { zh: '减面', en: 'Decimation', ja: 'ポリゴン削減' })]
    case 'rig':
      return [line('rig', RIG, { zh: '自动绑骨', en: 'Auto rig', ja: '自動リギング' })]
    case 'animate': {
      const count = new Set(r.animations).size
      return [line('animate', ANIMATION_EACH * count, { zh: `动作重定向 × ${count}`, en: `Retarget × ${count}`, ja: `モーションのリターゲット × ${count}` })]
    }
    case 'convert':
      return [convertLine(r)]
    case 'segment':
      return [line('segment', SEGMENT, { zh: '模型分割', en: 'Segmentation', ja: 'モデル分割' })]
  }
}

export function estimateTripoCost(requests: readonly CloudRequest[]): CostEstimate {
  return listPriceEstimate('tripo', requests.flatMap(linesFor))
}
