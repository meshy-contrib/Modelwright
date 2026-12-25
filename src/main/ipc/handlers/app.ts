import { app, BrowserWindow, dialog, shell, webContents } from 'electron'
import type { OpenDialogOptions } from 'electron'
import { existsSync } from 'node:fs'
import { readFile, realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import { AppFailure, appError, isVec3, pickText } from '@shared/common'
import type { Locale, LocalizedText, Logger } from '@shared/common'
import { ASSET_CATEGORIES } from '@shared/domain/asset'
import type { AssetCategory } from '@shared/domain/asset'
import { ASSET_TYPE_IDS } from '@shared/domain/preset'
import type { AssetTypeId } from '@shared/domain/preset'
import type { DemoModelInfo, PickedFile, ThirdPartyNotices } from '@shared/ipc/contract'
import { getAppState, lastFolderKey, setAppState } from '../../bootstrap/appState'
import type { DialogKind } from '../../bootstrap/appState'
import { io } from '../../core/library/errors'
import { writeFileAtomicInExistingDir } from '../../core/library/fsx'
import { demoModelPath, loadDemoLibrary } from '../../core/providers/model3d/demo/library'
import { storagePlaces } from '../../core/storage'
import { DEMO_BASE_URL } from '../../protocol/schemes'
import type { DomainHandlers, Services } from '../../services'
import { resolveRevealPath, safeExternalUrl } from '../../windows/external'
import { installConsent } from '../consent'

const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'avif', 'bmp', 'gif']
const MODEL_EXTENSIONS = ['glb', 'gltf', 'fbx', 'obj']

const TEXT = {
  pickImages: { zh: '选择图片', en: 'Select images', ja: '画像を選択' },
  pickModels: { zh: '选择模型文件', en: 'Select model files', ja: 'モデルファイルを選択' },
  pickFolder: { zh: '选择文件夹', en: 'Select a folder', ja: 'フォルダーを選択' },
  images: { zh: '图片', en: 'Images', ja: '画像' },
  models: { zh: '3D 模型', en: '3D models', ja: '3D モデル' }
} satisfies Record<string, LocalizedText>

function ownerWindow(senderId: number): BrowserWindow | undefined {
  const contents = webContents.fromId(senderId)
  return (contents ? BrowserWindow.fromWebContents(contents) : null) ?? undefined
}

function showOpenDialog(senderId: number, options: OpenDialogOptions): Promise<Electron.OpenDialogReturnValue> {
  const owner = ownerWindow(senderId)
  return owner ? dialog.showOpenDialog(owner, options) : dialog.showOpenDialog(options)
}

/** Electron does not remember it and opens Downloads. */
function rememberedFolder(services: Services, kind: DialogKind): string | undefined {
  try {
    const dir = getAppState(services.db, lastFolderKey(kind))
    return dir && existsSync(dir) ? dir : undefined
  } catch (error) {
    services.log.warn('cannot read the remembered dialog folder', { error: error instanceof Error ? error.message : String(error) })
    return undefined
  }
}

function rememberFolder(services: Services, kind: DialogKind, dir: string): void {
  try {
    setAppState(services.db, lastFolderKey(kind), dir)
  } catch (error) {
    services.log.warn('cannot remember the dialog folder', { error: error instanceof Error ? error.message : String(error) })
  }
}

/** `settings.unity.projects` is left out, the renderer can write any path into it. */
async function revealRoots(services: Services): Promise<string[]> {
  const places = storagePlaces({ paths: services.paths, libraryRoot: () => services.settings.get().libraryRoot })
  const roots = new Set<string>(places.map((place) => place.path))
  for (const editor of services.bridge.editors()) roots.add(editor.projectPath)
  try {
    for (const project of await services.unity.listProjects(false)) roots.add(project.path)
  } catch (error) {
    services.log.warn('cannot list engine projects for showInFolder', { error: error instanceof Error ? error.message : String(error) })
  }
  return [...roots].map((root) => path.resolve(root))
}

/** Real path of `target` when this session's exports wrote it: a file, its folder or the destination. Else null. */
async function exportedPath(target: string, services: Services): Promise<string | null> {
  if (!path.isAbsolute(target)) return null
  const real = await realpath(target).catch(() => null)
  return real !== null && services.library.wasExported(real) ? real : null
}

