// Settings live in <userData>/data/settings.json, secrets are encrypted with safeStorage.

import type { DeepPartial, IsoDateTime, Locale, LocalizedText } from '../common'
import type { DeliveryOptions, UnityProjectPrefs } from './engine'
import type { ImageDialect } from './image'
import type { PresetSelection, PresetTableOverrides } from './preset'
import type { CostUnit, ImageProviderId, LlmProviderId, Model3dProviderId } from './provider'

// proxy

export type ProxySettings =
  /** The Windows system proxy, which Clash and v2rayN set in "system proxy" mode. */
  | { mode: 'system' }
  | { mode: 'direct' }
  | { mode: 'manual'; scheme: 'http' | 'socks5'; host: string; port: number; username: string | null; bypass: string | null }
  | { mode: 'pac'; url: string }

export const PROXY_PORT_MIN = 1
export const PROXY_PORT_MAX = 65535

// naming

export type NamingTextureRole = 'baseColor' | 'normal' | 'mask' | 'emission'

/** Prefixes and suffixes become part of file names in the Unity project, hence ASCII. */
export const NAMING_PART_PATTERN = /^[A-Za-z0-9_.-]*$/
export const NAMING_PREFIX_MAX = 8
export const NAMING_SUFFIX_MAX = 24
export const NAMING_FOLDER_PATTERN_MAX = 80
/** Inclusive, in characters of the project-relative path. */
export const NAMING_MAX_PATH_MIN = 60
export const NAMING_MAX_PATH_MAX = 260

/** Default folder: `Assets/Modelwright/<Slug>_<id6>/`. LOD node names and the sidecar's name are fixed. */
export interface NamingConvention {
  /** `unity-style-guide` = SM_/T_ prefixes, _BC/_N/_M suffixes. */
  preset: 'modelwright-default' | 'unity-style-guide' | 'custom'
  staticMeshPrefix: string
  skeletalMeshPrefix: string
  texturePrefix: string
  textureSuffixes: Record<NamingTextureRole, string>
  /** Placeholders: {Slug} {id6} {Category} {Folder}. */
  folderPattern: string
  maxPathLength: number
}

// providers

export interface Model3dProviderSettings {
  /** Region id from the catalog, or `auto` = probe and remember (Tripo: cn first). */
  region: string
  baseUrl: string | null
  defaultModel: string | null
  poolLimits: Record<string, number>
}

export interface ImageSettings {
  defaultProvider: ImageProviderId | null
  openaiCompat: { dialect: ImageDialect; baseUrl: string; model: string }
  tripoImage: { model: string }
  gemini: { baseUrl: string | null; model: string }
}

export interface LlmSettings {
  defaultProvider: LlmProviderId | null
  anthropic: { baseUrl: string | null; model: string }
  openaiCompat: {
    profile: string
    baseUrl: string
    model: string
    visionModel: string | null
    unlisted: { vision: boolean; structured: 'json_schema' | 'json_object' | 'none' }
  }
}

// one-click

export interface OneClickOptions {
  enabled: boolean
  postprocess: boolean
  deliver: boolean
  /** Absolute path. null = the pinned project, else that of the only connected editor, else none. */
  projectPath: string | null
}

// settings

export type LibraryLocation = 'data-folder' | 'custom' | 'unconfirmed'

export interface LibraryLocationQuestion {
  current: { path: string; reachable: boolean; foreignAssets: number }
  home: { path: string; foreignAssets: number }
  total: number
  both: number
  differing: number
  onlyCurrent: number
  onlyHome: number
  missing: number
}

export interface AppSettings {
  schemaVersion: 1
  language: Locale
  libraryRoot: string
  /**
   * `data-folder` = travels with a portable data folder, `libraryRoot` is worked out at every start.
   * `custom` = chosen by the user. `unconfirmed` = from an older version, the library page asks.
   */
  libraryLocation: LibraryLocation
  proxy: ProxySettings
  network: {
    /** LAN hosts confirmed for plain http, as `URL.hostname` writes them. */
    plainHttpHosts: string[]
  }
  model3d: {
    defaultProvider: Model3dProviderId
    providers: Record<Model3dProviderId, Model3dProviderSettings>
  }
  image: ImageSettings
  llm: LlmSettings
  defaults: {
    preset: PresetSelection
    oneClick: OneClickOptions
    confirmCostAboveCredits: number
    contentRightsAcknowledged: boolean
  }
  presetOverrides: PresetTableOverrides
  naming: NamingConvention
  bridge: {
    enabled: boolean
    port: number
  }
  unity: {
    delivery: DeliveryOptions
    projects: Array<{ path: string; manual: boolean; prefs: UnityProjectPrefs }>
  }
  ui: {
    onboardingCompleted: boolean
    /** 高级 mode: shows every module, parameter and check. */
    advanced: boolean
    range: {
      bots: boolean
      /** No health loss, hit reaction or camera kick. */
      invincible: boolean
    }
  }
}

