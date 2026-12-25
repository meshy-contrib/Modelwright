// Gemini image models (2026-11), called through the Interactions API. Imagen is shut down, `gemini-2.5-flash-image`
// follows on 2027-03-15.

import type { LocalizedText } from '@shared/common'
import type { ImageAspectRatio, ImageModelDescriptor, ImageProviderCatalog, ImageRefSpec, ImageResolutionTier } from '@shared/domain/image'
import { listPrice } from '../shared/price'
import type { ImagePriceRule } from '../shared/price'

const MB = 1024 * 1024

export const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com'
export const GEMINI_PATHS = { interactions: '/v1beta/interactions', models: '/v1beta/models' } as const
export const GEMINI_TIMEOUT_MS = 300_000

export interface GeminiImageWire {
  /** `response_format.image_size`, upper case */
  imageSize: Partial<Record<ImageResolutionTier, string>>
  /** `generation_config.thinking_level`; thought tokens are billed */
  thinkingLevel: string
  /** `response_format.mime_type`; the API default is undocumented. null = field not sent. */
  outputMime: 'image/png' | 'image/jpeg' | null
  price: ImagePriceRule
}

/** Prices in USD per output image at the standard rate; input, text and thinking tokens are billed on top. */
export const GEMINI_IMAGE_WIRE: Record<string, GeminiImageWire> = {
  // Thinking minimal / medium (default) / high. Input $1.50, text and thinking $7.50 per million tokens.
  'gemini-nano-banana-2.1': {
    imageSize: { '1K': '1K', '2K': '2K', '4K': '4K' },
    thinkingLevel: 'minimal',
    outputMime: 'image/png',
    price: { currency: 'USD', perImage: 0.0336, byTier: { '1K': 0.0336, '2K': 0.0504, '4K': 0.113 } }
  },
  // Nano Banana 3 (2026-12): paid tier only, 2.1 prices up to 4K, $0.3402 at 8K. 4:1 support is not documented.
  'gemini-nano-banana-3': {
    imageSize: { '1K': '1K', '2K': '2K', '4K': '4K' },
    thinkingLevel: 'minimal',
    outputMime: 'image/png',
    price: { currency: 'USD', perImage: 0.0336, byTier: { '1K': 0.0336, '2K': 0.0504, '4K': 0.113 } }
  },
  'gemini-3.1-flash-image': {
    imageSize: { '1K': '1K', '2K': '2K', '4K': '4K' },
    thinkingLevel: 'minimal',
    outputMime: 'image/png',
    price: { currency: 'USD', perImage: 0.067, byTier: { '1K': 0.067, '2K': 0.101, '4K': 0.151 } }
  },
  'gemini-3.1-flash-lite-image': {
    imageSize: { '1K': '1K' },
    thinkingLevel: 'minimal',
    outputMime: 'image/png',
    price: { currency: 'USD', perImage: 0.0336 }
  },
  'gemini-3-pro-image': {
    imageSize: { '1K': '1K', '2K': '2K', '4K': '4K' },
    thinkingLevel: 'minimal',
    outputMime: 'image/png',
    price: { currency: 'USD', perImage: 0.134, byTier: { '1K': 0.134, '2K': 0.134, '4K': 0.24 } }
  }
}

export const GEMINI_DEFAULT_WIRE: Omit<GeminiImageWire, 'price'> = {
  imageSize: { '1K': '1K', '2K': '2K', '4K': '4K' },
  thinkingLevel: 'minimal',
  outputMime: 'image/png'
}

// no documented limit per inline image; 7 MB keeps fourteen references below the request cap
const GEMINI_REF: ImageRefSpec = { accept: ['image/png', 'image/jpeg', 'image/webp'], maxBytes: 7 * MB, maxPixels: null, aspect: null }

const BASE_RATIOS: ImageAspectRatio[] = ['1:1', '3:4', '4:3', '2:3', '3:2', '9:16', '16:9', '21:9']

const PRICE_NOTE: LocalizedText = {
  zh: '标价仅含输出图片，输入及文字、思考 token 另行计费',
  en: 'The price covers the output image only; input, text and thinking tokens are billed separately',
  ja: '料金は出力画像のみです。入力、テキスト、思考トークンは別途課金されます'
}

function model(id: string, label: LocalizedText, fields: Partial<ImageModelDescriptor> & Pick<ImageModelDescriptor, 'tiers' | 'aspectRatios'>): ImageModelDescriptor {
  const rule = GEMINI_IMAGE_WIRE[id]?.price
  return {
    id,
    label,
    default: false,
    maxRefs: 14,
    refImage: GEMINI_REF,
    transparent: 'none',
    maxCount: 1,
    promptLang: 'any',
    maxPromptChars: null,
    negativePrompt: false,
    nativeTemplates: [],
    price: rule ? listPrice(rule) : null,
    retiresAt: null,
    ...(rule ? { note: PRICE_NOTE } : {}),
    ...fields
  }
}

export const GEMINI_IMAGE_CATALOG: ImageProviderCatalog = {
  id: 'gemini',
  label: { zh: 'Google Gemini 图像', en: 'Google Gemini images', ja: 'Google Gemini 画像' },
  homepage: 'https://aistudio.google.com/apikey',
  // mainland China, Hong Kong and Macau are not among the Gemini API regions
  mainlandChina: 'unavailable',
  profiles: [
    {
      id: 'default',
      label: { zh: 'Gemini API', en: 'Gemini API', ja: 'Gemini API' },
      baseUrl: GEMINI_BASE_URL,
      models: [
        // deprecated 2026-10, no shutdown date yet
        model('gemini-3.1-flash-image', { zh: 'Gemini 3.1 Flash Image', en: 'Gemini 3.1 Flash Image', ja: 'Gemini 3.1 Flash Image' }, {
          default: true,
          tiers: ['1K', '2K', '4K'],
          aspectRatios: [...BASE_RATIOS, '4:1'],
          deprecated: { since: '2026-10-06', replacement: 'gemini-nano-banana-2.1' }
        }),
        model('gemini-nano-banana-2.1', { zh: 'Gemini Nano Banana 2.1', en: 'Gemini Nano Banana 2.1', ja: 'Gemini Nano Banana 2.1' }, {
          tiers: ['1K', '2K', '4K'],
          aspectRatios: [...BASE_RATIOS, '4:1']
        }),
        model('gemini-nano-banana-3', { zh: 'Gemini Nano Banana 3（仅付费账号）', en: 'Gemini Nano Banana 3 (paid tier only)', ja: 'Gemini Nano Banana 3（有料枠のみ）' }, {
          tiers: ['1K', '2K', '4K'],
          aspectRatios: BASE_RATIOS
        }),
        model('gemini-3.1-flash-lite-image', { zh: 'Gemini 3.1 Flash Lite Image', en: 'Gemini 3.1 Flash Lite Image', ja: 'Gemini 3.1 Flash Lite Image' }, {
          tiers: ['1K'],
          aspectRatios: BASE_RATIOS
        }),
        model('gemini-3-pro-image', { zh: 'Gemini 3 Pro Image', en: 'Gemini 3 Pro Image', ja: 'Gemini 3 Pro Image' }, { tiers: ['1K', '2K', '4K'], aspectRatios: BASE_RATIOS })
      ]
    }
  ],
  customEndpoint: true,
  unlistedModel: model('custom', { zh: '自定义模型', en: 'Custom model', ja: 'カスタムモデル' }, { tiers: ['1K', '2K', '4K'], aspectRatios: BASE_RATIOS }),
  secretSlot: 'image.gemini'
}
