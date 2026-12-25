// Defaults for a first run in mainland China. `defaultProvider` stays null until one is configured.

import type { Locale } from '@shared/common'
import { DEFAULT_BRIDGE_PORT } from '@shared/bridge/protocol'
import { NO_PRESET_OVERRIDES, NO_PRESET_TABLE_OVERRIDES } from '@shared/domain/preset'
import type { AppSettings, Model3dProviderSettings } from '@shared/domain/settings'

const providerDefaults = (): Model3dProviderSettings => ({ region: 'auto', baseUrl: null, defaultModel: null, poolLimits: {} })

export function defaultSettings(libraryRoot: string, language: Locale = 'zh-CN'): AppSettings {
  return {
    schemaVersion: 1,
    language,
    libraryRoot,
    libraryLocation: 'custom',
    proxy: { mode: 'system' },
    network: { plainHttpHosts: [] },
    model3d: {
      defaultProvider: 'tripo',
      providers: { tripo: providerDefaults(), meshy: providerDefaults(), hunyuan: providerDefaults(), demo: providerDefaults() }
    },
    image: {
      defaultProvider: null,
      openaiCompat: {
        dialect: 'ark',
        baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
        model: 'doubao-seedream-5-0-pro-260628'
      },
      tripoImage: { model: 'seedream_v5' },
      gemini: { baseUrl: null, model: 'gemini-3.1-flash-image' }
    },
    llm: {
      defaultProvider: null,
      anthropic: { baseUrl: null, model: 'claude-opus-5-5' },
      openaiCompat: {
        profile: 'dashscope',
        baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
        model: 'qwen3.8-max',
        visionModel: null,
        // for a model id the catalog does not know
        unlisted: { vision: false, structured: 'json_object' }
      }
    },
    defaults: {
      preset: { assetType: 'prop_medium', platform: 'pc_console', style: 'realistic', overrides: { ...NO_PRESET_OVERRIDES } },
      oneClick: { enabled: false, postprocess: true, deliver: true, projectPath: null },
      confirmCostAboveCredits: 100,
      contentRightsAcknowledged: false
    },
    presetOverrides: { ...NO_PRESET_TABLE_OVERRIDES, assetTypes: {}, platforms: {}, styles: {}, triMatrix: {}, scale: {} },
    naming: {
      preset: 'modelwright-default',
      staticMeshPrefix: '',
      skeletalMeshPrefix: '',
      texturePrefix: '',
      textureSuffixes: { baseColor: '_BaseColor', normal: '_Normal', mask: '_Mask', emission: '_Emission' },
      folderPattern: '{Slug}_{id6}',
      maxPathLength: 150
    },
    bridge: { enabled: true, port: DEFAULT_BRIDGE_PORT },
    unity: {
      delivery: {
        format: 'auto',
        placeInScene: true,
        select: true,
        ping: true,
        frame: true,
        collider: 'auto',
        lodGroup: true,
        createPrefab: true,
        staticFlags: true,
        asNewCopy: false,
        focusEditor: false,
        textureMaxSize: null
      },
      projects: []
    },
    // 靶场 starts without sentries and damage
    ui: { onboardingCompleted: false, advanced: false, range: { bots: false, invincible: true } }
  }
}
