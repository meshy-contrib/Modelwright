import fs from 'node:fs'
import path from 'node:path'
import type { BridgeGltfImporter } from '@shared/bridge/protocol'
import { BRIDGE_PACKAGE_NAME } from '@shared/bridge/protocol'
import type { EditorVersion, OpenState, ProjectProblem, RenderPipeline } from '@shared/domain/engine'
import { errnoCode } from '@shared/common'
import { isBusyError } from '../library/fsx'
import { isFile, readTextIfExists } from './fs-retry'
import { readMetaGuid } from './guid'
import { canonicalProjectPath, normalizeProjectPath } from './paths'
import { GLTFAST_PACKAGE, isSupportedEditor, parseProjectVersionTxt } from './version'

// script GUIDs of the pipeline asset classes, same in URP / HDRP 14 (2022.3), 17 (6000.x) and master
const URP_ASSET_SCRIPT = 'bf2edee5c58d82540a51f03df9d42094' // UniversalRenderPipelineAsset.cs
const HDRP_ASSET_SCRIPT = '0cf1dab834d4ec34195b920ea7bbf9ec' // HDRenderPipelineAsset.cs

const URP_PACKAGE = 'com.unity.render-pipelines.universal'
const HDRP_PACKAGE = 'com.unity.render-pipelines.high-definition'

interface ProjectFileFacts {
  path: string
  name: string
  editor: EditorVersion | null
  renderPipeline: RenderPipeline
  openState: OpenState
  gltfImporter: { id: BridgeGltfImporter; version: string | null }
  plugin: { installed: boolean; version: string | null; mode: 'embedded' | 'manifest' | null }
  problems: ProjectProblem[]
}

export const PROJECT_MARKERS = ['Assets', 'ProjectSettings/ProjectVersion.txt', 'Packages/manifest.json'] as const

async function missingProjectMarkers(dir: string): Promise<string[]> {
  const present = await Promise.all([
    isDirectory(path.join(dir, 'Assets')),
    isFile(path.join(dir, 'ProjectSettings', 'ProjectVersion.txt')),
    isFile(path.join(dir, 'Packages', 'manifest.json'))
  ])
  return PROJECT_MARKERS.filter((_, i) => present[i] !== true)
}

export async function isUnityProject(dir: string): Promise<boolean> {
  return (await missingProjectMarkers(dir)).length === 0
}

export type NotAProject =
  | { kind: 'missing'; enclosingProject: string | null }
  | { kind: 'file'; enclosingProject: string | null }
  | { kind: 'not_project'; missing: string[]; enclosingProject: string | null }

const MAX_ANCESTORS = 32

export async function explainNotAProject(dir: string): Promise<NotAProject> {
  const abs = normalizeProjectPath(dir)
  let enclosingProject: string | null = null
  let cursor = path.dirname(abs)
  for (let i = 0; i < MAX_ANCESTORS && cursor !== path.dirname(cursor); i++) {
    if (await isUnityProject(cursor)) {
      enclosingProject = await canonicalProjectPath(cursor)
      break
    }
    cursor = path.dirname(cursor)
  }
  let stat: fs.Stats | null = null
  try {
    stat = await fs.promises.stat(abs)
  } catch {
    stat = null
  }
  if (stat === null) return { kind: 'missing', enclosingProject }
  if (!stat.isDirectory()) return { kind: 'file', enclosingProject }
  return { kind: 'not_project', missing: await missingProjectMarkers(abs), enclosingProject }
}

async function isDirectory(p: string): Promise<boolean> {
  try {
    return (await fs.promises.stat(p)).isDirectory()
  } catch {
    return false
  }
}

// packages

async function readManifestDependencies(projectDir: string): Promise<Record<string, string>> {
  return stringRecord(await readJsonField(path.join(projectDir, 'Packages', 'manifest.json'), 'dependencies'))
}

async function readLockVersions(projectDir: string): Promise<Record<string, string>> {
  const deps = await readJsonField(path.join(projectDir, 'Packages', 'packages-lock.json'), 'dependencies')
  const out: Record<string, string> = {}
  if (typeof deps !== 'object' || deps === null) return out
  for (const [id, value] of Object.entries(deps)) {
    if (typeof value === 'object' && value !== null) {
      const version = (value as { version?: unknown }).version
      if (typeof version === 'string') out[id] = version
    }
  }
  return out
}

async function readJsonField(file: string, field: string): Promise<unknown> {
  const text = await readTextIfExists(file)
  if (text === null) return null
  try {
    const json: unknown = JSON.parse(text.replace(/^\uFEFF/, ''))
    if (typeof json !== 'object' || json === null) return null
    return (json as Record<string, unknown>)[field] ?? null
  } catch {
    return null
  }
}

function stringRecord(value: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  if (typeof value !== 'object' || value === null) return out
  for (const [k, v] of Object.entries(value)) if (typeof v === 'string') out[k] = v
  return out
}