async function demoModels(services: Services): Promise<DemoModelInfo[]> {
  let library
  try {
    library = await loadDemoLibrary(services.paths.resources)
  } catch (error) {
    services.log.warn('the demo library is not available', { error: error instanceof Error ? error.message : String(error) })
    return []
  }
  const categories = new Set<string>(ASSET_CATEGORIES.map((category) => category.id))
  const assetTypes = new Set<string>(ASSET_TYPE_IDS)
  const models: DemoModelInfo[] = []
  for (const row of library.models) {
    if (!categories.has(row.category) || typeof row.assetType !== 'string' || !assetTypes.has(row.assetType)) continue
    const filePath = demoModelPath(library, row)
    const info = await stat(filePath).catch(() => null)
    if (!info?.isFile()) continue
    models.push({
      slug: row.slug,
      name: row.name,
      category: row.category as AssetCategory,
      assetType: row.assetType as AssetTypeId,
      tier: row.tier === 'highpoly' ? 'highpoly' : 'lowpoly',
      triangles: row.triangles,
      rigged: row.rigged,
      animations: row.animations,
      size: isVec3(row['size']) ? row['size'] : [0, 0, 0],
      bytes: info.size,
      filePath,
      url: `${DEMO_BASE_URL}${row.slug}.glb`
    })
  }
  return models
}

// renderer log lines

const LOG_MESSAGE_MAX = 8000

const LINE_BREAKS = /\r\n|[\n\r\v\f\u0085\u2028\u2029]/g
// C0 and C1 controls, DEL, bidirectional marks, embeddings, overrides and isolates
const OTHER_CONTROLS = /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g

