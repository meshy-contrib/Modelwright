// Before `ready`, in this order: userData location, privileged schemes, GPU switches, single-instance lock.
// No top-level `await app.whenReady()`: Electron holds `ready` until the ESM entry has finished evaluating.
// An exception during module evaluation ends in Electron's raw error dialog.

import { app, dialog, ipcMain, screen, session } from 'electron'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { appError, errorText, localeOfTag, messageOf, pickText, toAppError } from '@shared/common'
import type { AppError } from '@shared/common'
import type { IpcEvents } from '@shared/ipc/contract'
import { getAppState, setAppState } from './bootstrap/appState'
import { compose } from './bootstrap/compose'
import type { Composition } from './bootstrap/compose'
import { applyGpuSwitches } from './bootstrap/gpu'
import { createLogger, initLogging, installProcessErrorLogging } from './bootstrap/logging'
import { buildAppPaths, configureUserData, prepareAppDirs } from './bootstrap/paths'
import type { UserDataSetup } from './bootstrap/paths'
import { acquireSingleInstanceLock } from './bootstrap/singleInstance'
import { ipcHandlers } from './ipc/handlers'
import { installConsentDialogs } from './ipc/handlers/app'
import { applyNetSwitches } from './net'
import { createSenderGuard, installIpcRouter } from './ipc/router'
import { APP_ENTRY_URL, APP_ORIGIN, originOf, registerProtocolHandlers, registerSchemes } from './protocol'
import { isInstalledEdition } from './settings/paths'
import {
  createMainWindow,
  fitWindowBounds,
  focusMainWindow,
  formatWindowState,
  lockDownSession,
  MIN_WINDOW_SIZE,
  parseWindowState,
  WINDOW_STATE_KEY
} from './windows'
// electron-vite: path of the worker's own chunk
import meshWorkerPath from './workers/mesh/entry?modulePath'

function devServerUrl(): string | null {
  const url = process.env['ELECTRON_RENDERER_URL']
  if (app.isPackaged || !url) return null
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'http:' && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') ? url : null
  } catch {
    return null
  }
}

let composition: Composition | null = null
let quitting = false

/** Settings are not loaded yet, so the system language decides. */
function showBootError(error: AppError): void {
  const locale = localeOfTag(app.getLocale())
  const title = pickText({ zh: '模匠无法启动', en: 'Modelwright could not start', ja: 'Modelwright を起動できませんでした' }, locale)
  dialog.showErrorBox(title, pickText(errorText(error), locale))
}

function refuseToStart(failure: NonNullable<UserDataSetup['failure']>): void {
  showBootError(
    appError('io', `The data folder cannot be used: ${failure.dir} (${messageOf(failure.error)})`, {
      messageZh: `数据目录无法使用：${failure.dir}`,
      messageJa: `データフォルダーを使用できません：${failure.dir}`
    })
  )
  app.exit(1)
}

