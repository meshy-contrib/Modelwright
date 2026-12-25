// Tripo V3 image models: same key, wallet and region as the 3D API. Model ids are Tripo's own names (vendor names such
// as "gemini-…" answer 400).

import type { LocalizedText } from '@shared/common'
import type {
  ConceptTemplateId,
  ImageAspectRatio,
  ImageModelDescriptor,
  ImageProviderCatalog,
  ImageQualityTier,
  ImageRefSpec,
  ImageResolutionTier
} from '@shared/domain/image'
import type { PoseHint } from '@shared/domain/provider'
import { listPrice } from '../shared/price'
import type { ImagePriceRule } from '../shared/price'
import type { PixelRule } from '../shared/size'

const MB = 1024 * 1024

export const TRIPO_IMAGE_PATHS = {
  upload: '/files',
  textToImage: '/generation/text-to-image',
  imageToImage: '/generation/image-to-image',
  imageToMultiview: '/generation/image-to-multiview',
  task: '/tasks'
} as const

export interface TripoImageWire {
  /** `pixels` = `size: "WxH"`; `aspect` = `aspect_ratio`, plus `size: "<tier name>"` where the model has tiers */
  size: { mode: 'pixels'; rule: PixelRule } | { mode: 'aspect'; tierNames: Partial<Record<ImageResolutionTier, string>> | null }
  quality: Partial<Record<ImageQualityTier, string>> | null
  /** accepts `background` (chat_image_2.5 only; `transparent` needs PNG) */
  background: boolean
  watermark: boolean
  /** Takes ` --no …` at the end of a text-to-image prompt; image-to-image has no negative syntax. */
  negativeSuffix: boolean
  price: ImagePriceRule
}

const SEEDREAM_V5_PIXELS: PixelRule = { minPixels: 3_690_000, maxPixels: 10_400_000, multipleOf: 16, maxEdge: null }
const SEEDREAM_V4_PIXELS: PixelRule = { minPixels: 3_690_000, maxPixels: 16_780_000, multipleOf: 16, maxEdge: null }
const CHAT_IMAGE_PIXELS: PixelRule = { minPixels: 655_360, maxPixels: 8_294_400, multipleOf: 16, maxEdge: 3840, maxAspect: 3 }
const CHAT_QUALITY: Partial<Record<ImageQualityTier, string>> = { draft: 'low', standard: 'medium', high: 'high' }
// chat_image credits per size (2026-11), the base also without `quality`. How a custom WxH is billed is not documented.
const CHAT_IMAGE_BASE = { '1K': 10, '2K': 10, '4K': 15 } as const
const CHAT_IMAGE_PRICE: ImagePriceRule = {
  currency: 'credits',
  perImage: 10,
  byQualityTier: { draft: CHAT_IMAGE_BASE, standard: CHAT_IMAGE_BASE, high: { '1K': 20, '2K': 25, '4K': 40 } }
}

