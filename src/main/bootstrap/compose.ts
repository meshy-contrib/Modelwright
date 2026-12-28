// Builds the `Services` container. Boot order:
//   paths -> log -> settings -> secrets -> db -> net -> library -> providers -> presets -> director
//   -> images -> mesh -> bridge -> unity -> preflight -> jobs

import { createConvertBroker } from '../core/jobs/convertBroker'
import { app, BrowserWindow, session } from 'electron'
import path from 'node:path'
import { defaultIdGenerator, localeOfTag, messageOf } from '@shared/common'
import type { Logger } from '@shared/common'
import type { AppSettings } from '@shared/domain/settings'
import type { AppInfo, IpcEvents } from '@shared/ipc/contract'
import { createBridgeHost, createBridgeServer, defaultDiscoveryDir } from '../bridge'
import { createPromptDirector } from '../core/director'
import { SHUTDOWN_WAIT_MS, createJobEngine } from '../core/jobs'
import type { JobEngine } from '../core/jobs/types'
import { createLibrary } from '../core/library'
import { OWNED_ENTRIES } from '../core/library/paths'
import { confirmedProjects } from '../core/unity/startGuard'
import { confirmProjectStart } from '../ipc/consent'
import { getAppState, setAppState } from './appState'
import { ASSEMBLY_SCRATCH, clearScratch, createScratchHolds, eraseAll, measureAll, sweepLeftoversAtStart } from '../core/storage'
import { createMeshService } from '../core/mesh'
import type { MeshService } from '../core/mesh/types'
import { createPreflightService } from '../core/preflight'
import { createTextureEditService } from '../core/textureEdit'
import { createPresetService } from '../core/presets'
import { createConceptImageService } from '../core/providers/image'
import { createImageTaskStore } from '../core/providers/image/tasks'
import { createProviderRegistry } from '../core/providers/registry'
import { createUnityService, MIN_BRIDGE_PLUGIN_VERSION, readBundledPluginVersion } from '../core/unity'
import type { UnityService } from '../core/unity/types'
import { openDbWithRecovery } from '../db'
import { createIpcEventEmitter, trustedEventTargets } from '../ipc/events'
import type { SenderFrameLike } from '../ipc/router'
import { createNet } from '../net'
import { sameOrInside } from '../pathInside'
import { BRIDGE_DISCOVERY_FILE } from '@shared/bridge/protocol'
import { createSecretStore } from '../secrets'
import type { ProviderRegistry, Services, StorageService } from '../services'
import { createSettingsStore } from '../settings'
import { INSTALL_LANGUAGE_FILE, applyInstallLanguage, readInstallLanguage } from './installLanguage'
import type { AppPaths } from '../settings/types'
import { createUtilityMeshWorkerFactory } from '../workers/mesh/utility-factory'
import { systemClock } from './clock'

export interface ComposeOptions {
  paths: AppPaths
  log: Logger
  portable: boolean
  meshWorkerPath: string
  /** Run with its own M3D_USER_DATA: private bridge discovery file. */
  isolated: boolean
  isTrustedFrame: (frame: SenderFrameLike | null) => boolean
  bootNotices: ReadonlyArray<IpcEvents['app:notice']>
  /** Install folder, emptied by the installer on update and uninstall. null = not installed. */
  programDir: string | null
}

const CONFIRMED_PROJECTS_KEY = 'unity.startConfirmed'

export interface Composition {
  services: Services
  start(): Promise<void>
  shutdown(): Promise<void>
}

const DB_FILE = 'modelwright.db'
const SHUTDOWN_STEP_TIMEOUT_MS = 5000
// after the page first asks for `app:info`, when it is already subscribed to events
const BOOT_NOTICE_DELAY_MS = 300
const BOOT_NOTICE_FALLBACK_MS = 30_000

