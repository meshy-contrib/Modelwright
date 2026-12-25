// Brief (+ images) -> DirectorResult, from templates alone or with an LLM for the creative parts.
// `auto` mode falls back to the templates and reports why in `fallback`.

import { readFile } from 'node:fs/promises'
import sharp from 'sharp'
import { AppFailure, appError, toAppError } from '@shared/common'
import type { ImageId, LocalizedText, Logger } from '@shared/common'
import type { ConceptEditRequest } from '@shared/domain/image'
import type { PlatformId } from '@shared/domain/preset'
import type { DirectorRequest, DirectorResult, DirectorWarning, PromptTemplateSet } from '@shared/domain/prompt'
import type { LlmProviderId } from '@shared/domain/provider'
import type { SecretSlot } from '@shared/domain/settings'
import { PROMPT_TEMPLATES } from '@shared/data/prompts'
import type { ProviderRegistry } from '../../services'
import type { SettingsStore } from '../../settings/types'
import type { Library } from '../library/types'
import type { PresetService } from '../presets/types'
import { CHAT_PROFILE_TRAITS } from '../providers/llm/openai-compat/catalog'
import type { LlmContentPart, LlmContext, LlmImage, LlmProvider } from '../providers/llm/types'
import type { DirectorEnv } from './compose'
import { expandConcept } from './expand'
import { mapDirectorOutput } from './mapping'
import { composeOffline } from './offline'
import { DIRECTOR_SCHEMA_NAME, DIRECTOR_SYSTEM_PROMPT, directorOutputSchema } from './schema'
import type { ExpandedConceptPrompt, PromptDirector } from './types'

export interface PromptDirectorDeps {
  settings: Pick<SettingsStore, 'get'>
  providers: Pick<ProviderRegistry, 'llm' | 'llmContext' | 'catalog'>
  library: Pick<Library, 'getImage' | 'abs'>
  presets: Pick<PresetService, 'resolve' | 'tables'>
  log: Logger
}

/** long edge in px */
const REVIEW_IMAGE_EDGE = 1568
/** tokens for the JSON, plus room per reviewed image */
const OUTPUT_TOKENS = { base: 4_000, perImage: 700 }

const SECRET_SLOT: Record<LlmProviderId, SecretSlot> = { anthropic: 'llm.anthropic', 'openai-compat': 'llm.openai-compat' }

const PLATFORM_FOR_LLM: Record<PlatformId, 'mobile' | 'pc_console' | 'vr' | 'web'> = {
  mobile_low: 'mobile',
  mobile_mid: 'mobile',
  mobile_high: 'mobile',
  pc_console: 'pc_console',
  vr_standalone: 'vr',
  vr_pc: 'vr',
  webgl: 'web',
  showcase: 'pc_console'
}

