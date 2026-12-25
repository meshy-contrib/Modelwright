import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AppFailure } from '@shared/common'
import { NO_PRESET_TABLE_OVERRIDES } from '@shared/domain/preset'
import type { AppSettings, SettingsPatch } from '@shared/domain/settings'
import { defaultSettings } from '@main/settings/defaults'
import { decideUserData, resolveAppPaths } from '@main/settings/paths'
import { appSettingsSchema, mergeSettings, normalizeSettings } from '@main/settings/schema'
import { createSettingsStore, SETTINGS_FILE } from '@main/settings/store'
import { tempDirs, testLogger } from './helpers'

const dirs = tempDirs('m3d-settings-')
afterEach(() => dirs.cleanup())

function setup(initial?: unknown): { data: string; file: string; libraryRoot: string; log: ReturnType<typeof testLogger> } {
  const data = dirs.make()
  const file = path.join(data, SETTINGS_FILE)
  if (initial !== undefined) writeFileSync(file, typeof initial === 'string' ? initial : JSON.stringify(initial))
  return { data, file, libraryRoot: path.join(data, 'Library'), log: testLogger() }
}

function storeOf(ctx: ReturnType<typeof setup>): ReturnType<typeof createSettingsStore> {
  return createSettingsStore({ paths: { data: ctx.data, defaultLibraryRoot: ctx.libraryRoot }, log: ctx.log })
}

const readFile = (file: string): AppSettings => JSON.parse(readFileSync(file, 'utf8')) as AppSettings

describe('defaults', () => {
  it('match the settings schema', () => {
    const d = defaultSettings('D:\\Lib')
    expect(appSettingsSchema.safeParse(d).success).toBe(true)
    expect(d.proxy).toEqual({ mode: 'system' })
    expect(d.model3d.defaultProvider).toBe('tripo')
    expect(d.language).toBe('zh-CN')
    expect(defaultSettings('D:\\Lib', 'en').language).toBe('en')
  })

  it('are new objects on every call', () => {
    const a = defaultSettings('x')
    a.model3d.providers.tripo.poolLimits['gen'] = 9
    a.presetOverrides.triMatrix.food = {}
    expect(defaultSettings('x').model3d.providers.tripo.poolLimits).toEqual({})
    expect(defaultSettings('x').presetOverrides.triMatrix).toEqual({})
  })
})

