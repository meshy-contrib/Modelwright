import { z } from 'zod'
import { LOCALES, appError, isRecord, valueAt } from '@shared/common'
import type { AppError, LocalizedText } from '@shared/common'
import { liveImageModelId, liveLlmModelId } from '@shared/data/retiredModels'
import { IMAGE_PROVIDER_IDS, LLM_PROVIDER_IDS, MODEL3D_PROVIDER_IDS } from '@shared/domain/provider'
import { BRIDGE_PORT_MAX, BRIDGE_PORT_MIN, NAMING_FOLDER_PATTERN_MAX, NAMING_MAX_PATH_MAX, NAMING_MAX_PATH_MIN } from '@shared/domain/settings'
import type { AppSettings } from '@shared/domain/settings'
import { PLAIN_HTTP_HOSTS_MAX, configuredEndpoints, endpointProblem, endpointProblemText, isConfirmablePlainHttpHost, plainHttpHostsInUse } from '@shared/domain/endpoint'
import {
  deliveryOptionsSchema,
  presetSelectionSchema,
  presetTableOverridesSchema,
  proxySettingsSchema
} from '@shared/ipc/schemas'

export const SETTINGS_SCHEMA_VERSION = 1

const REPLACED_WHOLE: ReadonlySet<string> = new Set(['proxy', 'presetOverrides'])

const model3dProviderSettings = z.object({
  region: z.string().min(1),
  baseUrl: z.string().nullable(),
  defaultModel: z.string().nullable(),
  poolLimits: z.record(z.string(), z.number().int().positive())
})

const unityProjectPrefs = z.object({
  pinned: z.boolean(),
  format: z.enum(['auto', 'glb', 'fbx', 'obj']),
  importRoot: z.string().nullable()
})

export const appSettingsSchema = z.object({
  schemaVersion: z.literal(SETTINGS_SCHEMA_VERSION),
  language: z.enum(LOCALES),
  libraryRoot: z.string().min(1),
  libraryLocation: z.enum(['data-folder', 'custom', 'unconfirmed']),
  proxy: proxySettingsSchema,
  network: z.object({ plainHttpHosts: z.array(z.string().refine(isConfirmablePlainHttpHost)).max(PLAIN_HTTP_HOSTS_MAX) }),
  model3d: z.object({
    defaultProvider: z.enum(MODEL3D_PROVIDER_IDS),
    providers: z.object({
      tripo: model3dProviderSettings,
      meshy: model3dProviderSettings,
      hunyuan: model3dProviderSettings,
      demo: model3dProviderSettings
    })
  }),
  image: z.object({
    defaultProvider: z.enum(IMAGE_PROVIDER_IDS).nullable(),
    openaiCompat: z.object({
      dialect: z.enum(['openai', 'ark', 'dashscope', 'siliconflow', 'zhipu', 'custom']),
      baseUrl: z.string(),
      model: z.string()
    }),
    tripoImage: z.object({ model: z.string() }),
    gemini: z.object({ baseUrl: z.string().nullable(), model: z.string() })
  }),
  llm: z.object({
    defaultProvider: z.enum(LLM_PROVIDER_IDS).nullable(),
    anthropic: z.object({ baseUrl: z.string().nullable(), model: z.string() }),
    openaiCompat: z.object({
      profile: z.string(),
      baseUrl: z.string(),
      model: z.string(),
      visionModel: z.string().nullable(),
      unlisted: z.object({ vision: z.boolean(), structured: z.enum(['json_schema', 'json_object', 'none']) })
    })
  }),
  defaults: z.object({
    preset: presetSelectionSchema,
    oneClick: z.object({
      enabled: z.boolean(),
      postprocess: z.boolean(),
      deliver: z.boolean(),
      projectPath: z.string().nullable()
    }),
    confirmCostAboveCredits: z.number().nonnegative(),
    contentRightsAcknowledged: z.boolean()
  }),
  presetOverrides: presetTableOverridesSchema,
  naming: z.object({
    preset: z.enum(['modelwright-default', 'unity-style-guide', 'custom']),
    staticMeshPrefix: z.string().max(8),
    skeletalMeshPrefix: z.string().max(8),
    texturePrefix: z.string().max(8),
    textureSuffixes: z.object({ baseColor: z.string(), normal: z.string(), mask: z.string(), emission: z.string() }),
    folderPattern: z.string().min(1).max(NAMING_FOLDER_PATTERN_MAX),
    maxPathLength: z.number().int().min(NAMING_MAX_PATH_MIN).max(NAMING_MAX_PATH_MAX)
  }),
  bridge: z.object({ enabled: z.boolean(), port: z.number().int().min(BRIDGE_PORT_MIN).max(BRIDGE_PORT_MAX) }),
  unity: z.object({
    delivery: deliveryOptionsSchema,
    projects: z.array(z.object({ path: z.string().min(1).max(1024), manual: z.boolean(), prefs: unityProjectPrefs }))
  }),
  ui: z.object({ onboardingCompleted: z.boolean(), advanced: z.boolean(), range: z.object({ bots: z.boolean(), invincible: z.boolean() }) })
}) satisfies z.ZodType<AppSettings>