async function boot(userData: UserDataSetup, safeMode: boolean): Promise<void> {
  const isDev = !app.isPackaged
  const paths = buildAppPaths({ selfContained: userData.selfContained })
  const prepared = prepareAppDirs(paths, { isolated: userData.reason === 'override' })
  initLogging({ logsDir: paths.logs, isDev })
  const log = createLogger('main')
  installProcessErrorLogging(log)
  for (const note of prepared.notes) log.warn(`data folder: ${note}`)
  log.info('starting', {
    version: app.getVersion(),
    electron: process.versions.electron,
    packaged: app.isPackaged,
    userData: paths.userData,
    userDataReason: userData.reason,
    portable: userData.portable,
    safeMode
  })

  const bootNotices: Array<IpcEvents['app:notice']> = []
  if (userData.failure !== null) {
    // portable edition in a read-only folder: runs on the per-user folder this time
    log.error('portable data folder not usable, using the default one', {
      wanted: userData.failure.dir,
      reason: userData.failure.reason,
      error: messageOf(userData.failure.error)
    })
    bootNotices.push({
      level: 'warn',
      message: {
        zh: `便携数据目录无法写入（${userData.failure.dir}），本次将数据保存到本机的用户数据目录。`,
        en: `The portable data folder is not writable (${userData.failure.dir}), so data is stored in this PC's user data folder for this session.`,
        ja: `ポータブルのデータフォルダー（${userData.failure.dir}）に書き込めないため、今回はデータをこの PC のユーザーデータフォルダーに保存します。`
      }
    })
  }

  const devUrl = devServerUrl()
  const isTrustedSender = createSenderGuard({ appOrigin: APP_ORIGIN, devServerUrl: devUrl })

  const composed = await compose({
    paths,
    log,
    portable: userData.portable,
    meshWorkerPath,
    isolated: userData.reason === 'override',
    programDir: app.isPackaged && isInstalledEdition(app.getPath('exe')) ? path.dirname(app.getPath('exe')) : null,
    isTrustedFrame: isTrustedSender,
    bootNotices
  })
  composition = composed
  const { services } = composed

  // renderer plumbing: protocols, session rules, IPC
  const devOrigin = originOf(devUrl)
  const allowedOrigins = devOrigin ? [APP_ORIGIN, devOrigin] : [APP_ORIGIN]
  registerProtocolHandlers({
    rendererDir: path.join(import.meta.dirname, '../renderer'),
    libraryRoot: () => services.settings.get().libraryRoot,
    demoModelsDir: path.join(paths.resources, 'demo', 'models'),
    devServerUrl: devUrl,
    log
  })
  lockDownSession(session.defaultSession, allowedOrigins)
  installConsentDialogs(() => services.settings.get().language)
  installIpcRouter({
    ipcMain,
    services,
    handlers: ipcHandlers,
    isTrustedSender,
    log,
    checkResults: isDev
  })

  // window
  const icon = path.join(paths.resources, 'brand', 'icon-256.png')
  let restore: { bounds: ReturnType<typeof fitWindowBounds>; maximized: boolean } | null = null
  try {
    const saved = parseWindowState(getAppState(services.db, WINDOW_STATE_KEY))
    if (saved) {
      const workAreas = screen.getAllDisplays().map((display) => display.workArea)
      restore = { bounds: fitWindowBounds(saved, workAreas, MIN_WINDOW_SIZE), maximized: saved.maximized }
    }
  } catch (error) {
    log.warn('cannot read the saved window bounds', { error: messageOf(error) })
  }
  try {
    const window = createMainWindow({
      preloadPath: path.join(import.meta.dirname, '../preload/index.cjs'),
      allowedOrigins,
      isDev,
      iconPath: existsSync(icon) ? icon : null,
      restore,
      onBack: () => services.events.emit('shell:command', { command: 'back' }),
      onVisibility: (state) => services.events.emit('window:state', state),
      leaveUnasked: () => services.storage.eraseRequested(),
      onStateChange: (state) => {
        try {
          setAppState(services.db, WINDOW_STATE_KEY, formatWindowState(state))
        } catch (error) {
          log.debug('window bounds not saved', { error: messageOf(error) })
        }
      },
      onCrashLoop: () => {
        const locale = services.settings.get().language
        void dialog
          .showMessageBox({
            type: 'error',
            title: pickText({ zh: '模匠', en: 'Modelwright', ja: 'Modelwright' }, locale),
            message: pickText({ zh: '界面多次崩溃，请重启应用。', en: 'The interface keeps crashing. Restart the app.', ja: '画面が繰り返しクラッシュしています。アプリを再起動してください。' }, locale),
            buttons: [pickText({ zh: '重启应用', en: 'Restart', ja: '再起動' }, locale), pickText({ zh: '关闭', en: 'Close', ja: '閉じる' }, locale)],
            defaultId: 0,
            cancelId: 1,
            noLink: true
          })
          .then(({ response }) => {
            if (response !== 0) return
            // the portable exe deletes its unpacked copy when the app quits
            const portableExe = userData.reason === 'portable-exe' ? process.env['PORTABLE_EXECUTABLE_FILE'] : undefined
            app.relaunch(portableExe === undefined ? {} : { execPath: portableExe })
            app.quit()
          })
      },
      log
    })
    await window.loadURL(devUrl ?? APP_ENTRY_URL)
  } catch (error) {
    log.error('main window could not be loaded', { error: toAppError(error).message })
  }

  // bridge, then jobs
  await composed.start()
  log.info('ready', { bridge: services.bridge.status().port })
}

function launch(userData: UserDataSetup): void {
  registerSchemes()
  const gpu = applyGpuSwitches()
  applyNetSwitches()
  const primary = acquireSingleInstanceLock(() => focusMainWindow())

  if (!primary) {
    app.quit()
    return
  }

  app.on('window-all-closed', () => app.quit())

  // before-quit also fires when a beforeunload guard then cancels the close, will-quit does not
  app.on('will-quit', (event) => {
    if (quitting || composition === null) return
    event.preventDefault()
    quitting = true
    void composition.shutdown().finally(() => app.quit())
  })

  void app
    .whenReady()
    .then(() => boot(userData, gpu.safeMode))
    .catch((error: unknown) => {
      const failure = toAppError(error)
      try {
        createLogger('main').error('boot failed', error)
      } catch {
        // logging may be what failed
      }
      showBootError(failure)
      app.exit(1)
    })
}

// before `ready`
const userData = configureUserData()
if (userData.failure !== null && userData.failure.reason === 'override') refuseToStart(userData.failure)
else launch(userData)