describe('loading settings', () => {
  it('writes the defaults on first run', () => {
    const ctx = setup()
    const store = storeOf(ctx)
    expect(store.get().libraryRoot).toBe(ctx.libraryRoot)
    expect(existsSync(ctx.file)).toBe(true)
    expect(readFile(ctx.file)).toEqual(store.get())
    expect(store.defaults('Z:\\x').libraryRoot).toBe('Z:\\x')
  })

  it('backs up a file with invalid JSON and uses the defaults', () => {
    const ctx = setup('{ "language": "en", ')
    const store = storeOf(ctx)
    expect(store.get()).toEqual(store.defaults(ctx.libraryRoot))
    expect(readFileSync(path.join(ctx.data, 'settings.corrupt.json'), 'utf8')).toContain('"language"')
    expect(ctx.log.lines.some((l) => l.level === 'warn')).toBe(true)
    expect(readFile(ctx.file)).toEqual(store.get())
  })

  it('uses the defaults for JSON that is not an object', () => {
    const ctx = setup('[1,2,3]')
    const store = storeOf(ctx)
    expect(store.get()).toEqual(store.defaults(ctx.libraryRoot))
  })

  it('migrates a file without schemaVersion', () => {
    const ctx = setup({ language: 'en', libraryRoot: 'E:\\Models', bridge: { port: 30000 }, legacyKey: { a: 1 } })
    const s = storeOf(ctx).get()
    expect(s.schemaVersion).toBe(1)
    expect(s.language).toBe('en')
    expect(s.libraryRoot).toBe('E:\\Models')
    expect(s.bridge).toEqual({ enabled: true, port: 30000 })
    expect(s.naming.folderPattern).toBe('{Slug}_{id6}')
    expect('legacyKey' in s).toBe(false)
    expect(readFile(ctx.file)).toEqual(s)
  })

  it('repairs invalid values and keeps the rest', () => {
    const base = defaultSettings('E:\\Models')
    const ctx = setup({
      ...base,
      language: 'fr',
      proxy: { mode: 'manual', scheme: 'http', host: '127.0.0.1', port: 7890, username: null, bypass: null },
      bridge: { enabled: false, port: 80 },
      model3d: {
        defaultProvider: 'tripo',
        providers: { ...base.model3d.providers, tripo: { region: 'cn', baseUrl: null, defaultModel: null, poolLimits: { gen: 3, bad: -1 } } }
      },
      unity: {
        delivery: base.unity.delivery,
        projects: [
          { path: 'D:/Game', manual: true, prefs: { pinned: true, format: 'auto', importRoot: null } },
          { path: 'D:/Broken', manual: 'yes' }
        ]
      }
    })
    const s = storeOf(ctx).get()
    expect(s.language).toBe('zh-CN')
    expect(s.proxy).toEqual({ mode: 'manual', scheme: 'http', host: '127.0.0.1', port: 7890, username: null, bypass: null })
    expect(s.bridge).toEqual({ enabled: false, port: 23610 })
    expect(s.model3d.providers.tripo).toEqual({ region: 'cn', baseUrl: null, defaultModel: null, poolLimits: { gen: 3 } })
    expect(s.unity.projects).toEqual([{ path: 'D:/Game', manual: true, prefs: { pinned: true, format: 'auto', importRoot: null } }])
    expect(s.libraryRoot).toBe('E:\\Models')
    expect(ctx.log.lines.some((l) => l.level === 'warn' && l.message.includes('repaired'))).toBe(true)
  })

  it('replaces an unusable proxy with the default', () => {
    const s = storeOf(setup({ ...defaultSettings('E:\\M'), proxy: { mode: 'manual', host: '' } })).get()
    expect(s.proxy).toEqual({ mode: 'system' })
  })

  it('keeps a backup of a file written by a newer version', () => {
    const ctx = setup({ ...defaultSettings('E:\\M'), schemaVersion: 7, language: 'en', future: true })
    const s = storeOf(ctx).get()
    expect(s.schemaVersion).toBe(1)
    expect(s.language).toBe('en')
    expect(existsSync(path.join(ctx.data, 'settings.v7.json'))).toBe(true)
  })

  it('returns frozen settings', () => {
    const s = storeOf(setup()).get()
    expect(() => {
      ;(s as { language: string }).language = 'en'
    }).toThrow(TypeError)
    expect(() => {
      s.unity.projects.push({ path: 'x', manual: true, prefs: { pinned: false, format: 'auto', importRoot: null } })
    }).toThrow(TypeError)
  })

  it('starts when the data folder cannot be written', () => {
    const data = dirs.make()
    // a file in place of the data directory makes every write fail
    const blocked = path.join(data, 'blocked')
    writeFileSync(blocked, 'x')
    const log = testLogger()
    const store = createSettingsStore({ paths: { data: path.join(blocked, 'data'), defaultLibraryRoot: 'L' }, log })
    expect(store.get().libraryRoot).toBe('L')
    expect(log.lines.some((l) => l.level === 'error')).toBe(true)
  })
})