// merge

type Plain = Record<string, unknown>

/** Objects merge key by key, arrays and scalars replace, `undefined` keeps the base value. */
export function mergeSettings(base: unknown, patch: unknown): unknown {
  return merge(base, patch, 0)
}

function merge(base: unknown, patch: unknown, depth: number): unknown {
  if (patch === undefined) return structuredClone(base)
  if (!isRecord(base) || !isRecord(patch)) return structuredClone(patch)
  const out: Plain = {}
  for (const key of Object.keys(base)) out[key] = structuredClone(base[key])
  for (const key of Object.keys(patch)) {
    // prototype pollution
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue
    const value = patch[key]
    if (value === undefined) continue
    out[key] = depth === 0 && REPLACED_WHOLE.has(key) ? structuredClone(value) : merge(base[key], value, depth + 1)
  }
  return out
}

// what a patch may not carry

/** Paths in `sent` that are missing in `kept`, e.g. `['model3d', 'providers', 'tripo', 'regoin']`. */
export function droppedKeys(sent: unknown, kept: unknown): Array<Array<string | number>> {
  const found: Array<Array<string | number>> = []
  const walk = (a: unknown, b: unknown, at: Array<string | number>): void => {
    if (Array.isArray(a) && Array.isArray(b)) {
      a.forEach((item, index) => walk(item, b[index], [...at, index]))
    } else if (isRecord(a) && isRecord(b)) {
      for (const key of Object.keys(a)) {
        if (a[key] === undefined) continue
        if (Object.hasOwn(b, key)) walk(a[key], b[key], [...at, key])
        else found.push([...at, key])
      }
    }
  }
  walk(sent, kept, [])
  return found
}

const NOT_PATCHABLE: Readonly<Record<string, LocalizedText>> = {
  libraryRoot: {
    en: 'Change the library location (libraryRoot) under “Settings → Asset library”',
    zh: '资产库位置（libraryRoot）请在「设置 → 资产库」中更改',
    ja: 'ライブラリの場所（libraryRoot）は「設定 → ライブラリ」で変更してください'
  },
  libraryLocation: {
    en: 'libraryLocation follows the library location and cannot be changed on its own',
    zh: 'libraryLocation 由资产库位置决定，无法单独修改',
    ja: 'libraryLocation はライブラリの場所によって決まるため、個別に変更できません'
  },
  schemaVersion: {
    en: 'schemaVersion is the version of the settings file and cannot be changed',
    zh: 'schemaVersion 是设置文件的版本号，无法修改',
    ja: 'schemaVersion は設定ファイルのバージョン番号のため、変更できません'
  }
}

const SETTING_NAME = /^[A-Za-z][A-Za-z0-9]{0,29}$/
const MAX_NAMED = 5

function pathName(path: ReadonlyArray<string | number>): string {
  let out = ''
  for (const segment of path) {
    if (typeof segment === 'number') out += `[${segment}]`
    else out += `${out === '' ? '' : '.'}${SETTING_NAME.test(segment) ? segment : '…'}`
  }
  return out
}

