// Where userData goes:
//   M3D_USER_DATA set      that folder (tests)
//   portable exe           <folder of the started exe>/Modelwright-Data (the stub sets PORTABLE_EXECUTABLE_DIR)
//   zip + `portable.flag`  <exe dir>/data
//   installed              %APPDATA%/Modelwright
// safeStorage's key lives in it: moving userData loses every stored API key.

import { existsSync } from 'node:fs'
import path from 'node:path'
import { sameOrInside } from '../pathInside'
import type { AppPaths } from './types'

export interface UserDataInputs {
  env: Record<string, string | undefined>
  exeDir: string
  portableFlag: boolean
  packaged: boolean
  installed: boolean
}

export interface UserDataDecision {
  /** null = Electron's default */
  dir: string | null
  portable: boolean
  /** Portable edition or test override: the default library root is under userData too. */
  selfContained: boolean
  reason: 'override' | 'portable-exe' | 'portable-flag' | 'default'
}

export interface OverrideFacts {
  home: string
  reserved: readonly string[]
}

/** null = usable. Drives, shares, home, reserved folders and their parents are out, folders below them are fine. */
export function unsafeUserDataOverride(dir: string, facts: OverrideFacts): string | null {
  if (!path.isAbsolute(dir)) return 'it is not an absolute path'
  const resolved = path.resolve(dir)
  if (path.parse(resolved).root === resolved) return 'it is a whole drive or share'
  if (sameOrInside(resolved, facts.home)) return 'it is the home folder or contains it'
  for (const folder of facts.reserved) {
    if (folder && path.isAbsolute(folder) && sameOrInside(resolved, folder)) return `it is or contains ${path.resolve(folder)}`
  }
  return null
}

/** Needs the library root plus a version stamp or one of the app's sections. */
function isAppSettings(value: unknown): boolean {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const doc = value as Record<string, unknown>
  if (typeof doc['libraryRoot'] !== 'string' || doc['libraryRoot'].trim() === '') return false
  if (typeof doc['schemaVersion'] === 'number') return true
  return ['model3d', 'image', 'llm', 'naming', 'bridge', 'proxy', 'unity', 'ui', 'defaults'].some((key) => typeof doc[key] === 'object' && doc[key] !== null)
}

/** SQLite header plus the `_migrations` table, whose definition is on the first page. */
function isAppDatabaseHead(head: Uint8Array): boolean {
  const text = Buffer.from(head.buffer, head.byteOffset, head.byteLength).toString('latin1')
  return text.startsWith('SQLite format 3\u0000') && text.includes('CREATE TABLE _migrations')
}

const APP_ENTRIES: ReadonlySet<string> = new Set(['data', 'logs', 'temp', 'bridge'])
/** Chromium and Electron profile entries as of Electron 44, lower case. */
const CHROMIUM_ENTRIES: ReadonlySet<string> = new Set(
  [
    'blob_storage', 'Cache', 'Code Cache', 'component_crx_cache', 'Cookies', 'Cookies-journal', 'Crashpad', 'databases', 'DawnCache', 'DawnGraphiteCache',
    'DawnWebGPUCache', 'declarative_performance_observer.db', 'declarative_performance_observer.db-journal', 'DevToolsActivePort', 'Dictionaries', 'DIPS',
    'DIPS-journal', 'DIPS-wal', 'extensions_crx_cache', 'File System', 'GPUCache', 'GPUPersistentCache', 'GrShaderCache', 'IndexedDB', 'Local State',
    'Local Storage', 'lockfile', 'Network', 'Network Persistent State', 'Partitions', 'Preferences', 'QuotaManager', 'QuotaManager-journal', 'Service Worker',
    'Session Storage', 'ShaderCache', 'Shared Dictionary', 'shared_proto_db', 'SharedStorage', 'SharedStorage-wal', 'SingletonCookie', 'SingletonLock',
    'SingletonSocket', 'TransportSecurity', 'Trust Tokens', 'Trust Tokens-journal', 'VideoDecodeStats', 'WebStorage'
  ].map((name) => name.toLowerCase())
)
const DATA_FILE = /^(modelwright\.db([-.].*)?|settings(\.[a-z0-9]+)?\.json(\.\d+\.[a-z0-9]+\.tmp)?|secrets(\.[a-z0-9]+)?\.json(\.\d+\.[a-z0-9]+\.tmp)?|install-language\.applied)$/i

export function dataFolderEntryName(name: string): boolean {
  const lower = name.toLowerCase()
  return APP_ENTRIES.has(lower) || CHROMIUM_ENTRIES.has(lower)
}

export function dataFileName(name: string): boolean {
  return DATA_FILE.test(name)
}

export type DataFolderKind =
  | 'empty'
  | 'app'
  | 'other'

export interface DataFolderIdentity {
  settings: unknown
  databaseHead: Uint8Array | null
}

/** Judged by content: an ordinary project can have a `data/settings.json` or a `temp/` too. */
export function dataFolderKind(entries: readonly string[], identity: DataFolderIdentity): DataFolderKind {
  if (entries.length === 0) return 'empty'
  if (isAppSettings(identity.settings)) return 'app'
  if (identity.databaseHead !== null && isAppDatabaseHead(identity.databaseHead)) return 'app'
  return 'other'
}

/** The NSIS uninstaller next to the exe marks an installed copy. */
export function isInstalledEdition(exePath: string): boolean {
  return existsSync(path.join(path.dirname(exePath), `Uninstall ${path.basename(exePath)}`))
}

export function decideUserData(inputs: UserDataInputs): UserDataDecision {
  const override = inputs.env['M3D_USER_DATA']?.trim()
  if (override) return { dir: path.resolve(override), portable: false, selfContained: true, reason: 'override' }
  // child processes of any electron-builder portable app inherit the variable
  const portableDir = inputs.packaged && !inputs.installed ? inputs.env['PORTABLE_EXECUTABLE_DIR']?.trim() : undefined
  if (portableDir) return { dir: path.join(path.resolve(portableDir), 'Modelwright-Data'), portable: true, selfContained: true, reason: 'portable-exe' }
  if (inputs.packaged && inputs.portableFlag) return { dir: path.join(inputs.exeDir, 'data'), portable: true, selfContained: true, reason: 'portable-flag' }
  return { dir: null, portable: false, selfContained: false, reason: 'default' }
}

export interface AppPathInputs {
  userData: string
  resources: string
  /** null = `<resources>/unity/com.modelwright.bridge` */
  unityPlugin: string | null
  documents: string
  selfContained: boolean
}

export function resolveAppPaths(inputs: AppPathInputs): AppPaths {
  const userData = path.resolve(inputs.userData)
  const resources = path.resolve(inputs.resources)
  return {
    userData,
    data: path.join(userData, 'data'),
    logs: path.join(userData, 'logs'),
    temp: path.join(userData, 'temp'),
    resources,
    unityPlugin: inputs.unityPlugin ? path.resolve(inputs.unityPlugin) : path.join(resources, 'unity', 'com.modelwright.bridge'),
    defaultLibraryRoot: inputs.selfContained ? path.join(userData, 'Library') : path.join(path.resolve(inputs.documents), 'Modelwright')
  }
}