describe('changing settings', () => {
  it('merges a patch, saves it and notifies listeners', async () => {
    const ctx = setup()
    const store = storeOf(ctx)
    const seen: Array<[string, string]> = []
    const off = store.onChanged((next, previous) => seen.push([next.language, previous.language]))
    const next = await store.patch({
      language: 'en',
      model3d: { providers: { tripo: { region: 'global', poolLimits: { gen: 4 } } } },
      naming: { textureSuffixes: { baseColor: '_BC' } },
      defaults: { preset: { overrides: { tris: 5000 } } }
    })
    expect(next.language).toBe('en')
    expect(next.model3d.providers.tripo).toEqual({ region: 'global', baseUrl: null, defaultModel: null, poolLimits: { gen: 4 } })
    expect(next.model3d.providers.meshy.region).toBe('auto')
    expect(next.naming.textureSuffixes).toEqual({ baseColor: '_BC', normal: '_Normal', mask: '_Mask', emission: '_Emission' })
    expect(next.defaults.preset.overrides.tris).toBe(5000)
    expect(next.defaults.preset.assetType).toBe('prop_medium')
    expect(store.get()).toBe(next)
    expect(readFile(ctx.file)).toEqual(next)
    expect(seen).toEqual([['en', 'zh-CN']])
    off()
    await store.patch({ language: 'zh-CN' })
    expect(seen).toHaveLength(1)
  })

  it('replaces arrays, the proxy and preset overrides as a whole', async () => {
    const store = storeOf(setup())
    await store.patch({
      presetOverrides: { ...NO_PRESET_TABLE_OVERRIDES, triMatrix: { weapon: { mobile_low: [1, 2, 3] } }, scale: { weapon: { default: { longest: 1 } } } },
      proxy: { mode: 'manual', scheme: 'socks5', host: 'localhost', port: 1080, username: 'u', bypass: '<local>' },
      unity: { projects: [{ path: 'D:/A', manual: true, prefs: { pinned: false, format: 'auto', importRoot: null } }] }
    })
    const next = await store.patch({
      presetOverrides: { ...NO_PRESET_TABLE_OVERRIDES, triMatrix: { food: { pc_console: [4, 5, 6] } } },
      proxy: { mode: 'pac', url: 'http://127.0.0.1/proxy.pac' },
      unity: { projects: [{ path: 'D:/B', manual: false, prefs: { pinned: true, format: 'fbx', importRoot: 'Assets/Art' } }] }
    })
    expect(next.presetOverrides).toEqual({ ...NO_PRESET_TABLE_OVERRIDES, triMatrix: { food: { pc_console: [4, 5, 6] } } })
    expect(next.proxy).toEqual({ mode: 'pac', url: 'http://127.0.0.1/proxy.pac' })
    expect(next.unity.projects.map((p) => p.path)).toEqual(['D:/B'])
    expect(next.unity.delivery.placeInScene).toBe(true)
  })

  it('rejects a patch with libraryRoot or schemaVersion', async () => {
    const ctx = setup()
    const store = storeOf(ctx)
    const error = await store.patch({ libraryRoot: 'C:\\Windows', schemaVersion: 9, language: 'en' } as unknown as SettingsPatch).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(AppFailure)
    expect((error as AppFailure).error.kind).toBe('validation')
    expect(store.get().libraryRoot).toBe(ctx.libraryRoot)
    expect(store.get().schemaVersion).toBe(1)
    expect(store.get().language).toBe('zh-CN')
  })

  it('rejects an invalid patch and keeps the settings', async () => {
    const ctx = setup()
    const store = storeOf(ctx)
    const before = store.get()
    let fired = false
    store.onChanged(() => (fired = true))
    const error = await store.patch({ bridge: { port: 80 } }).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(AppFailure)
    expect((error as AppFailure).error.kind).toBe('validation')
    expect(store.get()).toBe(before)
    expect(readFile(ctx.file)).toEqual(before)
    expect(fired).toBe(false)
    expect((await store.patch({ bridge: { port: 23611 } })).bridge.port).toBe(23611)
  })

  it('skips saving and notifying when a patch changes no value', async () => {
    const ctx = setup()
    const store = storeOf(ctx)
    let count = 0
    store.onChanged(() => count++)
    rmSync(ctx.file)
    const same = await store.patch({ language: 'zh-CN' })
    expect(same).toBe(store.get())
    expect(count).toBe(0)
    expect(existsSync(ctx.file)).toBe(false)
  })

  it('keeps every change of overlapping patches', async () => {
    const ctx = setup()
    const store = storeOf(ctx)
    await Promise.all([
      store.patch({ language: 'en' }),
      store.patch({ bridge: { port: 24000 } }),
      store.patch({ ui: { onboardingCompleted: true } }),
      store.patch({ defaults: { confirmCostAboveCredits: 5 } })
    ])
    const s = readFile(ctx.file)
    expect([s.language, s.bridge.port, s.ui.onboardingCompleted, s.defaults.confirmCostAboveCredits]).toEqual(['en', 24000, true, 5])
    expect(readdirSync(ctx.data).filter((f) => f.endsWith('.tmp'))).toEqual([])
  })

  it('sets the library root to an absolute path only', async () => {
    const store = storeOf(setup())
    const abs = path.resolve('some', 'library')
    expect((await store.setLibraryRoot(abs)).libraryRoot).toBe(abs)
    await expect(store.setLibraryRoot('relative/dir')).rejects.toBeInstanceOf(AppFailure)
  })

  it('resets to defaults but keeps library root and projects', async () => {
    const store = storeOf(setup())
    const root = path.resolve('kept-root')
    const projects = [{ path: 'D:/Game', manual: true, prefs: { pinned: true, format: 'glb' as const, importRoot: null } }]
    await store.setLibraryRoot(root)
    await store.patch({ language: 'en', unity: { projects, delivery: { placeInScene: false } }, bridge: { port: 30000 } })
    const s = await store.reset()
    expect(s.libraryRoot).toBe(root)
    expect(s.unity.projects).toEqual(projects)
    expect(s.unity.delivery.placeInScene).toBe(true)
    expect(s.language).toBe('zh-CN')
    expect(s.bridge.port).toBe(23610)
  })

  it('calls the other listeners when one throws', async () => {
    const ctx = setup()
    const store = storeOf(ctx)
    let second = 0
    store.onChanged(() => {
      throw new Error('listener bug')
    })
    store.onChanged(() => second++)
    await store.patch({ language: 'en' })
    expect(second).toBe(1)
    expect(ctx.log.lines.some((l) => l.level === 'error' && l.message.includes('listener'))).toBe(true)
  })
})

