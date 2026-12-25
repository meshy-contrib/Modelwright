// Steps of 「连接此项目」:
//   preparing  installs the plugin, in a closed project also the glTF importer (manifest)
//   opening    starts Unity in the project's editor version, or brings an open window forward
//   waiting    until an editor of the project registers with the current plugin
//   importer   an open project without a glTF importer gets one through the editor
//   ready      connected
// Both purposes list the project. `default` also makes it the target once it has connected, `once` (send dialog) does not.

import path from 'node:path'
import { detailsOf, text, toAppError } from '@shared/common'
import type { Logger, LocalizedText } from '@shared/common'
import type { ConnectedEditor, ConnectProblemCode, ConnectProgress, ConnectPurpose, GltfInstallResult, PluginInstallResult, UnityProject } from '@shared/domain/engine'
import { keptReasonOf } from './installer'
import { projectKey } from './paths'
import type { LaunchedEditor } from './launch'

export interface ConnectTiming {
  connectTimeoutMs: number
  slowAfterMs: number
  importerTimeoutMs: number
}

const DEFAULT_CONNECT_TIMING: ConnectTiming = { connectTimeoutMs: 20 * 60_000, slowAfterMs: 90_000, importerTimeoutMs: 10 * 60_000 }

export interface ConnectorDeps {
  inspect(projectPath: string): Promise<UnityProject | null>
  installPlugin(projectPath: string): Promise<PluginInstallResult>
  installGltf(projectPath: string): Promise<GltfInstallResult>
  focusEditor(projectPath: string): Promise<boolean>
  findEditor(projectPath: string): ConnectedEditor | null
  waitForEditor(projectPath: string, predicate: (editor: ConnectedEditor) => boolean, timeoutMs: number): Promise<ConnectedEditor>
  findExecutable(project: UnityProject): Promise<string | null>
  launch(exe: string, projectPath: string): LaunchedEditor
  /** Asked before writing into a closed project: `no` = the user declined, `refused` = protected folder. */
  mayStart?(projectPath: string): Promise<'yes' | 'no' | 'refused'>
  /** Sets the one-click target, the only pin and sending on. False = `choice` was outdated, nothing changed. */
  saveAsDefault(projectPath: string, choice: string): Promise<boolean>
  remember(projectPath: string): Promise<void>
  /** Text that changes with the user's target choice. A connection becomes the default only while it is the same. */
  choice(): string
  /** Counts the request as a new choice and returns it. */
  claim(): string
  now(): number
  emit(progress: ConnectProgress): void
  log: Logger
  timing?: ConnectTiming
}

export interface Connector {
  connect(projectPath: string, purpose: ConnectPurpose): Promise<ConnectProgress>
  state(projectPath: string): ConnectProgress | null
  /** Stops waiting, Unity stays open. */
  cancel(projectPath: string): void
  settled(projectPath: string): Promise<ConnectProgress | null>
}

