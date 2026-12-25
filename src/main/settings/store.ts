// While an existing settings file cannot be read (EBUSY, EACCES, EIO), the session runs on defaults, changes fail with
// `io` and the file is looked at again in the background.

import { copyFileSync, existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { AppFailure, appError, errnoCode, isRecord, messageOf } from '@shared/common'
import type { Locale, Logger } from '@shared/common'
import type { AppSettings, LibraryLocation, SettingsPatch } from '@shared/domain/settings'
import { settingsPatchSchema } from '@shared/ipc/schemas'
import { isInside, samePath } from '../pathInside'
import { sleepSync, writeFileAtomic, writeFileAtomicSync } from './atomicFile'
import { defaultSettings } from './defaults'
import { appSettingsSchema, droppedKeys, mergeSettings, normalizeSettings, refusedEndpointChange, refusePatchKeys } from './schema'
import type { AppPaths, SettingsStore } from './types'

export interface SettingsStoreDeps {
  paths: Pick<AppPaths, 'data' | 'defaultLibraryRoot'>
  log: Logger
  locale?: Locale
  onUnreadable?: () => void
}

export const SETTINGS_FILE = 'settings.json'

const READ_ATTEMPTS = 5
const READ_RETRY_MS = 40
const BACKGROUND_RETRY_MS = [1000, 3000, 10_000, 30_000]

type Listener = (next: AppSettings, previous: AppSettings) => void

type ReadOutcome = { state: 'missing' } | { state: 'read'; text: string } | { state: 'unreadable'; error: unknown }

function readSettingsText(file: string, attempts: number): ReadOutcome {
  for (let attempt = 1; ; attempt++) {
    try {
      return { state: 'read', text: readFileSync(file, 'utf8') }
    } catch (error) {
      const code = errnoCode(error)
      // ENOTDIR: a path component is not a directory
      if (code === 'ENOENT' || code === 'ENOTDIR') return { state: 'missing' }
      if (attempt >= attempts) return { state: 'unreadable', error }
      sleepSync(READ_RETRY_MS * attempt)
    }
  }
}

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const child of Object.values(value)) deepFreeze(child)
  }
  return value
}

