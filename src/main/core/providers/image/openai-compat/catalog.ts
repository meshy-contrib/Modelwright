import { sameText } from '@shared/common'
import type { JsonValue, LocalizedText } from '@shared/common'
import { hostOf } from '@shared/data/retiredModels'
import type {
  ImageAspectRatio,
  ImageDialect,
  ImageModelDescriptor,
  ImageProviderCatalog,
  ImageQualityTier,
  ImageRefSpec,
  ImageResolutionTier
} from '@shared/domain/image'
import { listPrice } from '../shared/price'
import type { ImagePriceRule } from '../shared/price'
import type { PixelRule } from '../shared/size'

const MB = 1024 * 1024

// dialect profiles

export interface DialectProfile {
  generatePath: string
  /** Multipart edit endpoint with `image[]` files; null = references go into the JSON body. */
  editPath: string | null
  /** JSON field for reference images as data URLs; null = not supported */
  refField: 'image' | 'input_image' | null
  sizeField: 'size' | 'image_size'
  /** null = one image per request */
  countField: 'n' | 'batch_size' | null
  resultList: 'data' | 'images'
  negativeField: 'negative_prompt' | null
  seedField: 'seed' | null
  /** Sent with every request of the dialect: watermark and prompt rewriting off. */
  forced: Record<string, JsonValue>
}

export const DIALECTS: Record<ImageDialect, DialectProfile> = {
  openai: {
    generatePath: '/images/generations',
    editPath: '/images/edits',
    refField: null,
    sizeField: 'size',
    countField: 'n',
    resultList: 'data',
    negativeField: null,
    seedField: null,
    forced: {}
  },
  ark: {
    generatePath: '/images/generations',
    editPath: null,
    refField: 'image',
    sizeField: 'size',
    countField: null,
    resultList: 'data',
    negativeField: null,
    seedField: null,
    // default is a visible "AI 生成" mark bottom-right; result URLs live 24 hours
    forced: { watermark: false, response_format: 'b64_json' }
  },
  dashscope: {
    generatePath: '/images/generations',
    editPath: null,
    refField: 'image',
    sizeField: 'size',
    countField: 'n',
    resultList: 'data',
    negativeField: 'negative_prompt',
    seedField: 'seed',
    // `prompt_extend` defaults to true and rewrites the prompt
    forced: { watermark: false, prompt_extend: false }
  },
  siliconflow: {
    generatePath: '/images/generations',
    editPath: null,
    refField: 'image',
    sizeField: 'image_size',
    // SiliconFlow removed `batch_size` on 2026-09-30: one image per request
    countField: null,
    resultList: 'images',
    negativeField: 'negative_prompt',
    seedField: 'seed',
    // SiliconFlow adds a visible "AI 生成" watermark. `X-Enable-Watermark: 0` requires marking the final output yourself.
    forced: {}
  },
  zhipu: {
    generatePath: '/images/generations',
    editPath: null,
    refField: null,
    sizeField: 'size',
    countField: null,
    resultList: 'data',
    negativeField: null,
    seedField: null,
    // takes effect once the account signed the watermark disclaimer in the BigModel console
    forced: { watermark_enabled: false }
  },
  custom: {
    generatePath: '/images/generations',
    editPath: '/images/edits',
    refField: null,
    sizeField: 'size',
    countField: 'n',
    resultList: 'data',
    negativeField: null,
    seedField: null,
    forced: {}
  }
}

// per-model wire data

export type SizeEncoding =
  | { mode: 'pixels'; rule: PixelRule }
  | { mode: 'table'; sizes: Partial<Record<ImageAspectRatio, string>> }
  /** tier name; the ratio goes into the prompt text */
  | { mode: 'tier'; names: Partial<Record<ImageResolutionTier, string>> }
  | { mode: 'none' }

export interface ImageModelWire {
  size: SizeEncoding
  refField?: 'image' | 'input_image'
  quality: Partial<Record<ImageQualityTier, string>> | null
  /** Accepts `output_format: "png"`; several models default to JPEG. */
  outputFormat: boolean
  extra: Record<string, JsonValue>
  price: ImagePriceRule | null
}