export const TRIPO_IMAGE_WIRE: Record<string, TripoImageWire> = {
  seedream_v5: {
    size: { mode: 'pixels', rule: SEEDREAM_V5_PIXELS },
    quality: null,
    background: false,
    watermark: true,
    negativeSuffix: true,
    price: { currency: 'credits', perImage: 5 }
  },
  seedream_v4: {
    size: { mode: 'pixels', rule: SEEDREAM_V4_PIXELS },
    quality: null,
    background: false,
    watermark: true,
    negativeSuffix: true,
    price: { currency: 'credits', perImage: 5 }
  },
  banana: {
    size: { mode: 'aspect', tierNames: null },
    quality: null,
    background: false,
    watermark: false,
    negativeSuffix: true,
    price: { currency: 'credits', perImage: 5 }
  },
  banana2: {
    size: { mode: 'aspect', tierNames: { '1K': '1K', '2K': '2K', '4K': '4K' } },
    quality: null,
    background: false,
    watermark: false,
    negativeSuffix: true,
    price: { currency: 'credits', perImage: 10, byTier: { '1K': 10, '2K': 10, '4K': 15 } }
  },
  banana_pro: {
    size: { mode: 'aspect', tierNames: { '1K': '1K', '2K': '2K', '4K': '4K' } },
    quality: null,
    background: false,
    watermark: false,
    negativeSuffix: true,
    price: { currency: 'credits', perImage: 15, byTier: { '1K': 15, '2K': 15, '4K': 20 } }
  },
  chat_image_2: {
    size: { mode: 'pixels', rule: CHAT_IMAGE_PIXELS },
    quality: CHAT_QUALITY,
    background: false,
    watermark: false,
    negativeSuffix: true,
    price: CHAT_IMAGE_PRICE
  },
  'chat_image_2.5_flare': {
    size: { mode: 'pixels', rule: CHAT_IMAGE_PIXELS },
    quality: CHAT_QUALITY,
    background: true,
    watermark: false,
    negativeSuffix: true,
    price: CHAT_IMAGE_PRICE
  },
  'chat_image_2.5_sunburst': {
    size: { mode: 'pixels', rule: CHAT_IMAGE_PIXELS },
    quality: CHAT_QUALITY,
    background: true,
    watermark: false,
    negativeSuffix: true,
    price: CHAT_IMAGE_PRICE
  }
}

export const TRIPO_MULTIVIEW_PRICE: ImagePriceRule = { currency: 'credits', perImage: 10 }

/** Native `template` values of `/generation/image-to-image`. `repose` covers the T-pose only. */
export const TRIPO_NATIVE_TEMPLATES: {
  clean_up: string
  repose: Partial<Record<PoseHint, string>>
} = {
  clean_up: '3d_enhance',
  repose: { 't-pose': 't_pose' }
}

export const TRIPO_IMAGE_TIMING = {
  firstPollMs: 2_000,
  laterPollMs: 3_000,
  pollBackoffMaxMs: 30_000,
  /** The task keeps running server-side: Tripo has no cancel endpoint. */
  taskTimeoutMs: 10 * 60_000,
  createTimeoutMs: 60_000,
  uploadTimeoutMs: 120_000
} as const

/** HTTP 429: code 2000 = image pool busy (one running task per account), 1007 = request rate. Nothing was created. */
export const TRIPO_IMAGE_LIMITS = {
  busyWaitMs: 10 * 60_000,
  /** used without `Retry-After` and `X-RateLimit-Reset`, doubles per attempt */
  busyFirstDelayMs: 4_000,
  busyMaxDelayMs: 60_000,
  /** per key */
  uploadsPerMinute: 10
} as const

// capability descriptors

const TRIPO_REF: ImageRefSpec = {
  // some upstream routes of image-to-image reject WebP
  accept: ['image/png', 'image/jpeg'],
  maxBytes: 20 * MB,
  maxPixels: 36_000_000,
  aspect: { min: 1 / 3, max: 3 }
}

const SEEDREAM_RATIOS: ImageAspectRatio[] = ['1:1', '3:4', '4:3', '2:3', '3:2', '9:16', '16:9', '21:9', '3:1', '4:1']
const BANANA_RATIOS: ImageAspectRatio[] = ['1:1', '3:4', '4:3', '2:3', '3:2', '9:16', '16:9', '21:9']
// banana2 adds 1:8, 1:4, 4:1 and 8:1; 4:1 is the turnaround-sheet canvas
const BANANA2_RATIOS: ImageAspectRatio[] = [...BANANA_RATIOS, '4:1']
const CHAT_RATIOS: ImageAspectRatio[] = ['1:1', '3:4', '4:3', '2:3', '3:2', '9:16', '16:9', '21:9', '3:1']
const NATIVE: ConceptTemplateId[] = ['clean_up', 'repose', 'multiview_native']