export async function readPackageVersion(packageDir: string): Promise<string | null> {
  const version = await readJsonField(path.join(packageDir, 'package.json'), 'version')
  return typeof version === 'string' && version.length > 0 ? version : null
}

async function detectPackages(projectDir: string): Promise<Pick<ProjectFileFacts, 'gltfImporter' | 'plugin'>> {
  const [manifest, lock] = await Promise.all([readManifestDependencies(projectDir), readLockVersions(projectDir)])
  // the manifest may hold a `file:` or git reference, the lock file has the resolved version
  const versionOf = async (id: string): Promise<string | null> => {
    const locked = lock[id]
    if (locked !== undefined && /^\d/.test(locked)) return locked
    const declared = manifest[id]
    if (declared !== undefined && /^\d/.test(declared)) return declared
    const embedded = await readPackageVersion(path.join(projectDir, 'Packages', id))
    if (embedded !== null) return embedded
    return locked !== undefined || declared !== undefined ? '' : null
  }

  let gltfImporter: ProjectFileFacts['gltfImporter'] = { id: 'none', version: null }
  const candidates: Array<{ pkg: string; id: BridgeGltfImporter }> = [
    { pkg: GLTFAST_PACKAGE, id: 'gltfast' },
    { pkg: 'com.atteneder.gltfast', id: 'gltfast' }, // pre-Unity name of the same importer
    { pkg: 'org.khronos.unitygltf', id: 'unitygltf' }
  ]
  for (const c of candidates) {
    const v = await versionOf(c.pkg)
    if (v !== null) {
      gltfImporter = { id: c.id, version: v.length > 0 ? v : null }
      break
    }
  }

  let plugin: ProjectFileFacts['plugin'] = { installed: false, version: null, mode: null }
  const embeddedDir = path.join(projectDir, 'Packages', BRIDGE_PACKAGE_NAME)
  if (await isFile(path.join(embeddedDir, 'package.json'))) {
    plugin = { installed: true, mode: 'embedded', version: await readPackageVersion(embeddedDir) }
  } else {
    const declared = manifest[BRIDGE_PACKAGE_NAME]
    if (declared !== undefined) {
      // "file:C:/…/com.modelwright.bridge", relative paths count from Packages/
      let version: string | null = /^\d/.test(declared) ? declared : null
      if (declared.startsWith('file:')) {
        version = await readPackageVersion(path.resolve(projectDir, 'Packages', declared.slice('file:'.length)))
      }
      plugin = { installed: true, mode: 'manifest', version }
    }
  }
  return { gltfImporter, plugin }
}

// render pipeline

/**
 * GUID in `key: {fileID: 11400000, guid: 7b7f…, type: 2}`, which may wrap onto the next line. `{fileID: 0}` = none.
 */
function readObjectRefGuid(yaml: string, key: string): string | null {
  const i = yaml.indexOf(key + ':')
  if (i < 0) return null
  const close = yaml.indexOf('}', i)
  if (close < 0) return null
  const g = /guid:\s*([0-9a-f]{32})/.exec(yaml.slice(i, close))
  return g !== null && g[1] !== undefined ? g[1] : null
}

/** Null on Tuanjie: its `.meta` files hold an opaque token instead of the 32-hex GUID. */
async function findAssetByGuid(dir: string, guid: string, depth: number): Promise<string | null> {
  if (depth < 0) return null
  let entries: fs.Dirent[]
  try {
    entries = await fs.promises.readdir(dir, { withFileTypes: true })
  } catch {
    return null
  }
  for (const e of entries) {
    if (!e.isFile() || !e.name.endsWith('.asset.meta')) continue
    const meta = path.join(dir, e.name)
    const text = await readTextIfExists(meta)
    if (text === null) continue
    const found = readMetaGuid(text)
    if (found !== null && found.kind === 'hex' && found.guid === guid) return meta.slice(0, -'.meta'.length)
  }
  for (const e of entries) {
    if (!e.isDirectory() || e.name.startsWith('.') || e.name.endsWith('~')) continue
    const hit = await findAssetByGuid(path.join(dir, e.name), guid, depth - 1)
    if (hit !== null) return hit
  }
  return null
}

/**
 * The active quality level's `customRenderPipeline` overrides `m_CustomRenderPipeline` of GraphicsSettings.asset
 * ({fileID: 0} = Built-in). An assigned asset is told apart by the installed package, else by its `m_Script` GUID.
 */