export function refusePatchKeys(dropped: ReadonlyArray<ReadonlyArray<string | number>>): AppError | null {
  if (dropped.length === 0) return null
  const fixed = dropped.flatMap((path) => {
    const key = path.length === 1 ? path[0] : undefined
    const text = typeof key === 'string' && Object.hasOwn(NOT_PATCHABLE, key) ? NOT_PATCHABLE[key] : undefined
    return text === undefined ? [] : [{ key: String(key), text }]
  })
  const others = dropped.filter((path) => !(path.length === 1 && fixed.some((entry) => entry.key === path[0]))).map(pathName)
  const named = others.slice(0, MAX_NAMED)
  const more = others.length - named.length
  const en = fixed.map((entry) => entry.text.en)
  const zh = fixed.map((entry) => entry.text.zh)
  const ja = fixed.map((entry) => entry.text.ja)
  if (named.length > 0) {
    en.push(`${others.length === 1 ? 'Unknown setting' : 'Unknown settings'}: ${named.join(', ')}${more > 0 ? ` (and ${more} more)` : ''}`)
    zh.push(`没有${others.length === 1 ? '这个' : '这些'}设置项：${named.join('、')}${more > 0 ? ` 等 ${others.length} 个` : ''}`)
    ja.push(`存在しない設定項目：${named.join('、')}${more > 0 ? ` など ${others.length} 件` : ''}`)
  }
  return appError('validation', `${en.join('. ')}. Nothing was saved.`, {
    messageZh: `${zh.join('；')}。设置未保存。`,
    messageJa: `${ja.join('。')}。設定は保存されていません。`,
    details: { channel: 'settings:patch', unknownKeys: others.slice(0, 50), notPatchable: fixed.map((entry) => entry.key) }
  })
}

export function refusedEndpointChange(previous: AppSettings, next: AppSettings): AppError | null {
  const confirmedBefore = new Set(previous.network.plainHttpHosts)
  for (const host of next.network.plainHttpHosts) {
    if (confirmedBefore.has(host) || isConfirmablePlainHttpHost(host)) continue
    return appError('validation', `Plain http cannot be allowed for "${host}": it is only available for hosts on a local network. Nothing was saved.`, {
      messageZh: `无法为「${host}」允许明文连接，仅支持局域网中的主机。设置未保存。`,
      messageJa: `「${host}」は平文接続を許可できません。許可できるのはローカルネットワーク上のホストだけです。設定は保存されていません。`,
      details: { channel: 'settings:patch', reason: 'plain_http_host_refused', host }
    })
  }
  const before = new Map(configuredEndpoints(previous).map((endpoint) => [endpoint.path, endpoint.url]))
  for (const endpoint of configuredEndpoints(next)) {
    if (before.get(endpoint.path) === endpoint.url) continue
    const problem = endpointProblem(endpoint.url, next.network.plainHttpHosts)
    if (problem === null) continue
    const text = endpointProblemText(problem, endpoint.url)
    return appError('validation', `${text.en}. Nothing was saved.`, {
      messageZh: `${text.zh}。设置未保存。`,
      messageJa: `${text.ja}。設定は保存されていません。`,
      details: { channel: 'settings:patch', reason: 'endpoint_refused', problem, path: endpoint.path }
    })
  }
  return null
}

// repair

const MAX_REPAIR_ROUNDS = 64

export interface NormalizedSettings {
  settings: AppSettings
  repaired: string[]
  fromNewerVersion: boolean
  storedVersion: number | null
}