function problemText(code: ConnectProblemCode, version: string | null, detail: LocalizedText | null): LocalizedText {
  const v = version ?? '?'
  switch (code) {
    case 'not_a_project':
      return text('该文件夹不是 Unity 项目。', 'This folder is not a Unity project.', 'このフォルダーは Unity のプロジェクトではありません。')
    case 'not_confirmed':
      return text('未确认，Unity 未启动。', 'Not confirmed, so Unity was not started.', '確認されなかったため、Unity は起動していません。')
    case 'not_allowed':
      return text('无法在模匠的数据目录中启动 Unity。', 'Unity cannot be started in Modelwright’s data folder.', 'Modelwright のデータフォルダー内では Unity を起動できません。')
    case 'unsupported':
      return text(`该项目使用 Unity ${v}，模匠需要 2022.3 或更高版本。`, `This project uses Unity ${v}; Modelwright needs 2022.3 or newer.`, `このプロジェクトは Unity ${v} を使っています。Modelwright には 2022.3 以降が必要です。`)
    case 'plugin_failed':
      return detail ?? text('无法在此项目中安装模匠插件。', 'Could not install the Modelwright plugin in this project.', 'このプロジェクトに Modelwright プラグインをインストールできませんでした。')
    case 'no_editor':
      return text(
        `本机未安装该项目使用的 Unity ${v}。请在 Unity Hub 中安装此版本，或用 Unity Hub 打开该项目，模匠将自动连接。`,
        `Unity ${v}, which this project uses, is not installed on this computer. Install it in Unity Hub, or open the project from Unity Hub; Modelwright connects automatically.`,
        `このプロジェクトで使う Unity ${v} が、この PC にインストールされていません。Unity Hub でインストールするか、Unity Hub からプロジェクトを開いてください。Modelwright が自動で接続します。`
      )
    case 'launch_failed':
      return text('无法启动 Unity。请用 Unity Hub 打开该项目，模匠将自动连接。', 'Unity could not be started. Open the project from Unity Hub; Modelwright connects automatically.', 'Unity を起動できませんでした。Unity Hub からプロジェクトを開いてください。Modelwright が自動で接続します。')
    case 'editor_exited':
      return text('Unity 在连接前已关闭。请用 Unity Hub 打开该项目，查看 Unity 的提示。', 'Unity closed before it connected. Open the project from Unity Hub to see what Unity reports.', '接続する前に Unity が閉じました。Unity Hub からプロジェクトを開いて、表示される内容を確認してください。')
    case 'timeout':
      return text('长时间未连接。请切换到 Unity 查看，可能正在等待确认（例如登录或升级项目）。', 'Unity has not connected for a while. Switch to Unity: it may be waiting for you (for example to sign in or upgrade the project).', 'しばらく接続できていません。Unity に切り替えて確認してください。サインインやプロジェクトのアップグレードなどの確認を待っている可能性があります。')
    case 'importer_failed':
      return text(
        `glTF 导入器安装失败${detail ? `：${detail.zh}` : '。请稍后重试，或改用 FBX 发送。'}`,
        `The glTF importer could not be installed${detail ? `: ${detail.en}` : '. Try again later, or send as FBX.'}`,
        `glTF インポーターをインストールできませんでした${detail ? `：${detail.ja}` : '。後でもう一度試すか、FBX で送信してください。'}`
      )
    case 'plugin_too_old':
      return text(
        `项目中的模匠插件${detail ? `（${detail.zh}）` : ''}版本过旧，无法接收模型。请在「引擎」页升级插件。`,
        `The Modelwright plugin in the project${detail ? ` (${detail.en})` : ''} is too old to receive models. Upgrade it on the Engine page.`,
        `プロジェクトの Modelwright プラグイン${detail ? `（${detail.ja}）` : ''}が古いため、モデルを受け取れません。「エンジン」ページで更新してください。`
      )
    case 'plugin_kept':
      return text(
        `未更改项目中的模匠插件${detail ? `（${detail.zh}）` : ''}。`,
        `The Modelwright plugin in the project was not changed${detail ? ` (${detail.en})` : ''}.`,
        `プロジェクトの Modelwright プラグインは変更していません${detail ? `（${detail.ja}）` : ''}。`
      )
  }
}

class Cancelled extends Error {}
class EditorExited extends Error {}
class LaunchFailed extends Error {}

function abortion(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => {
    if (signal.aborted) reject(new Cancelled())
    signal.addEventListener('abort', () => reject(new Cancelled()), { once: true })
  })
}

function localizedOf(thrown: unknown): LocalizedText {
  const error = (thrown as { error?: { message?: string; messageZh?: string; messageJa?: string } }).error
  const en = error?.message ?? (thrown instanceof Error ? thrown.message : '')
  return { en, zh: error?.messageZh ?? en, ja: error?.messageJa ?? en }
}