export async function compose(options: ComposeOptions): Promise<Composition> {
  const { paths, log, isolated, programDir } = options
  const clock = systemClock
  const ids = defaultIdGenerator
  const appVersion = app.getVersion()
  const bootNotices = [...options.bootNotices]

  // settings, secrets, db
  const settingsUnreadable: IpcEvents['app:notice'] = {
    level: 'error',
    message: {
      zh: '设置文件暂时无法读取，当前使用默认设置（包括资产库位置）。如持续出现，请重启应用。',
      en: 'The settings file cannot be read right now. Default settings are in use, including the library location. Restart the app if this persists.',
      ja: '設定ファイルを一時的に読み取れないため、既定の設定（ライブラリの場所を含む）を使用しています。この表示が続く場合はアプリを再起動してください。'
    }
  }
  const installed = app.isPackaged ? readInstallLanguage(path.join(process.resourcesPath, INSTALL_LANGUAGE_FILE)) : null
  const settings = createSettingsStore({ paths, log, locale: installed?.locale ?? localeOfTag(app.getLocale()), onUnreadable: () => bootNotices.push(settingsUnreadable) })
  if (installed !== null) {
    const choice = await applyInstallLanguage(settings, paths.data, installed)
    if (choice.outcome === 'applied') log.info('installer language applied', { language: installed.locale })
    else if (choice.outcome === 'deferred') log.warn('installer language not applied', { error: messageOf(choice.error) })
  }
  const offSettingsBack = settings.onChanged(() => {
    offSettingsBack()
    const index = bootNotices.indexOf(settingsUnreadable)
    if (index >= 0) bootNotices.splice(index, 1)
  })
  const secrets = createSecretStore({ paths, log, clock })
  const { db, movedAside } = openDbWithRecovery(path.join(paths.data, DB_FILE), () => clock.now())
  if (movedAside !== null) {
    log.error('damaged database moved aside, new database created', { movedAside })
    bootNotices.push({
      level: 'error',
      message: {
        zh: `数据库文件已损坏，已另存为 ${path.basename(movedAside)}。资产列表和任务记录已清空，资产库文件夹中的模型可通过「导入」找回。`,
        en: `The database file was damaged and has been set aside as ${path.basename(movedAside)}. The asset list and task history are now empty. Use “Import” to bring back the models in the library folder.`,
        ja: `データベースファイルが破損していたため、${path.basename(movedAside)} として別に保存しました。アセット一覧とタスク履歴は空になっています。ライブラリフォルダー内のモデルは「インポート」で戻せます。`
      }
    })
  }

  // net
  const net = createNet({ log, clock })
  let appliedProxy = ''
  /** Re-applying closes open connections. */
  const applyProxy = async (current: AppSettings): Promise<void> => {
    try {
      const needsPassword = current.proxy.mode === 'manual' && Boolean(current.proxy.username)
      const password = needsPassword ? await secrets.get('proxy.password') : null
      const direct = current.network.plainHttpHosts
      const fingerprint = JSON.stringify([current.proxy, password, direct])
      if (fingerprint === appliedProxy) return
      await net.applyProxy(current.proxy, password, direct)
      appliedProxy = fingerprint
    } catch (error) {
      log.error('cannot apply the proxy settings', { error: messageOf(error) })
    }
  }
  await applyProxy(settings.get())

  // events
  const events = createIpcEventEmitter({
    targets: () =>
      trustedEventTargets(
        BrowserWindow.getAllWindows().map((window) => window.webContents),
        options.isTrustedFrame
      ),
    log
  })

  // library
  const late: { mesh: MeshService | null; jobs: JobEngine | null; providers: ProviderRegistry | null; unity: UnityService | null } = {
    mesh: null,
    jobs: null,
    providers: null,
    unity: null
  }
  const library = createLibrary({
    db,
    log,
    clock,
    ids,
    settings,
    mesh: () => late.mesh,
    jobs: () => late.jobs,
    providers: () => late.providers,
    programDir
  })
  try {
    await library.sweepOrphans()
  } catch (error) {
    log.warn('library sweep failed', { error: messageOf(error) })
  }
  // data inside the install folder is lost at the next update
  if (programDir !== null) {
    const libraryRoot = settings.get().libraryRoot
    if (sameOrInside(programDir, paths.userData)) {
      bootNotices.push({
        level: 'warn',
        message: {
          zh: `模匠的数据位于安装文件夹中（${paths.userData}），更新或卸载时会被清空。请先备份到其他位置。`,
          en: `Modelwright’s data is inside its installation folder (${paths.userData}), which is emptied by an update or uninstall. Back it up somewhere else first.`,
          ja: `Modelwright のデータがインストール先フォルダーの中にあり（${paths.userData}）、更新やアンインストールで消去されます。先に別の場所へバックアップしてください。`
        }
      })
    } else if (sameOrInside(programDir, libraryRoot)) {
      bootNotices.push({
        level: 'warn',
        message: {
          zh: `资产库位于模匠的安装文件夹中（${libraryRoot}），更新或卸载时会被清空。请前往「设置 → 资产库」将其移到其他位置。`,
          en: `The asset library is inside Modelwright’s installation folder (${libraryRoot}), which is emptied by an update or uninstall. Move it to another location in Settings → Asset library.`,
          ja: `ライブラリが Modelwright のインストール先フォルダーの中にあり（${libraryRoot}）、更新やアンインストールで消去されます。「設定 → ライブラリ」で別の場所へ移してください。`
        }
      })
    }
  }
  try {
    const question = await library.locationQuestion()
    if (question !== null) {
      log.warn('settings and data folder name different libraries', question)
      bootNotices.push({
        level: 'warn',
        message: {
          zh: '程序所在文件夹中另有一个资产库。请前往「设置 → 资产库」核对，并选择要使用的位置。',
          en: 'There is another asset library in the program folder. Compare the two in Settings → Asset library and choose which one to use.',
          ja: 'プログラムのフォルダーに別のライブラリがあります。「設定 → ライブラリ」で確認し、使用する場所を選んでください。'
        }
      })
    }
  } catch (error) {
    log.warn('library location check failed', { error: messageOf(error) })
  }

  // providers, presets, director, concept images
  const providers = createProviderRegistry({ settings, secrets, net, db, log, clock, paths, appVersion, localInputRoots: () => [settings.get().libraryRoot] })
  late.providers = providers
  const presets = createPresetService({ settings, providers })
  const director = createPromptDirector({ settings, providers, library, presets, log })
  const imageTasks = createImageTaskStore(db)
  const scratchHolds = createScratchHolds()
  const images = createConceptImageService({ providers, library, director, tasks: imageTasks, clock, log, scratch: scratchHolds })

  // mesh worker
  const meshLog = log.child('mesh-worker')
  const mesh = createMeshService({
    log,
    workerFactory: createUtilityMeshWorkerFactory(options.meshWorkerPath, {
      onOutput: (stream, text) => (stream === 'stderr' ? meshLog.warn(text.trimEnd()) : meshLog.debug(text.trimEnd()))
    })
  })
  late.mesh = mesh
  void mesh.start().catch((error: unknown) => log.error('mesh worker failed to start', { error: messageOf(error) }))

  // bridge
  const discoveryDir = isolated ? path.join(paths.userData, 'bridge') : defaultDiscoveryDir()
  let bundledPluginVersion = '0.0.0'
  try {
    bundledPluginVersion = await readBundledPluginVersion(paths.unityPlugin)
  } catch (error) {
    log.error('bundled Unity plugin not found', { dir: paths.unityPlugin, error: messageOf(error) })
  }
  const bridge = createBridgeServer({
    host: createBridgeHost({
      appVersion,
      bundledPluginVersion,
      minPluginVersion: MIN_BRIDGE_PLUGIN_VERSION,
      log,
      services: () => {
        if (!late.unity || !late.jobs) throw new Error('bridge host used before the services were composed')
        return { library, unity: late.unity, jobs: late.jobs, settings }
      }
    }),
    log,
    clock,
    discoveryDir
  })

  // unity, preflight, jobs
  const unity = createUnityService({
    db,
    paths,
    log,
    clock,
    settings,
    library,
    providers,
    presets,
    mesh,
    bridge,
    scratch: scratchHolds,
    startGuard: {
      ownFolders: () => [paths.userData, ...OWNED_ENTRIES.map((entry) => path.join(settings.get().libraryRoot, entry))],
      confirmed: confirmedProjects({ read: () => getAppState(db, CONFIRMED_PROJECTS_KEY), write: (value) => setAppState(db, CONFIRMED_PROJECTS_KEY, value) }),
      ask: (projectPath) => confirmProjectStart({ path: projectPath })
    },
    ...(isolated ? { editorEnv: { MODELWRIGHT_BRIDGE_DISCOVERY: path.join(discoveryDir, BRIDGE_DISCOVERY_FILE) } } : {})
  })
  late.unity = unity
  const preflight = createPreflightService({ providers, presets, settings, library, mesh, unity, clock, log })
  const textureEdit = createTextureEditService({ library, mesh, preflight, log, clock })

  const appInfo = (): AppInfo => ({
    version: appVersion,
    versions: { electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node },
    portable: options.portable,
    userDataDir: paths.userData,
    logsDir: paths.logs,
    firstRun: !settings.get().ui.onboardingCompleted,
    bridge: bridge.status(),
    bundledPluginVersion
  })

  const converter = createConvertBroker()
  const jobs = createJobEngine({ db, log, clock, ids, settings, library, providers, net, presets, mesh, unity, preflight, appInfo, jobFiles: path.join(paths.data, 'job-files'), converter })
  late.jobs = jobs

  // storage
  const filesOfJobs = (): string[] => {
    try {
      return jobs.filesInUse()
    } catch (error) {
      log.warn('files of unfinished jobs not readable, assembly scratch folder kept', { error: messageOf(error) })
      return [path.join(paths.temp, ASSEMBLY_SCRATCH)]
    }
  }
  const storageDeps = {
    paths,
    libraryRoot: () => settings.get().libraryRoot,
    isolated,
    bridgeDir: discoveryDir,
    oldUpdateCache: programDir !== null && !isolated && process.env['LOCALAPPDATA'] ? path.join(process.env['LOCALAPPDATA'], 'modelwright-updater') : null,
    inUse: () => ({ paths: [...scratchHolds.held(), ...filesOfJobs()] })
  }
  let eraseRequested = false
  const storage: StorageService = {
    report: async () => ({ locations: await measureAll(storageDeps), portable: options.portable }),
    clearScratch: () =>
      scratchHolds.exclusive(() =>
        clearScratch(storageDeps, async () => {
          await session.defaultSession.clearCache()
          await session.defaultSession.clearCodeCaches({})
        })
      ),
    holdScratch: (target) => scratchHolds.hold(target),
    requestErase: () => {
      eraseRequested = true
    },
    eraseRequested: () => eraseRequested
  }

  const services: Services = {
    paths,
    storage,
    log,
    clock,
    settings,
    secrets,
    db,
    net,
    library,
    providers,
    presets,
    director,
    images,
    mesh,
    bridge,
    restartBridge: () => syncBridge(settings.get(), true),
    unity,
    preflight,
    textureEdit,
    jobs,
    converter,
    events,
    appInfo: () => {
      flushBootNotices(BOOT_NOTICE_DELAY_MS)
      return appInfo()
    }
  }

  // notices
  let bootNoticesSent = false
  let bootNoticeTimer: ReturnType<typeof setTimeout> | undefined
  let bootNoticeDueAt = Number.POSITIVE_INFINITY
  const notice = (payload: IpcEvents['app:notice']): void => {
    if (bootNoticesSent) events.emit('app:notice', payload)
    else bootNotices.push(payload)
  }
  function flushBootNotices(delayMs: number): void {
    if (bootNoticesSent || shutdownPromise !== null) return
    const dueAt = Date.now() + delayMs
    if (dueAt >= bootNoticeDueAt) return
    bootNoticeDueAt = dueAt
    clearTimeout(bootNoticeTimer)
    bootNoticeTimer = setTimeout(() => {
      bootNoticesSent = true
      for (const payload of bootNotices.splice(0)) events.emit('app:notice', payload)
    }, delayMs)
  }

  // bridge lifecycle: start, stop and restart run one after another
  let bridgeQueue: Promise<void> = Promise.resolve()
  const syncBridge = (current: AppSettings, restart: boolean): Promise<void> => {
    bridgeQueue = bridgeQueue.then(async () => {
      try {
        if (restart || !current.bridge.enabled) await bridge.stop()
        if (!current.bridge.enabled) return
        if (bridge.status().running) return
        const wanted = current.bridge.port
        const port = await bridge.start(wanted)
        if (port !== wanted) log.warn('bridge port busy, using another', { wanted, port })
      } catch (error) {
        log.error('bridge server failed to start', { error: messageOf(error) })
      }
    })
    return bridgeQueue
  }

  // event wiring
  const emitEngineState = (): void => events.emit('engine:changed', { bridge: bridge.status(), editors: bridge.editors() })
  const unsubscribe: Array<() => void> = [
    jobs.onEvent((event) => events.emit('jobs:event', event)),
    library.onChanged((change) => events.emit('library:changed', change)),
    library.onThumbnailNeeded((request) => events.emit('library:thumbnailNeeded', request)),
    converter.onNeeded((token) => events.emit('jobs:convertNeeded', { token })),
    library.onNotice(notice),
    bridge.on('status', emitEngineState),
    bridge.on('editorConnected', emitEngineState),
    bridge.on('editorDisconnected', emitEngineState),
    bridge.on('editorState', emitEngineState),
    unity.onDelivery((delivery) => events.emit('engine:delivery', delivery)),
    unity.onDelivery((delivery) => library.deliveryChanged(delivery.assetId)),
    unity.onProjectChanged((project) => events.emit('engine:projectChanged', project)),
    unity.onConnectProgress((progress) => events.emit('engine:connectProgress', progress)),
    settings.onChanged((next, previous) => {
      events.emit('settings:changed', next)
      void applyProxy(next)
      const portChanged = next.bridge.port !== previous.bridge.port
      if (portChanged || next.bridge.enabled !== previous.bridge.enabled) void syncBridge(next, portChanged)
    }),
    secrets.onChanged((status) => {
      events.emit('secrets:changed', status)
      void applyProxy(settings.get())
    })
  ]

  let shutdownPromise: Promise<void> | null = null

  const step = async (name: string, run: () => Promise<void> | void, limitMs = SHUTDOWN_STEP_TIMEOUT_MS): Promise<void> => {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        Promise.resolve().then(run),
        new Promise<void>((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error(`timed out after ${limitMs} ms`)), limitMs)
        })
      ])
    } catch (error) {
      log.warn(`shutdown: ${name} failed`, { error: messageOf(error) })
    } finally {
      clearTimeout(timer)
    }
  }

  function shutdown(): Promise<void> {
    shutdownPromise ??= (async () => {
      clearTimeout(bootNoticeTimer)
      for (const off of unsubscribe.splice(0)) off()
      // the database closes last
      await step('jobs.stop', () => jobs.stop(), SHUTDOWN_WAIT_MS + 2000)
      converter.dispose()
      await step('bridge.stop', () => bridgeQueue.then(() => bridge.stop()))
      await step('mesh.stop', () => mesh.stop())
      await step('db.close', () => db.close())
      log.info('shutdown complete')
      if (eraseRequested) {
        // no time limit, a large library takes minutes
        try {
          const result = await eraseAll(storageDeps)
          if (result.failed.length > 0) console.warn('erase: still in use', result.failed)
          if (result.kept.length > 0) console.warn('erase: kept', result.kept)
        } catch (error) {
          console.warn('erase failed', messageOf(error))
        }
      }
    })()
    return shutdownPromise
  }

  return {
    services,

    async start(): Promise<void> {
      if (db.newer().length > 0) {
        log.warn('the database was last written by a newer version', { owners: db.newer() })
        notice({
          level: 'warn',
          message: {
            zh: '这份数据被更新版本的模匠用过，当前版本可能显示不全。建议换回新版本。',
            en: 'This data was last used by a newer version of Modelwright, and this version may not show all of it. Switch back to the newer version.',
            ja: 'このデータは新しいバージョンの Modelwright で使われています。このバージョンでは一部が表示されないことがあります。新しいバージョンに戻してください。'
          }
        })
      }
      flushBootNotices(BOOT_NOTICE_FALLBACK_MS)
      await syncBridge(settings.get(), false)
      await scratchHolds.exclusive(() => sweepLeftoversAtStart(storageDeps)).catch((error: unknown) => log.warn('scratch sweep failed', { error: messageOf(error) }))
      try {
        await jobs.start()
      } catch (error) {
        log.error('job engine failed to start', { error: messageOf(error) })
        notice({
          level: 'error',
          message: { zh: '任务功能启动失败，未完成的任务无法继续。请重启应用。', en: 'The task system failed to start, so unfinished tasks cannot continue. Restart the app.', ja: 'タスク機能を起動できず、未完了のタスクを続行できません。アプリを再起動してください。' }
        })
      }
      try {
        const left = images.start()
        if (left.length > 0) {
          notice({
            level: 'info',
            message: {
              zh: `上次运行中断，有 ${left.length} 个图像任务未完成，可在概念图对话框中找回或放弃。`,
              en: `Image tasks left unfinished by the last run: ${left.length}. Pick them up or dismiss them in the concept image dialog.`,
              ja: `前回の実行が中断され、${left.length} 件の画像タスクが未完了です。コンセプト画像のダイアログで結果を取り戻すか、破棄できます。`
            }
          })
        }
      } catch (error) {
        log.warn('image task ledger sweep failed', { error: messageOf(error) })
      }
    },

    shutdown
  }
}