export function createPromptDirector(deps: PromptDirectorDeps): PromptDirector {
  const log = deps.log.child('director')
  const env: DirectorEnv = {
    presets: deps.presets,
    providers: deps.providers,
    defaultStyle: () => deps.settings.get().defaults.preset.style
  }

  async function configuredLlm(): Promise<{ id: LlmProviderId; provider: LlmProvider; ctx: LlmContext } | null> {
    const llm = deps.settings.get().llm
    const id = llm.defaultProvider
    if (id === null) return null
    const provider = deps.providers.llm(id)
    const ctx = deps.providers.llmContext(id, new AbortController().signal)
    const key = await ctx.secrets.get(SECRET_SLOT[id])
    // a local runtime (Ollama) needs no key
    const keyOptional = id === 'openai-compat' && CHAT_PROFILE_TRAITS[llm.openaiCompat.profile]?.keyOptional === true
    return key || keyOptional ? { id, provider, ctx } : null
  }

  async function loadReviewImage(imageId: ImageId): Promise<LlmImage> {
    const stored = deps.library.getImage(imageId)
    if (!stored) {
      throw new AppFailure(appError('not_found', `Image ${imageId} is not in the library. Choose another image.`, { messageZh: '要评审的图片已不在资产库中，请重新选择', messageJa: 'レビューする画像がライブラリにありません。もう一度選んでください。' }))
    }
    // read into memory: sharp keeps a handle on files it opens
    const pipeline = sharp(await readFile(deps.library.abs(stored.path)), { failOn: 'none' })
      .rotate()
      .resize(REVIEW_IMAGE_EDGE, REVIEW_IMAGE_EDGE, { fit: 'inside', withoutEnlargement: true })
    // PNG keeps alpha, JPEG saves tokens
    const data = stored.hasAlpha ? await pipeline.png().toBuffer() : await pipeline.jpeg({ quality: 90 }).toBuffer()
    return { mime: stored.hasAlpha ? 'image/png' : 'image/jpeg', data: new Uint8Array(data) }
  }

  async function directWithLlm(request: DirectorRequest, llm: { id: LlmProviderId; provider: LlmProvider; ctx: LlmContext }): Promise<DirectorResult> {
    const { id, provider, ctx } = llm
    const extraWarnings: DirectorWarning[] = []

    let model: string | null = null
    let reviewed: ImageId[] = request.imageIds
    if (reviewed.length > 0 && !provider.supportsVision(ctx, null)) {
      const visionModel = id === 'openai-compat' ? deps.settings.get().llm.openaiCompat.visionModel : null
      if (visionModel && provider.supportsVision(ctx, visionModel)) {
        model = visionModel
      } else {
        const message: LocalizedText = {
          zh: '当前大模型不支持图片输入，已跳过图片评审。可在「设置 → 概念图与提示词 → 提示词大模型」中指定一个视觉模型。',
          en: 'The current LLM takes no image input, so the image review was skipped. Set a vision model in Settings → Images & prompts → Prompt LLM.',
          ja: '現在の LLM は画像入力に対応していないため、画像のレビューをスキップしました。「設定 → 画像とプロンプト → プロンプト用 LLM」でビジョンモデルを指定できます。'
        }
        if (request.brief.trim().length === 0) throw new AppFailure(appError('validation', message.en, { messageZh: message.zh, messageJa: message.ja }))
        reviewed = []
        extraWarnings.push({ code: 'other', message })
      }
    }

    const user: LlmContentPart[] = []
    for (const imageId of reviewed) user.push({ type: 'image', image: await loadReviewImage(imageId) })
    user.push({
      type: 'text',
      text: JSON.stringify({
        brief: request.brief,
        target_platform: PLATFORM_FOR_LLM[request.platform],
        preferred_style: request.style,
        asset_type_hint: request.assetType,
        engine: 'unity',
        image_count: reviewed.length
      })
    })

    const response = await provider.structured(
      {
        model,
        system: DIRECTOR_SYSTEM_PROMPT,
        user,
        schema: directorOutputSchema,
        schemaName: DIRECTOR_SCHEMA_NAME,
        maxOutputTokens: OUTPUT_TOKENS.base + OUTPUT_TOKENS.perImage * reviewed.length,
        effort: 'low'
      },
      ctx
    )
    log.info('director answered', { provider: id, model: response.model, via: response.via, repaired: response.repaired })
    return mapDirectorOutput({ output: response.data, request, env, llm: { provider: id, model: response.model }, reviewed, extraWarnings })
  }

  async function direct(request: DirectorRequest): Promise<DirectorResult> {
    if (request.mode === 'offline') return composeOffline(request, env)
    const llm = await configuredLlm()
    if (llm === null) {
      if (request.mode === 'llm') {
        throw new AppFailure(
          appError('validation', 'No LLM is configured. Choose a provider and enter its key in Settings → Images & prompts → Prompt LLM, or use the offline templates.', {
            messageZh: '尚未配置大模型。请在「设置 → 概念图与提示词 → 提示词大模型」中选择服务商并填写密钥，或改用离线模板。',
            messageJa: 'LLM が設定されていません。「設定 → 画像とプロンプト → プロンプト用 LLM」でプロバイダーを選んで API キーを入力するか、オフラインのテンプレートを使ってください。'
          })
        )
      }
      return composeOffline(request, env)
    }
    if (request.brief.trim().length === 0 && request.imageIds.length === 0) {
      if (request.mode === 'llm') {
        throw new AppFailure(appError('validation', 'The brief is empty and no image is attached. Enter a description or add an image.', { messageZh: '请先填写描述或添加图片', messageJa: '説明を入力するか、画像を追加してください' }))
      }
      return composeOffline(request, env)
    }
    try {
      return await directWithLlm(request, llm)
    } catch (thrown) {
      const error = toAppError(thrown)
      // a rejected key is reported, other errors fall back to the templates
      if (request.mode === 'llm' || error.kind === 'auth') throw thrown instanceof AppFailure ? thrown : new AppFailure(error, { cause: thrown })
      log.warn('director LLM call failed, answering from templates', { kind: error.kind, message: error.message })
      return { ...composeOffline(request, env), fallback: error }
    }
  }

  return {
    direct,
    templates(): PromptTemplateSet {
      return PROMPT_TEMPLATES
    },
    expandConcept(request: ConceptEditRequest): ExpandedConceptPrompt {
      return expandConcept(request)
    }
  }
}