export function createConnector(deps: ConnectorDeps): Connector {
  const timing = deps.timing ?? DEFAULT_CONNECT_TIMING
  interface Run { progress: ConnectProgress; done: Promise<ConnectProgress>; abort: AbortController; ended: boolean; purpose: ConnectPurpose; key: string; choice: string }
  const runs = new Map<string, Run>()
  let latestDefault: string | null = null

  /** Goes on waiting after a restart of the bridge, the editor registers again. */
  async function waitForEditor(projectPath: string, predicate: (editor: ConnectedEditor) => boolean, timeoutMs: number): Promise<ConnectedEditor> {
    const until = deps.now() + timeoutMs
    for (;;) {
      try {
        return await deps.waitForEditor(projectPath, predicate, until - deps.now())
      } catch (thrown) {
        if (detailsOf(toAppError(thrown))['reason'] !== 'stopped') throw thrown
      }
    }
  }

  async function run(entry: Run, asked: string): Promise<ConnectProgress> {
    const signal = entry.abort.signal
    const stopped = abortion(signal)
    stopped.catch(() => undefined)
    const update = (patch: Partial<ConnectProgress>): ConnectProgress => {
      const next = { ...entry.progress, ...patch }
      entry.progress = next
      deps.emit(next)
      return next
    }
    const fail = (code: ConnectProblemCode, detail: LocalizedText | null = null): ConnectProgress => update({ step: 'failed', slow: false, problem: { code, message: problemText(code, entry.progress.editorVersion, detail) } })
    const notSaved = (thrown: unknown): void => deps.log.warn('connect: could not save the project', { project: entry.progress.projectPath, purpose: entry.purpose, error: localizedOf(thrown).en })
    let slowTimer: ReturnType<typeof setTimeout> | null = null
    const markSlowLater = (): void => {
      if (slowTimer !== null) clearTimeout(slowTimer)
      slowTimer = setTimeout(() => update({ slow: true }), timing.slowAfterMs)
      slowTimer.unref()
    }
    try {
      const project = await deps.inspect(asked)
      if (project === null) return fail('not_a_project')
      update({ projectPath: project.path, projectName: project.name, editorVersion: project.editor?.raw ?? null })
      if (!project.supported) return fail('unsupported')
      const bundled = project.plugin.bundledVersion
      const current = (editor: ConnectedEditor): boolean => editor.pluginVersion === bundled
      const live = deps.findEditor(project.path)
      const alreadyConnected = live !== null && current(live)

      let exited: Promise<number | null> | null = null
      // true for a newer, changed or externally referenced plugin
      let keptPlugin = false
      const open = live !== null || project.openState === 'open'
      if (!alreadyConnected) {
        if (signal.aborted) throw new Cancelled()
        if (!open && deps.mayStart !== undefined) {
          const verdict = await deps.mayStart(project.path)
          if (verdict !== 'yes') return fail(verdict === 'no' ? 'not_confirmed' : 'not_allowed')
          if (signal.aborted) throw new Cancelled()
        }
        if (project.plugin.fileVersion !== bundled) {
          try {
            await deps.installPlugin(project.path)
          } catch (thrown) {
            if (keptReasonOf(thrown) === null) return fail('plugin_failed', localizedOf(thrown))
            keptPlugin = true
            update({ problem: { code: 'plugin_kept', message: localizedOf(thrown) } })
          }
        }
        if (signal.aborted) throw new Cancelled()
        if (!open && project.gltfImporter.id === 'none') await deps.installGltf(project.path).catch(() => undefined)
      }
      // stays in the list when Unity cannot be started
      await deps.remember(project.path).catch(notSaved)
      if (signal.aborted) throw new Cancelled()
      if (!alreadyConnected) {
        if (open) {
          // already open: once in front it reloads the plugin and registers
          await deps.focusEditor(project.path).catch(() => false)
        } else {
          const exe = await deps.findExecutable(project)
          if (exe === null) return fail('no_editor')
          if (signal.aborted) throw new Cancelled()
          update({ step: 'opening' })
          const launched = deps.launch(exe, project.path)
          exited = launched.exited
          update({ launched: true })
        }
      }

      let editor: ConnectedEditor
      if (alreadyConnected) editor = live
      else {
        update({ step: 'waiting', slow: false })
        markSlowLater()
        const exitedEarly = exited === null ? null : exited.then((code) => Promise.reject(code === -1 ? new LaunchFailed() : new EditorExited(String(code))))
        exitedEarly?.catch(() => undefined)
        const accept = (candidate: ConnectedEditor): boolean => current(candidate) || keptPlugin
        editor = await Promise.race([waitForEditor(project.path, accept, timing.connectTimeoutMs), stopped, ...(exitedEarly === null ? [] : [exitedEarly])])
      }
      update({ connected: true, slow: false })
      if (keptPlugin && editor.needsUpgrade) return fail('plugin_too_old', text(editor.pluginVersion, editor.pluginVersion, editor.pluginVersion))
      if (signal.aborted) throw new Cancelled()
      if (entry.purpose === 'default' && latestDefault === entry.key && deps.choice() === entry.choice) {
        if (await deps.saveAsDefault(project.path, entry.choice).catch(notSaved)) update({ savedAsDefault: true })
      }

      if (editor.gltfImporter !== 'none') return update({ step: 'ready' })
      update({ step: 'importer' })
      markSlowLater()
      try {
        await deps.installGltf(project.path)
        if (signal.aborted) throw new Cancelled()
        await Promise.race([waitForEditor(project.path, (e) => e.gltfImporter !== 'none', timing.importerTimeoutMs), stopped])
        if (signal.aborted) throw new Cancelled()
        return update({ step: 'ready', slow: false })
      } catch (thrown) {
        if (thrown instanceof Cancelled || signal.aborted) throw new Cancelled()
        return update({ step: 'ready', slow: false, problem: { code: 'importer_failed', message: problemText('importer_failed', entry.progress.editorVersion, localizedOf(thrown)) } })
      }
    } catch (thrown) {
      if (thrown instanceof Cancelled) return update({ step: 'cancelled', slow: false })
      if (thrown instanceof EditorExited) return fail('editor_exited')
      if (thrown instanceof LaunchFailed) return fail('launch_failed')
      const kind = (thrown as { error?: { kind?: string } }).error?.kind
      if (kind === 'timeout') return fail('timeout')
      deps.log.warn('connect: unexpected failure', { project: entry.progress.projectPath, error: localizedOf(thrown).en })
      return fail(entry.progress.launched ? 'timeout' : 'launch_failed', localizedOf(thrown))
    } finally {
      if (slowTimer !== null) clearTimeout(slowTimer)
    }
  }

  return {
    async connect(projectPath, purpose) {
      const key = projectKey(projectPath)
      if (purpose === 'default') {
        latestDefault = key
        // a newer default request ends older connections that are still waiting
        for (const other of runs.values()) {
          if (other.key !== key && !other.ended && other.purpose === 'default' && !other.progress.connected) other.abort.abort()
        }
      }
      const existing = runs.get(key)
      if (existing !== undefined && !existing.ended) {
        if (purpose === 'default') existing.choice = deps.claim()
        if (purpose === 'default' && existing.purpose === 'once') {
          existing.purpose = 'default'
          existing.progress = { ...existing.progress, purpose: 'default' }
          deps.emit(existing.progress)
          // already connected and waiting for the importer: save the default here
          if (existing.progress.connected && !existing.progress.savedAsDefault && existing.progress.step !== 'failed') {
            const target = existing.progress.projectPath
            deps
              .saveAsDefault(target, existing.choice)
              .then((saved) => {
                if (!saved || latestDefault !== key) return
                existing.progress = { ...existing.progress, savedAsDefault: true }
                deps.emit(existing.progress)
              })
              .catch((thrown: unknown) => deps.log.warn('connect: could not save the default project', { project: target, error: localizedOf(thrown).en }))
          }
        }
        return existing.progress
      }
      const abort = new AbortController()
      const progress: ConnectProgress = {
        projectPath,
        projectName: path.basename(projectPath),
        purpose,
        step: 'preparing',
        slow: false,
        launched: false,
        connected: false,
        savedAsDefault: false,
        editorVersion: null,
        problem: null,
        startedAt: new Date(deps.now()).toISOString()
      }
      const entry: Run = { progress, done: Promise.resolve(progress), abort, ended: false, purpose, key, choice: purpose === 'default' ? deps.claim() : deps.choice() }
      runs.set(key, entry)
      deps.emit(progress)
      entry.done = run(entry, projectPath).finally(() => {
        entry.ended = true
      })
      return progress
    },
    state(projectPath) {
      return runs.get(projectKey(projectPath))?.progress ?? null
    },
    cancel(projectPath) {
      runs.get(projectKey(projectPath))?.abort.abort()
    },
    async settled(projectPath) {
      const entry = runs.get(projectKey(projectPath))
      return entry === undefined ? null : entry.done
    }
  }
}