describe('mergeSettings and normalizeSettings', () => {
  it('leaves its inputs alone and ignores prototype keys', () => {
    const base = { a: { b: 1, c: [1, 2] }, d: 1 }
    const patch = JSON.parse('{"a":{"c":[9]},"__proto__":{"polluted":true}}') as unknown
    const out = mergeSettings(base, patch) as typeof base
    expect(out).toEqual({ a: { b: 1, c: [9] }, d: 1 })
    expect(base.a.c).toEqual([1, 2])
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined()
  })

  it('drops an invalid preset override row and keeps the others', () => {
    const d = defaultSettings('L')
    const raw = { ...d, presetOverrides: { ...d.presetOverrides, triMatrix: { weapon: { webgl: [1, 2, 3] }, food: { webgl: 'nope' } } } }
    const out = normalizeSettings(raw, d)
    expect(out.settings.presetOverrides.triMatrix).toEqual({ weapon: { webgl: [1, 2, 3] } })
    expect(out.repaired).toEqual(['presetOverrides.triMatrix.food'])
  })

  it('leaves a valid document unchanged', () => {
    const d = defaultSettings('L')
    const out = normalizeSettings(structuredClone(d), d)
    expect(out.repaired).toEqual([])
    expect(out.settings).toEqual(d)
  })
})