async function detectRenderPipeline(projectDir: string): Promise<RenderPipeline> {
  const deps = await readManifestDependencies(projectDir)
  const urp = deps[URP_PACKAGE] ?? null
  const hdrp = deps[HDRP_PACKAGE] ?? null

  let assetGuid: string | null = null
  const quality = await readTextIfExists(path.join(projectDir, 'ProjectSettings', 'QualitySettings.asset'))
  if (quality !== null) {
    const current = /m_CurrentQuality:\s*(\d+)/.exec(quality)
    if (current !== null) {
      const levels = quality.split(/\n\s*- serializedVersion:/).slice(1)
      const level = levels[Number(current[1])]
      if (level !== undefined) assetGuid = readObjectRefGuid(level, 'customRenderPipeline')
    }
  }
  if (assetGuid === null) {
    const graphics = await readTextIfExists(path.join(projectDir, 'ProjectSettings', 'GraphicsSettings.asset'))
    if (graphics !== null) assetGuid = readObjectRefGuid(graphics, 'm_CustomRenderPipeline')
  }
  if (assetGuid === null) return 'builtin'

  if (urp !== null && hdrp === null) return 'urp'
  if (hdrp !== null && urp === null) return 'hdrp'

  const assetFile = await findAssetByGuid(path.join(projectDir, 'Assets'), assetGuid, 6)
  if (assetFile !== null) {
    const text = await readTextIfExists(assetFile)
    if (text !== null) {
      const script = readObjectRefGuid(text, 'm_Script')
      if (script === URP_ASSET_SCRIPT) return 'urp'
      if (script === HDRP_ASSET_SCRIPT) return 'hdrp'
    }
  }
  return 'custom'
}

// open state, editor pid

/**
 * Unity holds `Temp/UnityLockfile` exclusively while the project is open: opening it for writing fails with EBUSY,
 * EPERM or EACCES. A file that opens is left over from a crash.
 */
export async function detectOpenState(projectDir: string): Promise<OpenState> {
  const lock = path.join(projectDir, 'Temp', 'UnityLockfile')
  let handle: fs.promises.FileHandle
  try {
    handle = await fs.promises.open(lock, 'r+')
  } catch (e) {
    return isBusyError(e) ? 'open' : 'closed'
  }
  await handle.close()
  return 'stale-lock'
}

export async function isProjectLockFree(projectDir: string): Promise<boolean> {
  try {
    const handle = await fs.promises.open(path.join(projectDir, 'Temp', 'UnityLockfile'), 'r+')
    await handle.close()
    return true
  } catch (e) {
    // a missing project folder gives the same ENOENT
    return errnoCode(e) === 'ENOENT' && (await isDirectory(projectDir))
  }
}

/** Optional file: {"process_id":13136,"version":"…","app_path":"…/Unity.exe",…} */
export async function readEditorInstance(projectDir: string): Promise<{ pid: number; version: string | null; appPath: string | null } | null> {
  const text = await readTextIfExists(path.join(projectDir, 'Library', 'EditorInstance.json'))
  if (text === null) return null
  try {
    const json: unknown = JSON.parse(text.replace(/^\uFEFF/, ''))
    if (typeof json !== 'object' || json === null) return null
    const j = json as { process_id?: unknown; version?: unknown; app_path?: unknown }
    if (typeof j.process_id !== 'number' || !Number.isInteger(j.process_id) || j.process_id <= 0) return null
    return {
      pid: j.process_id,
      version: typeof j.version === 'string' ? j.version : null,
      appPath: typeof j.app_path === 'string' ? j.app_path : null
    }
  } catch {
    return null
  }
}

export async function inspectProjectFiles(dir: string): Promise<ProjectFileFacts | null> {
  if (!(await isUnityProject(path.resolve(dir)))) return null
  const abs = await canonicalProjectPath(dir)

  const problems: ProjectProblem[] = []
  const versionText = await readTextIfExists(path.join(abs, 'ProjectSettings', 'ProjectVersion.txt'))
  const editor = versionText === null ? null : parseProjectVersionTxt(versionText)
  if (editor === null) {
    problems.push({
      code: 'editor_version_unreadable',
      zh: '无法识别 ProjectVersion.txt 中的编辑器版本',
      en: 'The editor version in ProjectVersion.txt could not be read',
      ja: 'ProjectVersion.txt のエディターバージョンを読み取れませんでした'
    })
  }
  if (editor !== null && !isSupportedEditor(editor)) {
    problems.push({ code: 'editor_unsupported', zh: `编辑器版本 ${editor.raw} 低于 2022.3`, en: `Editor version ${editor.raw} is older than 2022.3`, ja: `エディターのバージョン ${editor.raw} は 2022.3 より古いです` })
  }

  const [renderPipeline, openState, packages] = await Promise.all([detectRenderPipeline(abs), detectOpenState(abs), detectPackages(abs)])
  if (openState === 'stale-lock') {
    problems.push({
      code: 'stale_lock',
      zh: '发现上次异常退出留下的锁文件（Temp/UnityLockfile）',
      en: 'Found a lock file from an editor session that crashed (Temp/UnityLockfile)',
      ja: '前回の異常終了で残ったロックファイル（Temp/UnityLockfile）が見つかりました'
    })
  }

  return {
    path: abs,
    name: path.basename(abs),
    editor,
    renderPipeline,
    openState,
    gltfImporter: packages.gltfImporter,
    plugin: packages.plugin,
    problems
  }
}