function logLine(message: string): string {
  const line = message
    .replace(LINE_BREAKS, '\\n')
    .replace(/\t/g, '\\t')
    .replace(OTHER_CONTROLS, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`)
  if (line.length <= LOG_MESSAGE_MAX) return line
  return `${line.slice(0, LOG_MESSAGE_MAX)}… (+${line.length - LOG_MESSAGE_MAX} characters)`
}

// third-party notices

/** Written by build/vite/third-party-notices.ts, copied into resources/ by the packager. */
const NOTICES_FILE = 'THIRD-PARTY-NOTICES.txt'

/** Packaged resources first, then the build folder (main runs from `<build>/main`). */
function noticesLocations(resourcesDir: string, mainDir: string): string[] {
  return [path.join(resourcesDir, NOTICES_FILE), path.resolve(mainDir, '..', NOTICES_FILE)]
}

async function readThirdPartyNotices(locations: readonly string[], log: Logger): Promise<ThirdPartyNotices> {
  for (const file of locations) {
    try {
      const text = await readFile(file, 'utf8')
      if (text.trim() !== '') return { text: text.charCodeAt(0) === 0xfeff ? text.slice(1) : text }
    } catch (error) {
      const code = typeof error === 'object' && error !== null && 'code' in error ? (error as { code: unknown }).code : null
      if (code !== 'ENOENT' && code !== 'ENOTDIR') {
        log.warn('cannot read the third-party notices', { file, error: error instanceof Error ? error.message : String(error) })
      }
    }
  }
  return { text: null }
}

const RELOCATION_TEXT = {
  title: { zh: '资产库位置', en: 'Asset library location', ja: 'アセットライブラリの場所' },
  move: { zh: '将资产库移动到此文件夹？', en: 'Move the asset library to this folder?', ja: 'アセットライブラリをこのフォルダーに移動しますか？' },
  switch: { zh: '改用此文件夹作为资产库？', en: 'Use this folder as the asset library?', ja: 'このフォルダーをアセットライブラリとして使いますか？' },
  detail: {
    zh: '模匠将从此文件夹读取和保存资产。',
    en: 'Modelwright will read and save assets in this folder.',
    ja: 'Modelwright は、このフォルダーでアセットの読み込みと保存を行います。'
  },
  go: { zh: '继续', en: 'Continue', ja: '続ける' },
  cancel: { zh: '取消', en: 'Cancel', ja: 'キャンセル' }
} satisfies Record<string, LocalizedText>

const PROJECT_START_TEXT = {
  title: { zh: '打开 Unity 项目', en: 'Open Unity project', ja: 'Unity プロジェクトを開く' },
  message: { zh: '用 Unity 打开此项目？', en: 'Open this project in Unity?', ja: 'このプロジェクトを Unity で開きますか？' },
  detail: {
    zh: 'Unity 打开项目时会运行项目中的脚本，请仅打开信任的项目。',
    en: 'Unity runs a project’s scripts when it opens it. Only open projects you trust.',
    ja: 'Unity はプロジェクトを開くときにその中のスクリプトを実行します。信頼できるプロジェクトだけを開いてください。'
  },
  go: { zh: '打开', en: 'Open', ja: '開く' }
} satisfies Record<string, LocalizedText>

const ENDPOINT_TEXT = {
  title: { zh: '服务地址', en: 'Service address', ja: 'サービスのアドレス' },
  service: { zh: '将 API 密钥发送到此地址？', en: 'Send your API key to this address?', ja: 'API キーをこのアドレスに送信しますか？' },
  serviceDetail: {
    zh: '请确认该地址由你填写。',
    en: 'Check that you entered this address yourself.',
    ja: '自分で入力したアドレスか確認してください。'
  },
  proxy: { zh: '通过此代理联网？', en: 'Connect through this proxy?', ja: 'このプロキシ経由で接続しますか？' },
  proxyDetail: {
    zh: '网络请求以及代理的用户名和密码将发送到此代理。请确认该代理由你填写。',
    en: 'Network requests and the proxy’s user name and password will be sent to this proxy. Check that you entered it yourself.',
    ja: '通信と、プロキシのユーザー名・パスワードがこのプロキシに送信されます。自分で入力したプロキシか確認してください。'
  }
} satisfies Record<string, LocalizedText>

export function installConsentDialogs(language: () => Locale): void {
  const ask = async (owner: BrowserWindow | undefined, text: { title: string; message: string; detail: string; go: string }): Promise<boolean> => {
    const locale = language()
    const options = {
      type: 'question' as const,
      title: text.title,
      message: text.message,
      detail: text.detail,
      buttons: [text.go, pickText(RELOCATION_TEXT.cancel, locale)],
      defaultId: 1,
      cancelId: 1,
      noLink: true
    }
    const parent = owner ?? BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const result = parent ? await dialog.showMessageBox(parent, options) : await dialog.showMessageBox(options)
    return result.response === 0
  }
  installConsent({
    relocation: async (question) => {
      const locale = language()
      return ask(ownerWindow(question.senderId), {
        title: pickText(RELOCATION_TEXT.title, locale),
        message: pickText(question.mode === 'move' ? RELOCATION_TEXT.move : RELOCATION_TEXT.switch, locale),
        detail: `${question.path}\n\n${pickText(RELOCATION_TEXT.detail, locale)}`,
        go: pickText(RELOCATION_TEXT.go, locale)
      })
    },
    projectStart: async (question) => {
      const locale = language()
      return ask(undefined, {
        title: pickText(PROJECT_START_TEXT.title, locale),
        message: pickText(PROJECT_START_TEXT.message, locale),
        detail: `${question.path}\n\n${pickText(PROJECT_START_TEXT.detail, locale)}`,
        go: pickText(PROJECT_START_TEXT.go, locale)
      })
    },
    endpoint: async (question) => {
      const locale = language()
      const proxy = question.kind === 'proxy'
      return ask(ownerWindow(question.senderId), {
        title: pickText(ENDPOINT_TEXT.title, locale),
        message: pickText(proxy ? ENDPOINT_TEXT.proxy : ENDPOINT_TEXT.service, locale),
        detail: `${question.hosts.join('\n')}\n\n${pickText(proxy ? ENDPOINT_TEXT.proxyDetail : ENDPOINT_TEXT.serviceDetail, locale)}`,
        go: pickText(RELOCATION_TEXT.go, locale)
      })
    }
  })
}

export const appHandlers: DomainHandlers<'app'> = {
  'app:info': (_req, services) => services.appInfo(),

  'app:storage': (_req, services) => services.storage.report(),
  'app:clearScratch': (_req, services) => services.storage.clearScratch(),
  'app:eraseAllData': (_req, services) => {
    services.storage.requestErase()
    // let the reply go out first
    setTimeout(() => app.quit(), 50)
  },

  'app:demoModels': async (_req, services) => ({ models: await demoModels(services) }),

  // 导出带动作的 GLB: written beside the target, then renamed into place
  'app:saveBytes': async (req, services, ctx) => {
    const owner = ownerWindow(ctx.senderId)
    const safeName = req.name.replace(/[\\/:*?"<>|]+/g, '_').replace(/\.glb$/i, '') + '.glb'
    const options = { title: safeName, defaultPath: path.join(rememberedFolder(services, 'model') ?? app.getPath('downloads'), safeName), filters: [{ name: 'GLB', extensions: ['glb'] }] }
    const result = owner ? await dialog.showSaveDialog(owner, options) : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) return { path: null }
    await io('Saving the model', () => writeFileAtomicInExistingDir(result.filePath, new Uint8Array(req.bytes)))
    rememberFolder(services, 'model', path.dirname(result.filePath))
    return { path: result.filePath }
  },
  'app:pickFiles': async (req, services, ctx) => {
    const locale = services.settings.get().language
    const image = req.kind === 'image'
    const result = await showOpenDialog(ctx.senderId, {
      title: pickText(image ? TEXT.pickImages : TEXT.pickModels, locale),
      defaultPath: rememberedFolder(services, req.kind),
      properties: req.multiple ? ['openFile', 'multiSelections'] : ['openFile'],
      filters: [
        image
          ? { name: pickText(TEXT.images, locale), extensions: IMAGE_EXTENSIONS }
          : { name: pickText(TEXT.models, locale), extensions: MODEL_EXTENSIONS }
      ]
    })
    if (result.canceled || result.filePaths.length === 0) return { files: [] }
    const allowed = new Set(image ? IMAGE_EXTENSIONS : MODEL_EXTENSIONS)
    const files: PickedFile[] = []
    for (const file of result.filePaths) {
      // a typed name bypasses the dialog filter
      if (!allowed.has(path.extname(file).slice(1).toLowerCase())) continue
      const info = await stat(file).catch(() => null)
      if (info?.isFile()) files.push({ path: file, name: path.basename(file), bytes: info.size })
    }
    const first = result.filePaths[0]
    if (first) rememberFolder(services, req.kind, path.dirname(first))
    return { files }
  },

  'app:pickFolder': async (req, services, ctx) => {
    const locale = services.settings.get().language
    const wanted = req.defaultPath && path.isAbsolute(req.defaultPath) && existsSync(req.defaultPath) ? req.defaultPath : undefined
    const result = await showOpenDialog(ctx.senderId, {
      title: req.title && req.title.trim().length > 0 ? req.title : pickText(TEXT.pickFolder, locale),
      defaultPath: wanted ?? rememberedFolder(services, 'folder'),
      properties: ['openDirectory', 'createDirectory']
    })
    const picked = result.canceled ? undefined : result.filePaths[0]
    if (!picked) return { path: null }
    rememberFolder(services, 'folder', picked)
    return { path: picked }
  },

  'app:openExternal': async (req) => {
    const url = safeExternalUrl(req.url)
    if (!url) {
      throw new AppFailure(appError('validation', 'Only https links can be opened in the browser', { messageZh: '只能在浏览器中打开 https 链接', messageJa: 'ブラウザーで開けるのは https のリンクだけです' }))
    }
    await shell.openExternal(url)
  },

  'app:showInFolder': async (req, services) => {
    const target = (await resolveRevealPath(req.path, await revealRoots(services))) ?? (await exportedPath(req.path, services))
    if (!target) {
      throw new AppFailure(
        appError(
          'validation',
          'The path does not exist or cannot be opened from Modelwright',
          { messageZh: '路径不存在，或无法从模匠中打开', messageJa: 'パスが存在しないか、Modelwright から開くことができません' }
        )
      )
    }
    shell.showItemInFolder(target)
  },

  'app:log': (req, services) => {
    const scope = req.scope.replace(/[^\w.:-]/g, '').slice(0, 64)
    services.log.child(scope ? `renderer:${scope}` : 'renderer')[req.level](logLine(req.message))
  },

  'app:thirdPartyNotices': (_req, services) => readThirdPartyNotices(noticesLocations(services.paths.resources, import.meta.dirname), services.log)
}