describe('app paths', () => {
  const base = { exeDir: path.resolve('app'), portableFlag: false, packaged: true, installed: false }

  it('prefers the M3D_USER_DATA override', () => {
    const d = decideUserData({ ...base, env: { M3D_USER_DATA: 'tmp/ud', PORTABLE_EXECUTABLE_DIR: 'X:\\stick' }, portableFlag: true })
    expect(d).toEqual({ dir: path.resolve('tmp/ud'), portable: false, selfContained: true, reason: 'override' })
  })

  it('puts portable data next to the portable exe', () => {
    const d = decideUserData({ ...base, env: { PORTABLE_EXECUTABLE_DIR: path.resolve('stick') } })
    expect(d).toEqual({ dir: path.join(path.resolve('stick'), 'Modelwright-Data'), portable: true, selfContained: true, reason: 'portable-exe' })
  })

  it('uses PORTABLE_EXECUTABLE_DIR only in a portable copy', () => {
    // child processes of a portable app inherit the variable
    const env = { PORTABLE_EXECUTABLE_DIR: path.resolve('stick') }
    const perUser = { dir: null, portable: false, selfContained: false, reason: 'default' }
    expect(decideUserData({ ...base, env, packaged: false })).toEqual(perUser)
    expect(decideUserData({ ...base, env, installed: true })).toEqual(perUser)
    expect(decideUserData({ ...base, env, packaged: false, installed: true })).toEqual(perUser)
  })

  it('uses portable.flag only in a packaged build', () => {
    expect(decideUserData({ ...base, env: {}, portableFlag: true })).toEqual({
      dir: path.join(base.exeDir, 'data'),
      portable: true,
      selfContained: true,
      reason: 'portable-flag'
    })
    expect(decideUserData({ ...base, env: {}, portableFlag: true, packaged: false }).dir).toBeNull()
    expect(decideUserData({ ...base, env: {} })).toEqual({ dir: null, portable: false, selfContained: false, reason: 'default' })
  })

  it('derives the folders from userData, resources and documents', () => {
    const ud = path.resolve('ud')
    const p = resolveAppPaths({ userData: ud, resources: path.resolve('res'), unityPlugin: null, documents: path.resolve('docs'), selfContained: false })
    expect(p).toEqual({
      userData: ud,
      data: path.join(ud, 'data'),
      logs: path.join(ud, 'logs'),
      temp: path.join(ud, 'temp'),
      resources: path.resolve('res'),
      unityPlugin: path.join(path.resolve('res'), 'unity', 'com.modelwright.bridge'),
      defaultLibraryRoot: path.join(path.resolve('docs'), 'Modelwright')
    })
    const portable = resolveAppPaths({ userData: ud, resources: 'res', unityPlugin: path.resolve('plugin'), documents: 'docs', selfContained: true })
    expect(portable.defaultLibraryRoot).toBe(path.join(ud, 'Library'))
    expect(portable.unityPlugin).toBe(path.resolve('plugin'))
  })
})

describe('retired image models', () => {
  it('replaces a retired model and keeps a current one', () => {
    const d = defaultSettings('D:\\Lib')
    const raw = structuredClone(d) as unknown as Record<string, unknown>
    const image = structuredClone(d.image)
    image.openaiCompat.model = 'doubao-seedream-4-5-251128'
    const out = normalizeSettings({ ...raw, image }, d)
    expect(out.settings.image.openaiCompat.model).toBe('doubao-seedream-5-0-pro-260628')
    expect(out.repaired).toContain('image.openaiCompat.model')

    image.openaiCompat.model = 'doubao-seedream-5-0-flash-260915'
    const kept = normalizeSettings({ ...raw, image }, d)
    expect(kept.settings.image.openaiCompat.model).toBe('doubao-seedream-5-0-flash-260915')
    expect(kept.repaired).toEqual([])
  })

  it('keeps a retired model name on a custom gateway', () => {
    const d = defaultSettings('D:\\Lib')
    const raw = structuredClone(d) as unknown as Record<string, unknown>
    const image = structuredClone(d.image)
    image.openaiCompat = { dialect: 'custom', baseUrl: 'https://gateway.example.com/v1', model: 'doubao-seedream-4-5-251128' }
    const gateway = normalizeSettings({ ...raw, image }, d)
    expect(gateway.settings.image.openaiCompat.model).toBe('doubao-seedream-4-5-251128')
    expect(gateway.repaired).toEqual([])
    image.openaiCompat = { dialect: 'ark', baseUrl: '', model: 'doubao-seedream-4-0-250828' }
    expect(normalizeSettings({ ...raw, image }, d).settings.image.openaiCompat.model).toBe('doubao-seedream-5-0-pro-260628')
    image.openaiCompat = { dialect: 'custom', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3/', model: 'doubao-seedream-5-0-lite-260128' }
    expect(normalizeSettings({ ...raw, image }, d).settings.image.openaiCompat.model).toBe('doubao-seedream-5-0-pro-260628')
  })
})