const OPENAI_PIXELS: PixelRule = { minPixels: 655_360, maxPixels: 8_294_400, multipleOf: 16, maxEdge: 3840, maxAspect: 3 }
const ARK_5_PIXELS: PixelRule = { minPixels: 921_600, maxPixels: 4_624_220, multipleOf: 16, maxEdge: null }
const DASHSCOPE_PIXELS: PixelRule = { minPixels: 262_144, maxPixels: 4_194_304, multipleOf: 16, maxEdge: null }
const COGVIEW_PIXELS: PixelRule = { minPixels: 262_144, maxPixels: 2_097_152, multipleOf: 16, maxEdge: 2048 }
const GENERIC_PIXELS: PixelRule = { minPixels: 262_144, maxPixels: 4_194_304, multipleOf: 16, maxEdge: 2048 }

// GPT Image is billed per token. Prices from the official calculator at 1024² (low / medium / high); tier multipliers
// from its 2048² reading.
const OPENAI_IMAGE_PRICE: ImagePriceRule = {
  currency: 'USD',
  perImage: 0.013,
  byQuality: { draft: 0.006, standard: 0.013, high: 0.053 },
  tierMultiplier: { '1K': 1, '1.5K': 1.5, '2K': 2.05, '4K': 2.8 }
}
const OPENAI_QUALITY: Partial<Record<ImageQualityTier, string>> = { draft: 'low', standard: 'medium', high: 'high' }

// GPT Image 2.6 (Flare / Sunburst): output prices from the official calculator, 2026-11.
const OPENAI_26_SIZES: Partial<Record<ImageAspectRatio, string>> = { '1:1': '1024x1024', '3:2': '1536x1024', '2:3': '1024x1536' }
const OPENAI_26_PRICE: ImagePriceRule = {
  currency: 'USD',
  perImage: 0.034,
  byQualityRatio: {
    draft: { '1:1': 0.0247, '3:2': 0.0199, '2:3': 0.0199 },
    standard: { '1:1': 0.0435, '3:2': 0.034, '2:3': 0.034 },
    high: { '1:1': 0.0527, '3:2': 0.0412, '2:3': 0.0412 }
  }
}