/** Keeps the file's library root even when all else is reset. `nowMs`: some models are replaced from a date on. */
export function normalizeSettings(raw: unknown, defaults: AppSettings, nowMs: number = Date.now()): NormalizedSettings {
  if (!isRecord(raw)) {
    return { settings: structuredClone(defaults), repaired: raw === undefined ? [] : ['<root>'], fromNewerVersion: false, storedVersion: null }
  }
  const storedVersion =
    typeof raw['schemaVersion'] === 'number' && Number.isInteger(raw['schemaVersion']) && raw['schemaVersion'] >= 0
      ? raw['schemaVersion']
      : 0
  const fromNewerVersion = storedVersion > SETTINGS_SCHEMA_VERSION

  let candidate = mergeSettings(defaults, { ...raw, schemaVersion: SETTINGS_SCHEMA_VERSION }) as Plain
  const repaired: string[] = []

  // a repair can uncover the next problem, hence the rounds
  for (let round = 0; round < MAX_REPAIR_ROUNDS; round++) {
    const parsed = appSettingsSchema.safeParse(candidate)
    if (parsed.success) {
      // files from before the `network` part keep the private-network addresses they already use
      if (!isRecord(raw['network'])) parsed.data.network.plainHttpHosts = plainHttpHostsInUse(parsed.data)
      // retired models get their successor on the provider's own endpoint. Custom addresses keep their model
      const compat = parsed.data.image.openaiCompat
      const live = liveImageModelId(compat.model, compat, nowMs)
      if (live !== compat.model) {
        compat.model = live
        repaired.push('image.openaiCompat.model')
      }
      const llm = parsed.data.llm
      const anthropicEndpoint = { preset: 'anthropic', baseUrl: llm.anthropic.baseUrl ?? '' }
      const liveAnthropic = liveLlmModelId(llm.anthropic.model, anthropicEndpoint, nowMs)
      if (liveAnthropic !== llm.anthropic.model) {
        llm.anthropic.model = liveAnthropic
        repaired.push('llm.anthropic.model')
      }
      const chatEndpoint = { preset: llm.openaiCompat.profile, baseUrl: llm.openaiCompat.baseUrl }
      const liveChat = liveLlmModelId(llm.openaiCompat.model, chatEndpoint, nowMs)
      if (liveChat !== llm.openaiCompat.model) {
        llm.openaiCompat.model = liveChat
        repaired.push('llm.openaiCompat.model')
      }
      const vision = llm.openaiCompat.visionModel
      if (vision !== null) {
        const liveVision = liveLlmModelId(vision, chatEndpoint, nowMs)
        if (liveVision !== vision) {
          llm.openaiCompat.visionModel = liveVision
          repaired.push('llm.openaiCompat.visionModel')
        }
      }
      return { settings: parsed.data, repaired, fromNewerVersion, storedVersion }
    }
    const planned = new Map<string, Repair>()
    for (const issue of parsed.error.issues) {
      const path = issue.path.filter((p): p is string | number => typeof p === 'string' || typeof p === 'number')
      const repair = planRepair(candidate, defaults, path)
      if (repair) planned.set(JSON.stringify(repair.at), repair)
    }
    const repairs = [...planned.values()].filter((repair) => !repair.at.some((_, length) => length > 0 && planned.has(JSON.stringify(repair.at.slice(0, length)))))
    if (repairs.length === 0) break
    // highest index first because removals shift later entries
    repairs.sort((a, b) => comparePaths(b.at, a.at))
    for (const repair of repairs) {
      applyRepair(candidate, defaults, repair)
      repaired.push(repair.at.join('.'))
    }
  }
  // beyond repair: defaults plus the file's library root
  const settings = structuredClone(defaults)
  const libraryRoot = raw['libraryRoot']
  if (typeof libraryRoot === 'string' && libraryRoot.length > 0) settings.libraryRoot = libraryRoot
  return { settings, repaired: [...repaired, '<root>'], fromNewerVersion, storedVersion }
}

interface Repair {
  at: Array<string | number>
  kind: 'remove' | 'default' | 'drop'
}

function planRepair(doc: Plain, defaults: AppSettings, path: Array<string | number>): Repair | null {
  for (let length = path.length; length >= 1; length--) {
    const at = path.slice(0, length)
    const parentPath = at.slice(0, -1)
    const key = at[at.length - 1]
    const parent = valueAt(doc, parentPath)
    if (key === undefined) return null
    if (Array.isArray(parent) && typeof key === 'number') return { at, kind: 'remove' }
    if (valueAt(defaults, at) !== undefined && isRecord(parent)) return { at, kind: 'default' }
    // entry of a free-form record (pool limits, table overrides): drop it, keep the siblings
    if (isRecord(parent) && Object.hasOwn(parent, String(key)) && valueAt(defaults, parentPath) !== undefined) {
      return { at, kind: 'drop' }
    }
  }
  return null
}

function applyRepair(doc: Plain, defaults: AppSettings, repair: Repair): void {
  const key = repair.at[repair.at.length - 1]
  const parent = valueAt(doc, repair.at.slice(0, -1))
  if (key === undefined) return
  if (repair.kind === 'remove') {
    if (Array.isArray(parent) && typeof key === 'number') parent.splice(key, 1)
  } else if (isRecord(parent)) {
    if (repair.kind === 'default') parent[String(key)] = structuredClone(valueAt(defaults, repair.at))
    else delete parent[String(key)]
  }
}

function comparePaths(a: ReadonlyArray<string | number>, b: ReadonlyArray<string | number>): number {
  const shared = Math.min(a.length, b.length)
  for (let i = 0; i < shared; i++) {
    const x = a[i]
    const y = b[i]
    if (x === y || x === undefined || y === undefined) continue
    if (typeof x === 'number' && typeof y === 'number') return x - y
    return String(x) < String(y) ? -1 : 1
  }
  return a.length - b.length
}
