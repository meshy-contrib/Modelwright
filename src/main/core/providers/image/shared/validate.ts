import type { LocalizedText } from '@shared/common'
import { charCount } from '../../model3d/shared/issues'
import type { ImageRunRequest } from '../types'

export interface ImageIssue {
  code: string
  message: LocalizedText
}

export function descriptorIssues(run: ImageRunRequest): ImageIssue[] {
  const issues: ImageIssue[] = []
  const { request, refs, model } = run
  const name = model.label

  if (request.task === 'edit') {
    if (model.maxRefs === 0) {
      issues.push({
        code: 'model_takes_no_refs',
        message: {
          zh: `${name.zh} 仅支持文生图，不接受参考图。请更换支持参考图的模型。`,
          en: `${name.en} is text-to-image only and takes no reference image. Pick a model that accepts references.`,
          ja: `${name.ja} はテキストからの画像生成専用で、参考画像を受け付けません。参考画像に対応したモデルに切り替えてください。`
        }
      })
    } else if (refs.length === 0) {
      issues.push({
        code: 'refs_required',
        message: { zh: '此操作至少需要一张参考图。', en: 'This operation needs at least one reference image.', ja: 'この操作には参考画像が 1 枚以上必要です。' }
      })
    } else if (refs.length > model.maxRefs) {
      issues.push({
        code: 'too_many_refs',
        message: {
          zh: `${name.zh} 最多接受 ${model.maxRefs} 张参考图，当前有 ${refs.length} 张。请移除多余的参考图。`,
          en: `Too many reference images for ${name.en}: ${refs.length} attached, ${model.maxRefs} allowed. Remove the extra ones.`,
          ja: `${name.ja} が受け付ける参考画像は最大 ${model.maxRefs} 枚ですが、現在 ${refs.length} 枚あります。余分な参考画像を取り除いてください。`
        }
      })
    }
    if (request.template === 'multiview_native' && !model.nativeTemplates.includes('multiview_native')) {
      issues.push({
        code: 'template_unsupported',
        message: {
          zh: `${name.zh} 不支持原生四视图。请改用「四视图设定图」。`,
          en: `${name.en} has no native four-view generation. Use “Four-view sheet” instead.`,
          ja: `${name.ja} はネイティブ四面図に対応していません。「四面図の設定画」を使ってください。`
        }
      })
    }
  }

  if (run.prompt.trim().length === 0 && !(request.task === 'edit' && request.template === 'multiview_native')) {
    issues.push({ code: 'prompt_empty', message: { zh: '提示词不能为空。', en: 'The prompt must not be empty.', ja: 'プロンプトを入力してください。' } })
  }
  const promptChars = charCount(run.prompt)
  if (model.maxPromptChars !== null && promptChars > model.maxPromptChars) {
    issues.push({
      code: 'prompt_too_long',
      message: {
        zh: `提示词共 ${promptChars} 个字符，超过 ${name.zh} 的上限 ${model.maxPromptChars}。请缩短描述。`,
        en: `The prompt has ${promptChars} characters; ${name.en} accepts ${model.maxPromptChars}. Shorten it.`,
        ja: `プロンプトが ${promptChars} 文字あり、${name.ja} の上限 ${model.maxPromptChars} 文字を超えています。説明を短くしてください。`
      }
    })
  }

  if (request.count > model.maxCount) {
    issues.push({
      code: 'count_too_high',
      message: {
        zh: `${name.zh} 每次最多生成 ${model.maxCount} 张，当前请求 ${request.count} 张。请减少数量。`,
        en: `Too many images per request for ${name.en}: ${request.count} requested, ${model.maxCount} allowed. Lower the count.`,
        ja: `${name.ja} が 1 回に生成できるのは最大 ${model.maxCount} 枚ですが、現在 ${request.count} 枚が指定されています。枚数を減らしてください。`
      }
    })
  }
  if (!model.tiers.includes(request.resolutionTier)) {
    issues.push({
      code: 'tier_unsupported',
      message: {
        zh: `${name.zh} 不支持 ${request.resolutionTier} 分辨率，可选：${model.tiers.join(' / ')}。`,
        en: `${name.en} does not offer the ${request.resolutionTier} tier. Available: ${model.tiers.join(' / ')}.`,
        ja: `${name.ja} は ${request.resolutionTier} の解像度に対応していません。選択できる解像度：${model.tiers.join(' / ')}。`
      }
    })
  }
  if (!model.aspectRatios.includes(request.aspectRatio)) {
    issues.push({
      code: 'aspect_unsupported',
      message: {
        zh: `${name.zh} 不支持 ${request.aspectRatio} 画幅，可选：${model.aspectRatios.join(' / ')}。`,
        en: `${name.en} does not offer the ${request.aspectRatio} aspect ratio. Available: ${model.aspectRatios.join(' / ')}.`,
        ja: `${name.ja} は ${request.aspectRatio} のアスペクト比に対応していません。選択できるアスペクト比：${model.aspectRatios.join(' / ')}。`
      }
    })
  }

  const spec = model.refImage
  if (spec !== null) {
    refs.forEach((ref, index) => {
      const n = index + 1
      if (spec.aspect !== null && ref.height > 0) {
        const ratio = ref.width / ref.height
        if (ratio < spec.aspect.min || ratio > spec.aspect.max) {
          issues.push({
            code: 'ref_aspect',
            message: {
              zh: `第 ${n} 张参考图过于细长（${ref.width}×${ref.height}），${name.zh} 不接受。请裁剪或补边，使其更接近方形。`,
              en: `Reference ${n} is too elongated (${ref.width}×${ref.height}) for ${name.en}. Crop or pad it closer to a square.`,
              ja: `${n} 枚目の参考画像は細長すぎるため（${ref.width}×${ref.height}）、${name.ja} は受け付けません。正方形に近くなるようにトリミングするか、余白を足してください。`
            }
          })
        }
      }
    })
  }

  return issues
}

export function alphaInputIssue(run: ImageRunRequest): ImageIssue | null {
  const { model } = run
  if (run.request.background !== 'transparent' || model.transparent !== 'native-i2i-alpha-input') return null
  const single = run.refs.length === 1 ? run.refs[0] : undefined
  if (run.request.task === 'edit' && single && single.hasAlpha && single.mime !== 'image/jpeg') return null
  return {
    code: 'transparent_needs_alpha_input',
    message: {
      zh: `${model.label.zh} 输出透明背景时，需要恰好一张带透明通道的 PNG 参考图。也可以改用白色背景，生成后在本地抠图。`,
      en: `${model.label.en} needs exactly one reference PNG with an alpha channel to output a transparent background. Or use a white background and remove it locally afterwards.`,
      ja: `${model.label.ja} で背景を透過にするには、アルファチャンネル付きの PNG 参考画像がちょうど 1 枚必要です。背景を白にして、生成後にローカルで切り抜くこともできます。`
    }
  }
}

export function wantsNativeAlpha(run: ImageRunRequest): boolean {
  if (run.request.background !== 'transparent') return false
  if (run.model.transparent === 'native') return true
  if (run.model.transparent === 'native-i2i-alpha-input') return alphaInputIssue(run) === null
  return false
}