export const MODEL_WIRE: Record<string, ImageModelWire> = {
  // Volcengine Ark (Seedream)
  'doubao-seedream-5-0-pro-260628': {
    size: { mode: 'pixels', rule: ARK_5_PIXELS },
    quality: null,
    outputFormat: true,
    extra: {},
    price: { currency: 'CNY', perImage: 0.3, hiRes: { abovePixels: 2_610_000, perImage: 0.6 }, perRef: { amount: 0.02, free: 1 } }
  },
  'doubao-seedream-5-0-flash-260915': {
    size: { mode: 'pixels', rule: ARK_5_PIXELS },
    quality: null,
    outputFormat: true,
    extra: {},
    price: { currency: 'CNY', perImage: 0.12 }
  },
  // Seedream 5.5 (2026-11): pixel range of 5.0, native `background` parameter, every input image billed
  'doubao-seedream-5-5-261028': {
    size: { mode: 'pixels', rule: ARK_5_PIXELS },
    quality: null,
    outputFormat: true,
    extra: {},
    price: { currency: 'CNY', perImage: 0.13, hiRes: { abovePixels: 2_610_000, perImage: 0.23 }, perRef: { amount: 0.05, free: 0 } }
  },

  // Alibaba DashScope (Qwen-Image, compatible mode)
  'qwen-image-3.0-pro': {
    size: { mode: 'pixels', rule: DASHSCOPE_PIXELS },
    quality: null,
    outputFormat: false,
    extra: {},
    price: { currency: 'CNY', perImage: 0.25, hiRes: { abovePixels: 2_250_000, perImage: 0.5 }, perRef: { amount: 0.02, free: 0 } }
  },
  'qwen-image-3.0': {
    size: { mode: 'pixels', rule: DASHSCOPE_PIXELS },
    quality: null,
    outputFormat: false,
    extra: {},
    price: { currency: 'CNY', perImage: 0.18, perRef: { amount: 0.02, free: 0 } }
  },
  'qwen-image-2.1-pro': {
    size: { mode: 'pixels', rule: DASHSCOPE_PIXELS },
    quality: null,
    outputFormat: false,
    extra: {},
    price: { currency: 'CNY', perImage: 0.25 }
  },
  // Qwen-Image 2.1 Turbo (2026-12): limits of 2.1 Pro (512²–2048², 1:8–8:1, 1–6 images, 1–10 references), Beijing price
  'qwen-image-2.1-turbo': {
    size: { mode: 'pixels', rule: DASHSCOPE_PIXELS },
    quality: null,
    outputFormat: false,
    extra: {},
    price: { currency: 'CNY', perImage: 0.1 }
  },

  // OpenAI
  'gpt-image-2.6-flare': {
    size: { mode: 'table', sizes: OPENAI_26_SIZES },
    quality: OPENAI_QUALITY,
    outputFormat: true,
    extra: {},
    price: OPENAI_26_PRICE
  },
  'gpt-image-2.6-sunburst': {
    size: { mode: 'table', sizes: OPENAI_26_SIZES },
    quality: OPENAI_QUALITY,
    outputFormat: true,
    extra: {},
    price: OPENAI_26_PRICE
  },
  'gpt-image-2.5-flare': {
    size: { mode: 'pixels', rule: OPENAI_PIXELS },
    quality: OPENAI_QUALITY,
    outputFormat: true,
    extra: {},
    price: OPENAI_IMAGE_PRICE
  },
  'gpt-image-2.5-sunburst': {
    size: { mode: 'pixels', rule: OPENAI_PIXELS },
    quality: OPENAI_QUALITY,
    outputFormat: true,
    extra: {},
    price: OPENAI_IMAGE_PRICE
  },
  'gpt-image-2': {
    size: { mode: 'pixels', rule: OPENAI_PIXELS },
    quality: OPENAI_QUALITY,
    outputFormat: true,
    extra: {},
    price: null
  },

  // SiliconFlow: documented size presets per model family. Prices from siliconflow.cn/pricing (2026-11), which does not
  // list FLUX.1 Kontext Pro.
  'Qwen/Qwen-Image': {
    size: {
      mode: 'table',
      sizes: {
        '1:1': '1328x1328',
        '16:9': '1664x928',
        '9:16': '928x1664',
        '4:3': '1472x1140',
        '3:4': '1140x1472',
        '3:2': '1584x1056',
        '2:3': '1056x1584'
      }
    },
    quality: null,
    outputFormat: false,
    extra: {},
    price: { currency: 'CNY', perImage: 0.3 }
  },
  'Qwen/Qwen-Image-Edit': { size: { mode: 'none' }, refField: 'image', quality: null, outputFormat: false, extra: {}, price: { currency: 'CNY', perImage: 0.3 } },
  'black-forest-labs/FLUX.1-Kontext-pro': {
    size: { mode: 'none' },
    refField: 'input_image',
    quality: null,
    outputFormat: false,
    extra: {},
    price: null
  },

  // Zhipu BigModel: one image per call, prices from docs.bigmodel.cn (2026-11)
  'glm-image': {
    size: {
      mode: 'table',
      sizes: {
        '1:1': '1280x1280',
        '3:2': '1568x1056',
        '2:3': '1056x1568',
        '4:3': '1472x1088',
        '3:4': '1088x1472',
        '16:9': '1728x960',
        '9:16': '960x1728'
      }
    },
    quality: { draft: 'hd', standard: 'hd', high: 'hd' },
    outputFormat: false,
    extra: {},
    price: { currency: 'CNY', perImage: 0.1 }
  },
  'cogview-4-250304': {
    size: { mode: 'pixels', rule: COGVIEW_PIXELS },
    quality: { draft: 'standard', standard: 'hd', high: 'hd' },
    outputFormat: false,
    extra: {},
    price: { currency: 'CNY', perImage: 0.06 }
  }
}

