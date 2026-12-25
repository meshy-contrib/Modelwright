// List prices on TokenHub in 积分 (/document/product/1823/130055, 2026-12). Jobs without a usable result are not billed.

import type { CloudRequest, CostEstimate, CostLine, GenerateRequest } from '@shared/domain/provider'
import { line, listPriceEstimate } from '../shared/cost'
import { CREDITS, CREDITS_36, HUNYUAN_ID, hunyuanModel } from './catalog'
import { TEXT_MOTION_PRESET } from './motions'

function generationLines(request: GenerateRequest): CostLine[] | null {
  const p = request.params
  const model = hunyuanModel(p.model)
  if (model === undefined) return null
  const textured = p.texture || p.pbr || p.lowPoly
  const lines: CostLine[] = []

  if (model.kind === 'express') {
    lines.push(line(request.op, CREDITS.express, { zh: '混元 3D 极速版', en: 'HY-3D Express', ja: 'HY-3D 高速版' }))
    if (p.pbr && textured) lines.push(line(request.op, CREDITS.expressPbr, { zh: 'PBR 材质', en: 'PBR materials', ja: 'PBR マテリアル' }))
    return lines
  }

  if (model.flatPrice) {
    const table = request.op === 'text_to_3d' ? CREDITS_36.text : CREDITS_36.image
    const eightK = textured && p.textureQuality === 'extreme'
    const amount = !textured ? table.Geometry : eightK ? table.Normal8k : table.Normal
    const kind = !textured ? { zh: '白模', en: 'geometry only', ja: 'クレイ' } : eightK ? { zh: '带 8K 贴图', en: 'textured, 8K', ja: '8K テクスチャ付き' } : { zh: '带贴图', en: 'textured', ja: 'テクスチャ付き' }
    lines.push(line(request.op, amount, { zh: `混元 3D 3.6（${kind.zh}）`, en: `HY-3D 3.6 (${kind.en})`, ja: `HY-3D 3.6（${kind.ja}）` }))
    return lines
  }

  const sketch = p.extra['sketch'] === true
  const type = sketch ? 'Sketch' : p.lowPoly ? 'LowPoly' : textured ? 'Normal' : 'Geometry'
  const typeLabel = {
    LowPoly: { zh: '智能拓扑低模', en: 'LowPoly', ja: 'スマートトポロジーのローポリ' },
    Normal: { zh: '带贴图', en: 'textured', ja: 'テクスチャ付き' },
    Geometry: { zh: '白模', en: 'geometry only', ja: 'クレイ' },
    Sketch: { zh: '草图模式', en: 'sketch', ja: 'スケッチモード' }
  }[type]
  lines.push(line(request.op, CREDITS.pro[type], { zh: `混元 3D ${model.id.replace('hy-3d-', '')}（${typeLabel.zh}）`, en: `HY-3D ${model.id.replace('hy-3d-', '')} (${typeLabel.en})`, ja: `HY-3D ${model.id.replace('hy-3d-', '')}（${typeLabel.ja}）` }))
  if (request.op === 'multiview_to_3d') lines.push(line(request.op, CREDITS.proMultiView, { zh: '多视图输入', en: 'Multi-view input', ja: 'マルチビュー入力' }))
  // "Geometry … enable_pbr 参数不生效"
  if (p.pbr && type !== 'Geometry') lines.push(line(request.op, CREDITS.proPbr, { zh: 'PBR 材质', en: 'PBR materials', ja: 'PBR マテリアル' }))
  // custom face_count is an add-on; LowPoly ignores it
  if (p.targetFaces !== null && type !== 'LowPoly') lines.push(line(request.op, CREDITS.proFaceCount, { zh: '自定义面数', en: 'Custom face count', ja: 'ポリゴン数の指定' }))
  if (p.alsoFormats.length > 0) lines.push(line(request.op, CREDITS.proResultFormat, { zh: '附加输出格式', en: 'Extra output format', ja: '追加の出力形式' }))
  return lines
}

export function estimateHunyuanCost(requests: readonly CloudRequest[]): CostEstimate {
  const lines: CostLine[] = []
  let unpriced = false

  for (const request of requests) {
    switch (request.op) {
      case 'text_to_3d':
      case 'image_to_3d':
      case 'multiview_to_3d': {
        const generation = generationLines(request)
        if (generation === null) unpriced = true
        else lines.push(...generation)
        break
      }
      case 'texture':
        lines.push(line('texture', CREDITS.texture, { zh: '纹理生成', en: 'Texture generation', ja: 'テクスチャ生成' }))
        break
      case 'remesh':
        lines.push(line('remesh', CREDITS.retopology, { zh: '智能拓扑', en: 'Smart topology', ja: 'スマートトポロジー' }))
        break
      case 'rig':
        lines.push(line('rig', CREDITS.rig, { zh: '绑骨蒙皮', en: 'Auto-rigging', ja: 'リギングとスキン' }))
        break
      case 'animate': {
        for (const id of new Set(request.animations)) {
          if (id === TEXT_MOTION_PRESET) lines.push(line('animate', CREDITS.motion, { zh: '文字生成动作', en: 'Text to motion', ja: '文章からのモーション生成' }))
          else lines.push(line('animate', CREDITS.rig, { zh: '预设动作（绑骨 + 动作）', en: 'Preset motion (rig + motion)', ja: 'プリセットモーション（リギング + モーション）' }))
        }
        break
      }
      case 'convert':
        lines.push(line('convert', CREDITS.convert, { zh: '模型格式转换', en: 'Format conversion', ja: 'モデル形式の変換' }))
        break
      case 'segment':
        unpriced = true
        break
    }
  }

  return listPriceEstimate(HUNYUAN_ID, lines, unpriced)
}