export function createSettingsStore(deps: SettingsStoreDeps): SettingsStore {
  const log = deps.log.child('settings')
  const file = path.join(deps.paths.data, SETTINGS_FILE)
  const locale = deps.locale ?? 'zh-CN'
  // portable editions keep the library in `<data folder>/Library`, installed ones in Documents
  const defaultRoot = path.resolve(deps.paths.defaultLibraryRoot)
  const home: string | null = isInside(path.dirname(path.resolve(deps.paths.data)), defaultRoot) ? defaultRoot : null
  const locationFor = (libraryRoot: string): LibraryLocation => (home !== null && samePath(libraryRoot, home) ? 'data-folder' : 'custom')
  const defaults = (libraryRoot: string): AppSettings => ({ ...defaultSettings(libraryRoot, locale), libraryLocation: locationFor(libraryRoot) })
  const listeners = new Set<Listener>()

  /** A root that follows the data folder moves with it. When an older file does not say, the library page asks. */
  function placeLibrary(settings: AppSettings, raw: unknown): AppSettings {
    const written = isRecord(raw) ? raw['libraryLocation'] : undefined
    let location: LibraryLocation =
      written === 'data-folder' || written === 'custom' || written === 'unconfirmed'
        ? written
        : home !== null && !samePath(settings.libraryRoot, home)
          ? 'unconfirmed'
          : locationFor(settings.libraryRoot)
    if (home === null) location = 'custom'
    else if (location === 'unconfirmed' && samePath(settings.libraryRoot, home)) location = 'data-folder'
    if (location === 'data-folder' && home !== null) return { ...settings, libraryRoot: home, libraryLocation: location }
    return { ...settings, libraryLocation: location }
  }

  let unread = false
  let current: AppSettings = deepFreeze(load())
  let queue: Promise<unknown> = Promise.resolve()
  if (unread) scheduleAdoption(0)

  function load(): AppSettings {
    const fallback = defaults(deps.paths.defaultLibraryRoot)
    const read = readSettingsText(file, READ_ATTEMPTS)
    if (read.state === 'missing') {
      persistSync(fallback)
      return fallback
    }
    if (read.state === 'unreadable') {
      unread = true
      log.error('cannot read the settings file, using the defaults', { file, error: messageOf(read.error) })
      deps.onUnreadable?.()
      return fallback
    }
    return interpret(read.text, fallback)
  }

  function interpret(text: string, fallback: AppSettings): AppSettings {
    let raw: unknown
    try {
      // byte-order mark
      raw = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text)
    } catch (error) {
      const backup = path.join(deps.paths.data, 'settings.corrupt.json')
      try {
        copyFileSync(file, backup)
      } catch {
        // start without a backup
      }
      log.warn('settings file is not valid JSON, using the defaults', { backup, error: messageOf(error) })
      persistSync(fallback)
      return fallback
    }
    const result = normalizeSettings(raw, fallback)
    if (result.fromNewerVersion) {
      // written by a newer build, keep a copy
      const backup = path.join(deps.paths.data, `settings.v${String(result.storedVersion)}.json`)
      try {
        if (!existsSync(backup)) copyFileSync(file, backup)
      } catch {
        // as above
      }
      log.warn('settings file of a newer version, unknown parts dropped', { backup })
    }
    if (result.repaired.length > 0) log.warn('settings repaired with defaults', { paths: result.repaired })
    const settings = placeLibrary(result.settings, raw)
    if (settings.libraryRoot !== result.settings.libraryRoot) {
      log.info('library path updated to the current data folder', { stored: result.settings.libraryRoot, now: settings.libraryRoot })
    }
    if (JSON.stringify(raw) !== JSON.stringify(settings)) persistSync(settings)
    return settings
  }

  function persistSync(settings: AppSettings): void {
    try {
      writeFileAtomicSync(file, JSON.stringify(settings, null, 2))
    } catch (error) {
      log.error('cannot write the settings file', { file, error: messageOf(error) })
    }
  }

  function notify(next: AppSettings, previous: AppSettings): void {
    for (const listener of [...listeners]) {
      try {
        listener(next, previous)
      } catch (error) {
        log.error('settings listener failed', { error: messageOf(error) })
      }
    }
  }

  function adoptFile(): void {
    const read = readSettingsText(file, 1)
    if (read.state === 'unreadable') {
      log.warn('settings file not readable, change refused', { file, code: errnoCode(read.error), error: messageOf(read.error) })
      throw new AppFailure(
        appError('io', 'The settings file cannot be read right now, so the change was not saved. Try again later', {
          messageZh: '设置文件暂时无法读取，本次更改未保存，请稍后重试',
          messageJa: '設定ファイルを一時的に読み込めないため、今回の変更は保存されていません。しばらくしてからもう一度お試しください',
          retryable: true,
          details: { file, code: errnoCode(read.error) }
        })
      )
    }
    unread = false
    if (read.state === 'missing') return
    const previous = current
    current = deepFreeze(interpret(read.text, defaults(deps.paths.defaultLibraryRoot)))
    log.info('settings file readable again, settings loaded')
    if (JSON.stringify(current) !== JSON.stringify(previous)) notify(current, previous)
  }

  function scheduleAdoption(round: number): void {
    const delay = BACKGROUND_RETRY_MS[round]
    if (delay === undefined) return
    const timer = setTimeout(() => {
      queue = queue.then(() => {
        if (!unread) return
        try {
          adoptFile()
        } catch {
          scheduleAdoption(round + 1)
        }
      })
    }, delay)
    timer.unref()
  }

  function update(change: (previous: AppSettings) => AppSettings): Promise<AppSettings> {
    const run = queue.then(async () => {
      if (unread) adoptFile()
      const previous = current
      const candidate = change(previous)
      const parsed = appSettingsSchema.safeParse(candidate)
      if (!parsed.success) {
        throw new AppFailure(
          appError('validation', `Invalid settings, not saved: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`, {
            messageZh: '设置项无效，未保存',
            messageJa: '設定項目が無効なため、保存されていません',
            details: parsed.error.issues.map((i) => ({ path: i.path.map(String).join('.'), message: i.message }))
          })
        )
      }
      const next = deepFreeze(parsed.data)
      if (JSON.stringify(next) === JSON.stringify(previous)) return previous
      try {
        await writeFileAtomic(file, JSON.stringify(next, null, 2))
      } catch (cause) {
        log.error('cannot write the settings file', { file, code: errnoCode(cause), error: messageOf(cause) })
        throw new AppFailure(
          appError('io', 'Could not save the settings. Check that the data folder can be written to.', {
            messageZh: '无法保存设置，请检查数据目录是否可写',
            messageJa: '設定を保存できませんでした。データフォルダーに書き込めるか確認してください',
            details: { file, code: errnoCode(cause) }
          }),
          { cause }
        )
      }
      current = next
      notify(next, previous)
      return next
    })
    queue = run.catch(() => undefined)
    return run
  }

  function patchWith(build: (current: AppSettings) => SettingsPatch | null): Promise<AppSettings> {
    return update((previous) => {
      const patch = build(previous)
      if (patch === null) return previous
      const parsed = settingsPatchSchema.safeParse(patch)
      if (!parsed.success) {
        throw new AppFailure(appError('validation', `Invalid settings, not saved: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`, { messageZh: '设置项无效，未保存', messageJa: '設定項目が無効なため、保存されていません' }))
      }
      const refused = refusePatchKeys(droppedKeys(patch, parsed.data))
      if (refused !== null) throw new AppFailure(refused)
      const next = mergeSettings(previous, parsed.data) as AppSettings
      const refusedAddress = refusedEndpointChange(previous, next)
      if (refusedAddress !== null) throw new AppFailure(refusedAddress)
      return next
    })
  }

  return {
    get: () => current,

    patch: (patch: SettingsPatch) => patchWith(() => patch),

    patchWith,

    setLibraryRoot(libraryRoot: string): Promise<AppSettings> {
      if (!path.isAbsolute(libraryRoot)) {
        return Promise.reject(new AppFailure(appError('validation', 'The library folder must be an absolute path', { messageZh: '资产库位置必须是绝对路径', messageJa: 'ライブラリの場所は絶対パスで指定してください' })))
      }
      const next = path.normalize(libraryRoot)
      return update((previous) => ({ ...previous, libraryRoot: next, libraryLocation: locationFor(next) }))
    },

    libraryHome: () => home,

    keepLibraryLocation(): Promise<AppSettings> {
      return update((previous) => (previous.libraryLocation === 'unconfirmed' ? { ...previous, libraryLocation: 'custom' } : previous))
    },

    reset(): Promise<AppSettings> {
      return update((previous) => {
        const fresh = defaults(previous.libraryRoot)
        return {
          ...fresh,
          libraryLocation: previous.libraryLocation,
          defaults: { ...fresh.defaults, contentRightsAcknowledged: previous.defaults.contentRightsAcknowledged },
          unity: { ...fresh.unity, projects: structuredClone(previous.unity.projects) },
          ui: { ...fresh.ui, onboardingCompleted: previous.ui.onboardingCompleted }
        }
      })
    },

    defaults,

    provisional: () => unread,

    adopt(): Promise<boolean> {
      const run = queue.then(() => {
        if (!unread) return true
        try {
          adoptFile()
          return true
        } catch {
          return false
        }
      })
      queue = run.catch(() => undefined)
      return run
    },

    onChanged(listener: Listener): () => void {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    }
  }
}