export const DEFAULT_WIRE: Record<ImageDialect, ImageModelWire> = {
  openai: { size: { mode: 'pixels', rule: OPENAI_PIXELS }, quality: OPENAI_QUALITY, outputFormat: true, extra: {}, price: null },
  ark: { size: { mode: 'tier', names: { '1K': '1K', '1.5K': '1.5K', '2K': '2K', '4K': '4K' } }, quality: null, outputFormat: false, extra: {}, price: null },
  dashscope: { size: { mode: 'pixels', rule: DASHSCOPE_PIXELS }, quality: null, outputFormat: false, extra: {}, price: null },
  siliconflow: { size: { mode: 'pixels', rule: GENERIC_PIXELS }, quality: null, outputFormat: false, extra: {}, price: null },
  zhipu: { size: { mode: 'pixels', rule: COGVIEW_PIXELS }, quality: null, outputFormat: false, extra: {}, price: null },
  custom: { size: { mode: 'pixels', rule: GENERIC_PIXELS }, quality: null, outputFormat: false, extra: {}, price: null }
}

// capability descriptors

const ALL_RATIOS: ImageAspectRatio[] = ['1:1', '3:4', '4:3', '2:3', '3:2', '9:16', '16:9', '21:9', '3:1', '4:1']
const COMMON_RATIOS: ImageAspectRatio[] = ['1:1', '3:4', '4:3', '2:3', '3:2', '9:16', '16:9']

const ARK_REF: ImageRefSpec = {
  accept: ['image/png', 'image/jpeg', 'image/webp'],
  maxBytes: 30 * MB,
  maxPixels: 36_000_000,
  aspect: { min: 1 / 16, max: 16 }
}
const DASHSCOPE_REF: ImageRefSpec = { accept: ['image/png', 'image/jpeg', 'image/webp'], maxBytes: 10 * MB, maxPixels: null, aspect: null }
// OpenAI documents "< 50 MB"; leave a megabyte for the multipart body
const OPENAI_REF: ImageRefSpec = { accept: ['image/png', 'image/jpeg', 'image/webp'], maxBytes: 49 * MB, maxPixels: null, aspect: null }
const GENERIC_REF: ImageRefSpec = { accept: ['image/png', 'image/jpeg'], maxBytes: 10 * MB, maxPixels: 16_777_216, aspect: null }

function model(
  id: string,
  label: LocalizedText,
  fields: Partial<ImageModelDescriptor> & Pick<ImageModelDescriptor, 'maxRefs' | 'tiers' | 'aspectRatios' | 'promptLang'>
): ImageModelDescriptor {
  const rule = MODEL_WIRE[id]?.price ?? null
  return {
    id,
    label,
    default: false,
    refImage: null,
    transparent: 'none',
    maxCount: 1,
    maxPromptChars: null,
    negativePrompt: false,
    nativeTemplates: [],
    price: rule ? listPrice(rule) : null,
    retiresAt: null,
    ...fields
  }
}

const GPT_26_NOTE: LocalizedText = {
  zh: '仅支持 1024×1024、1536×1024、1024×1536（1:1 / 3:2 / 2:3），按实际用量计费',
  en: '1024×1024, 1536×1024 and 1024×1536 only (1:1 / 3:2 / 2:3), billed by actual usage',
  ja: '1024×1024、1536×1024、1024×1536（1:1 / 3:2 / 2:3）のみ対応。実際の使用量で課金されます'
}