export const BRIDGE_PORT_MIN = 1024
export const BRIDGE_PORT_MAX = 65535

/** Objects merge recursively. Arrays, `proxy` and `presetOverrides` are replaced whole. */
export type SettingsPatch = DeepPartial<Omit<AppSettings, 'schemaVersion' | 'libraryRoot' | 'libraryLocation' | 'proxy' | 'presetOverrides'>> & {
  proxy?: ProxySettings
  presetOverrides?: PresetTableOverrides
}

// secrets

/** `tripo-image` uses `tripo`. `hunyuan` holds the TokenHub API key ("sk-…"), valid for one region. */
export type SecretSlot =
  | 'tripo'
  | 'tripo_global'
  | 'meshy'
  | 'hunyuan'
  | 'image.openai-compat'
  | 'image.gemini'
  | 'llm.anthropic'
  | 'llm.openai-compat'
  | 'proxy.password'

/** Slots a provider key is stored in. */
export type KeySlot = Exclude<SecretSlot, 'proxy.password'>

export const SECRET_MAX_LENGTH = 4096

export const SECRET_SLOTS: ReadonlyArray<{ slot: SecretSlot; label: LocalizedText; hasRegion: boolean }> = [
  // Tripo's two regions are separate accounts with separate credits
  { slot: 'tripo', label: { zh: 'Tripo 中国区 API 密钥', en: 'Tripo API key (China region)', ja: 'Tripo API キー（中国リージョン）' }, hasRegion: true },
  { slot: 'tripo_global', label: { zh: 'Tripo 国际区 API 密钥', en: 'Tripo API key (global region)', ja: 'Tripo API キー（グローバルリージョン）' }, hasRegion: true },
  { slot: 'meshy', label: { zh: 'Meshy API 密钥', en: 'Meshy API key', ja: 'Meshy API キー' }, hasRegion: false },
  { slot: 'hunyuan', label: { zh: '腾讯云 TokenHub API 密钥（混元生3D）', en: 'Tencent Cloud TokenHub API key (Hunyuan3D)', ja: 'Tencent Cloud TokenHub API キー（Hunyuan3D）' }, hasRegion: true },
  { slot: 'image.openai-compat', label: { zh: '图像模型 API 密钥（OpenAI 兼容）', en: 'Image API key (OpenAI-compatible)', ja: '画像モデルの API キー（OpenAI 互換）' }, hasRegion: false },
  { slot: 'image.gemini', label: { zh: 'Gemini API 密钥', en: 'Gemini API key', ja: 'Gemini API キー' }, hasRegion: false },
  { slot: 'llm.anthropic', label: { zh: 'Anthropic API 密钥', en: 'Anthropic API key', ja: 'Anthropic API キー' }, hasRegion: false },
  { slot: 'llm.openai-compat', label: { zh: '大模型 API 密钥（OpenAI 兼容）', en: 'LLM API key (OpenAI-compatible)', ja: 'LLM の API キー（OpenAI 互換）' }, hasRegion: false },
  { slot: 'proxy.password', label: { zh: '代理密码', en: 'Proxy password', ja: 'プロキシのパスワード' }, hasRegion: false }
]

export interface SecretStatus {
  slot: SecretSlot
  present: boolean
  hint: string | null
  updatedAt: IsoDateTime | null
  valid: boolean | null
  lastTestedAt: IsoDateTime | null
  region: string | null
  /** Stored, but encrypted on another machine or account. */
  needsReentry: boolean
}

export interface SecretTestResult {
  slot: SecretSlot
  ok: boolean
  failure: 'auth' | 'network' | 'insufficient_credits' | 'other' | null
  message: LocalizedText
  region: string | null
  balance: { available: number; frozen: number | null; unit: CostUnit } | null
  latencyMs: number | null
}
