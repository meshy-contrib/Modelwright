// Meshy list prices in credits (docs.meshy.ai/api/pricing, 2026-10). The actual cost is `consumed_credits`.

import { shortLabel } from '@shared/common'
import type { CloudRequest, CostEstimate, CostLine, GenerationParams } from '@shared/domain/provider'
import { line, listPriceEstimate } from '../shared/cost'
import { CREDITS, MESHY_ID, meshyModel } from './catalog'
import type { MeshyModelFacts } from './catalog'

/** Ultra geometry pass (+5); the explicit extra wins over the normalised quality. */
function ultraGeometry(params: GenerationParams, model: MeshyModelFacts): boolean {
  if (!model.ultraGeometry) return false
  const extra = params.extra.geometry_resolution
  if (typeof extra === 'string') return extra === '2k' || extra === '4k'
  return params.geometryQuality === 'detailed'
}

export function estimateMeshyCost(requests: readonly CloudRequest[]): CostEstimate {
  const lines: CostLine[] = []
  let unpriced = false

  for (const request of requests) {
    switch (request.op) {
      case 'text_to_3d':
      case 'image_to_3d':
      case 'multiview_to_3d': {
        const params = request.params
        const model = meshyModel(params.model)
        if (model === undefined) {
          unpriced = true
          break
        }
        const name = shortLabel(model.label)
        const textured = params.texture || params.pbr
        const eightK = params.textureQuality === 'extreme'
        if (request.op === 'text_to_3d') {
          lines.push(line(request.op, model.meshCredits, { zh: `文生 3D 预览（几何，${name.zh}）`, en: `Text-to-3D preview (geometry, ${name.en})`, ja: `テキストから 3D のプレビュー（ジオメトリ、${name.ja}）` }))
          if (textured) {
            lines.push(
              line(request.op, eightK ? CREDITS.texture8k : CREDITS.texture2k4k, {
                zh: `文生 3D 精修（贴图 ${eightK ? '8K' : '2K / 4K'}）`,
                en: `Text-to-3D refine (${eightK ? '8K' : '2K / 4K'} texture)`,
                ja: `テキストから 3D の仕上げ（${eightK ? '8K' : '2K / 4K'} テクスチャ）`
              })
            )
          }
        } else {
          const texturedCredits = eightK && model.textured8kCredits !== null ? model.textured8kCredits : model.textured2k4kCredits
          const what = request.op === 'image_to_3d' ? { zh: '图生 3D', en: 'Image-to-3D', ja: '画像から 3D' } : { zh: '多图生 3D', en: 'Multi-image-to-3D', ja: 'マルチ画像から 3D' }
          lines.push(
            line(request.op, textured ? texturedCredits : model.meshCredits, {
              zh: `${what.zh}（${textured ? '含贴图' : '仅几何'}，${name.zh}）`,
              en: `${what.en} (${textured ? 'textured' : 'mesh only'}, ${name.en})`,
              ja: `${what.ja}（${textured ? 'テクスチャ付き' : 'ジオメトリのみ'}、${name.ja}）`
            })
          )
        }
        if (ultraGeometry(params, model)) {
          lines.push(line(request.op, CREDITS.ultraGeometry, { zh: 'Ultra 几何精度附加', en: 'Ultra geometry surcharge', ja: 'Ultra ジオメトリ精度の加算' }))
        }
        break
      }
      case 'texture': {
        const eightK = request.textureQuality === 'extreme'
        lines.push(line('texture', eightK ? CREDITS.texture8k : CREDITS.texture2k4k, { zh: `重新贴图（${eightK ? '8K' : '2K / 4K'}）`, en: `Retexture (${eightK ? '8K' : '2K / 4K'})`, ja: `テクスチャの再生成（${eightK ? '8K' : '2K / 4K'}）` }))
        break
      }
      case 'remesh':
        lines.push(line('remesh', CREDITS.remesh, { zh: '重拓扑', en: 'Remesh', ja: 'リトポロジー' }))
        break
      case 'convert':
        // with a new topology or face count the conversion runs, and is billed, as a remesh
        if (request.quad || request.targetFaces !== null) {
          lines.push(line('convert', CREDITS.remesh, { zh: '格式转换（含重拓扑）', en: 'Convert (with remesh)', ja: '形式変換（リトポロジーを含む）' }))
        } else {
          lines.push(line('convert', CREDITS.convert, { zh: '格式转换', en: 'Convert', ja: '形式変換' }))
        }
        break
      case 'rig':
        lines.push(line('rig', CREDITS.rig, { zh: '自动绑骨', en: 'Auto-rigging', ja: '自動リギング' }))
        break
      case 'animate': {
        if (request.textMotion != null) {
          lines.push(line('animate', CREDITS.textMotionPrime, { zh: '① 文字生成动作片段', en: '① Text to motion clip', ja: '① 文章からモーションクリップを生成' }))
          lines.push(line('animate', CREDITS.motionApply, { zh: '② 将片段应用到绑骨', en: '② Apply the clip to the rig', ja: '② クリップをリギングに適用' }))
          break
        }
        const count = new Set(request.animations).size
        lines.push(line('animate', CREDITS.animation * count, { zh: `动画（${count} 个动作 × ${CREDITS.animation}）`, en: `Animation (${count} motions × ${CREDITS.animation})`, ja: `アニメーション（${count} 個のモーション × ${CREDITS.animation}）` }))
        break
      }
      case 'segment':
        unpriced = true
        break
    }
  }

  return listPriceEstimate(MESHY_ID, lines, unpriced)
}