function model(
  id: string,
  label: LocalizedText,
  fields: Partial<ImageModelDescriptor> & Pick<ImageModelDescriptor, 'maxRefs' | 'tiers' | 'aspectRatios' | 'promptLang'>
): ImageModelDescriptor {
  const wire = TRIPO_IMAGE_WIRE[id]
  const rule = wire?.price
  return {
    id,
    label,
    default: false,
    refImage: fields.maxRefs > 0 ? TRIPO_REF : null,
    transparent: 'none',
    maxCount: 1,
    // documented limit; the docs recommend 300 Chinese characters / 600 words
    maxPromptChars: 1_800,
    negativePrompt: wire?.negativeSuffix === true,
    nativeTemplates: fields.maxRefs > 0 ? NATIVE : [],
    price: rule ? listPrice(rule) : null,
    retiresAt: null,
    ...fields
  }
}

export const TRIPO_IMAGE_CATALOG: ImageProviderCatalog = {
  id: 'tripo-image',
  label: { zh: 'Tripo 图像（复用 Tripo 密钥）', en: 'Tripo images (uses the Tripo key)', ja: 'Tripo 画像（Tripo の API キーを使用）' },
  profiles: [
    {
      id: 'default',
      label: { zh: 'Tripo V3 图像任务', en: 'Tripo V3 image tasks', ja: 'Tripo V3 画像タスク' },
      baseUrl: 'https://openapi.tripo3d.com/v3',
      models: [
        model('seedream_v5', { zh: 'Seedream 5（默认）', en: 'Seedream 5 (default)', ja: 'Seedream 5（デフォルト）' }, {
          default: true,
          maxRefs: 4,
          tiers: ['2K'],
          aspectRatios: SEEDREAM_RATIOS,
          promptLang: 'zh'
        }),
        model('banana2', { zh: 'Banana 2', en: 'Banana 2', ja: 'Banana 2' }, { maxRefs: 10, tiers: ['1K', '2K', '4K'], aspectRatios: BANANA2_RATIOS, promptLang: 'any' }),
        model('banana_pro', { zh: 'Banana Pro', en: 'Banana Pro', ja: 'Banana Pro' }, { maxRefs: 10, tiers: ['1K', '2K', '4K'], aspectRatios: BANANA_RATIOS, promptLang: 'any' }),
        model('banana', { zh: 'Banana', en: 'Banana', ja: 'Banana' }, { maxRefs: 10, tiers: ['1K'], aspectRatios: BANANA_RATIOS, promptLang: 'any' }),
        model('chat_image_2.5_sunburst', { zh: 'Chat Image 2.5 Sunburst', en: 'Chat Image 2.5 Sunburst', ja: 'Chat Image 2.5 Sunburst' }, {
          maxRefs: 16,
          transparent: 'native',
          tiers: ['1K', '2K', '4K'],
          aspectRatios: CHAT_RATIOS,
          promptLang: 'any'
        }),
        model('chat_image_2.5_flare', { zh: 'Chat Image 2.5 Flare', en: 'Chat Image 2.5 Flare', ja: 'Chat Image 2.5 Flare' }, {
          maxRefs: 16,
          transparent: 'native',
          tiers: ['1K', '2K', '4K'],
          aspectRatios: CHAT_RATIOS,
          promptLang: 'any'
        }),
        model('chat_image_2', { zh: 'Chat Image 2', en: 'Chat Image 2', ja: 'Chat Image 2' }, { maxRefs: 16, tiers: ['1K', '2K', '4K'], aspectRatios: CHAT_RATIOS, promptLang: 'any' }),
        model('seedream_v4', { zh: 'Seedream 4（仅文生图）', en: 'Seedream 4 (text only)', ja: 'Seedream 4（テキストからの生成のみ）' }, {
          maxRefs: 0,
          tiers: ['2K', '4K'],
          aspectRatios: SEEDREAM_RATIOS,
          promptLang: 'zh'
        })
      ]
    }
  ],
  customEndpoint: false,
  unlistedModel: null,
  secretSlot: 'tripo'
}