export const OPENAI_COMPAT_IMAGE_CATALOG: ImageProviderCatalog = {
  id: 'openai-compat',
  label: { zh: 'OpenAI 兼容图像接口', en: 'OpenAI-compatible images', ja: 'OpenAI 互換の画像 API' },
  profiles: [
    {
      id: 'ark',
      label: { zh: '火山方舟 Seedream（豆包）', en: 'Volcengine Ark Seedream', ja: '火山方舟（Volcengine Ark）Seedream' },
      baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
      homepage: 'https://console.volcengine.com/ark/region:ark+cn-beijing/apiKey',
      mainlandChina: 'direct',
      models: [
        model('doubao-seedream-5-0-pro-260628', sameText('Seedream 5.0 Pro'), {
          default: true,
          maxRefs: 10,
          refImage: ARK_REF,
          transparent: 'native-i2i-alpha-input',
          tiers: ['1K', '1.5K', '2K'],
          aspectRatios: ALL_RATIOS,
          promptLang: 'zh'
        }),
        model('doubao-seedream-5-0-flash-260915', sameText('Seedream 5.0 Flash'), {
          maxRefs: 10,
          refImage: ARK_REF,
          transparent: 'native-i2i-alpha-input',
          tiers: ['1K', '1.5K', '2K'],
          aspectRatios: ALL_RATIOS,
          promptLang: 'zh'
        }),
        model('doubao-seedream-5-5-261028', sameText('Seedream 5.5'), {
          maxRefs: 10,
          refImage: ARK_REF,
          transparent: 'native',
          tiers: ['1K', '1.5K', '2K'],
          aspectRatios: ALL_RATIOS,
          promptLang: 'zh'
        })
      ]
    },
    {
      id: 'dashscope',
      label: { zh: '阿里云百炼 Qwen-Image', en: 'Alibaba DashScope Qwen-Image', ja: 'Alibaba DashScope Qwen-Image' },
      baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
      homepage: 'https://bailian.console.aliyun.com/cn-beijing/model/settings/api-key',
      mainlandChina: 'direct',
      models: [
        model('qwen-image-3.0-pro', sameText('Qwen-Image 3.0 Pro'), {
          default: true,
          maxRefs: 3,
          refImage: DASHSCOPE_REF,
          tiers: ['1K', '1.5K', '2K'],
          aspectRatios: ALL_RATIOS,
          maxCount: 6,
          promptLang: 'zh',
          negativePrompt: true
        }),
        model('qwen-image-3.0', sameText('Qwen-Image 3.0'), {
          maxRefs: 3,
          refImage: DASHSCOPE_REF,
          tiers: ['1K', '1.5K', '2K'],
          aspectRatios: ALL_RATIOS,
          maxCount: 6,
          promptLang: 'zh',
          negativePrompt: true
        }),
        // `negative_prompt` is documented for the 3.0 models only (2026-11)
        model('qwen-image-2.1-pro', sameText('Qwen-Image 2.1 Pro'), {
          maxRefs: 10,
          refImage: DASHSCOPE_REF,
          transparent: 'prompt',
          tiers: ['1K', '1.5K', '2K'],
          aspectRatios: ALL_RATIOS,
          maxCount: 6,
          promptLang: 'zh',
          negativePrompt: false
        }),
        model('qwen-image-2.1-turbo', sameText('Qwen-Image 2.1 Turbo'), {
          maxRefs: 10,
          refImage: DASHSCOPE_REF,
          transparent: 'prompt',
          tiers: ['1K', '1.5K', '2K'],
          aspectRatios: ALL_RATIOS,
          maxCount: 6,
          promptLang: 'zh',
          negativePrompt: false
        })
      ]
    },
    {
      id: 'siliconflow',
      label: { zh: '硅基流动 SiliconFlow', en: 'SiliconFlow', ja: 'SiliconFlow' },
      baseUrl: 'https://api.siliconflow.cn/v1',
      homepage: 'https://cloud.siliconflow.cn/account/ak',
      mainlandChina: 'direct',
      models: [
        model('Qwen/Qwen-Image', sameText('Qwen-Image'), {
          default: true,
          maxRefs: 0,
          tiers: ['1K'],
          aspectRatios: COMMON_RATIOS,
          maxCount: 1,
          promptLang: 'zh',
          negativePrompt: true
        }),
        model('Qwen/Qwen-Image-Edit', sameText('Qwen-Image-Edit'), {
          maxRefs: 1,
          refImage: GENERIC_REF,
          tiers: ['1K'],
          aspectRatios: COMMON_RATIOS,
          promptLang: 'zh',
          negativePrompt: true
        }),
        model('black-forest-labs/FLUX.1-Kontext-pro', sameText('FLUX.1 Kontext Pro'), {
          maxRefs: 1,
          refImage: GENERIC_REF,
          tiers: ['1K'],
          aspectRatios: COMMON_RATIOS,
          promptLang: 'en'
        })
      ]
    },
    {
      id: 'zhipu',
      label: { zh: '智谱 BigModel', en: 'Zhipu BigModel', ja: '智譜 BigModel' },
      baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
      homepage: 'https://open.bigmodel.cn/usercenter/apikeys',
      mainlandChina: 'direct',
      models: [
        // "文本（最大输入 1000 字符）"
        model('glm-image', sameText('GLM-Image'), { default: true, maxRefs: 0, tiers: ['1K'], aspectRatios: COMMON_RATIOS, promptLang: 'zh', maxPromptChars: 1000 }),
        model('cogview-4-250304', sameText('CogView-4'), { maxRefs: 0, tiers: ['1K'], aspectRatios: COMMON_RATIOS, promptLang: 'zh' })
      ]
    },
    {
      id: 'openai',
      label: { zh: 'OpenAI', en: 'OpenAI', ja: 'OpenAI' },
      baseUrl: 'https://api.openai.com/v1',
      homepage: 'https://platform.openai.com/api-keys',
      mainlandChina: 'unavailable',
      models: [
        model('gpt-image-2.5-flare', sameText('GPT Image 2.5 Flare'), {
          default: true,
          maxRefs: 16,
          refImage: OPENAI_REF,
          transparent: 'native',
          tiers: ['1K', '1.5K', '2K', '4K'],
          aspectRatios: ALL_RATIOS.filter((r) => r !== '4:1'),
          maxCount: 10,
          promptLang: 'any',
          maxPromptChars: 32_000
        }),
        model('gpt-image-2.5-sunburst', sameText('GPT Image 2.5 Sunburst'), {
          maxRefs: 16,
          refImage: OPENAI_REF,
          transparent: 'native',
          tiers: ['1K', '1.5K', '2K', '4K'],
          aspectRatios: ALL_RATIOS.filter((r) => r !== '4:1'),
          maxCount: 10,
          promptLang: 'any',
          maxPromptChars: 32_000
        }),
        // OpenAI shuts it down on 2027-02-10, requests then move to 2.5 Flare (shared/data/retiredModels.ts)
        model('gpt-image-2', sameText('GPT Image 2'), {
          retiresAt: '2027-02-10',
          deprecated: { since: '2026-11-10', replacement: 'gpt-image-2.5-flare' },
          maxRefs: 16,
          refImage: OPENAI_REF,
          tiers: ['1K', '1.5K', '2K', '4K'],
          aspectRatios: ALL_RATIOS.filter((r) => r !== '4:1'),
          maxCount: 10,
          promptLang: 'any',
          maxPromptChars: 32_000
        }),
        model('gpt-image-2.6-flare', sameText('GPT Image 2.6 Flare'), {
          maxRefs: 16,
          refImage: OPENAI_REF,
          tiers: ['1K'],
          aspectRatios: ['1:1', '3:2', '2:3'],
          maxCount: 10,
          promptLang: 'any',
          maxPromptChars: 32_000,
          note: GPT_26_NOTE
        }),
        model('gpt-image-2.6-sunburst', sameText('GPT Image 2.6 Sunburst'), {
          maxRefs: 16,
          refImage: OPENAI_REF,
          tiers: ['1K'],
          aspectRatios: ['1:1', '3:2', '2:3'],
          maxCount: 10,
          promptLang: 'any',
          maxPromptChars: 32_000,
          note: GPT_26_NOTE
        })
      ]
    },
    { id: 'custom', label: { zh: '自定义接口', en: 'Custom endpoint', ja: 'カスタムエンドポイント' }, baseUrl: '', models: [] }
  ],
  customEndpoint: true,
  unlistedModel: {
    id: 'custom',
    label: { zh: '自定义模型', en: 'Custom model', ja: 'カスタムモデル' },
    default: false,
    maxRefs: 4,
    refImage: GENERIC_REF,
    transparent: 'none',
    tiers: ['1K', '1.5K', '2K'],
    aspectRatios: COMMON_RATIOS,
    maxCount: 4,
    promptLang: 'any',
    maxPromptChars: null,
    negativePrompt: false,
    nativeTemplates: [],
    price: null,
    retiresAt: null
  },
  secretSlot: 'image.openai-compat'
}

/** Ark's own address under "custom" needs the Ark dialect: it does not take `/images/edits` (multipart). */
export function wireDialect(dialect: ImageDialect, baseUrl: string): ImageDialect {
  if (dialect !== 'custom') return dialect
  const host = hostOf(baseUrl)
  if (host === null) return dialect
  const preset = OPENAI_COMPAT_IMAGE_CATALOG.profiles.find((profile) => profile.id !== 'custom' && profile.baseUrl.length > 0 && hostOf(profile.baseUrl) === host)
  return (preset?.id as ImageDialect | undefined) ?? dialect
}
