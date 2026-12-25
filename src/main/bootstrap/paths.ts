// Call configureUserData() before `ready` and the single-instance lock: profile, lock and keys live in userData.

import { app } from 'electron'
import { randomUUID } from 'node:crypto'
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, unlinkSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { decideUserData, isInstalledEdition, resolveAppPaths, unsafeUserDataOverride } from '../settings/paths'
import type { UserDataDecision } from '../settings/paths'
import type { AppPaths } from '../settings/types'
import { LEGACY_ASSEMBLY_TEMP, SCRATCH_KEPT_AT_START } from '@main/core/storage'
import { dataFolderOnDisk } from '@main/core/storage/identity'
import { entryKindSync, removeTreeSync } from '@main/fsRemove'

const WRITE_PROBE_PREFIX = '.write-probe-'

export interface UserDataSetup extends UserDataDecision {
  /** The wanted folder when it was unusable. The other fields then describe Electron's default. */
  failure: { dir: string; reason: UserDataDecision['reason']; error: unknown } | null
}

/** Synchronous, does not throw. */
export function configureUserData(): UserDataSetup {
  let decision: UserDataDecision = { dir: null, portable: false, selfContained: false, reason: 'default' }
  try {
    const exeDir = path.dirname(app.getPath('exe'))
    decision = decideUserData({
      env: process.env,
      exeDir,
      portableFlag: existsSync(path.join(exeDir, 'portable.flag')),
      packaged: app.isPackaged,
      installed: isInstalledEdition(app.getPath('exe'))
    })
    if (decision.dir) {
      if (decision.reason === 'override') {
        const written = process.env['M3D_USER_DATA']?.trim() ?? ''
        refuseUnsafeOverride(path.isAbsolute(written) ? decision.dir : written)
      }
      // app.setPath throws for a missing directory
      mkdirSync(decision.dir, { recursive: true })
      // mkdirSync also passes for an existing read-only folder
      assertWritable(decision.dir)
      app.setPath('userData', decision.dir)
    }
    return { ...decision, failure: null }
  } catch (error) {
    return {
      dir: null,
      portable: false,
      selfContained: false,
      reason: 'default',
      failure: { dir: decision.dir ?? '', reason: decision.reason, error }
    }
  }
}

/** Creates and removes a probe file. On Windows `fs.access` checks the read-only attribute alone. */
function assertWritable(dir: string): void {
  const probe = path.join(dir, `${WRITE_PROBE_PREFIX}${randomUUID()}`)
  closeSync(openSync(probe, 'wx'))
  unlinkSync(probe)
}

function refuseUnsafeOverride(dir: string): void {
  const env = process.env
  const folder = (name: Parameters<typeof app.getPath>[0]): string => {
    try {
      return app.getPath(name)
    } catch {
      return ''
    }
  }
  const reserved = [
    folder('documents'),
    folder('desktop'),
    folder('downloads'),
    folder('pictures'),
    folder('music'),
    folder('videos'),
    folder('appData'),
    env['LOCALAPPDATA'] ?? '',
    os.tmpdir(),
    env['SystemRoot'] ?? env['windir'] ?? '',
    env['ProgramFiles'] ?? '',
    env['ProgramFiles(x86)'] ?? '',
    env['ProgramData'] ?? ''
  ].filter((entry) => entry !== '')
  const problem = unsafeUserDataOverride(dir, { home: os.homedir(), reserved })
  if (problem !== null) throw new Error(`M3D_USER_DATA must name a folder of its own: ${problem}`)
  const found = dataFolderOnDisk(dir)
  if (found.kind === 'other') {
    throw new Error(`M3D_USER_DATA must name an empty folder or the app's own data folder: it holds ${found.entries.slice(0, 3).join(', ')}${found.entries.length > 3 ? ' …' : ''}`)
  }
}

function firstExisting(candidates: string[], marker: string): string | null {
  return candidates.find((dir) => existsSync(path.join(dir, marker))) ?? null
}

/** Resources lie next to the asar, inside the app folder, or in the source tree (development). */
export function buildAppPaths(options: { selfContained: boolean }): AppPaths {
  const appRoot = app.getAppPath()
  const packagedRoot = process.resourcesPath
  const resources =
    firstExisting([path.join(packagedRoot, 'resources'), path.join(appRoot, 'resources'), packagedRoot], 'demo') ?? path.join(appRoot, 'resources')
  const unityPlugin = firstExisting(
    [
      path.join(resources, 'unity', 'com.modelwright.bridge'),
      path.join(packagedRoot, 'unity', 'com.modelwright.bridge'),
      path.join(appRoot, 'unity', 'com.modelwright.bridge')
    ],
    'package.json'
  )
  return resolveAppPaths({
    userData: app.getPath('userData'),
    resources,
    unityPlugin,
    documents: app.getPath('documents'),
    selfContained: options.selfContained
  })
}

/**
 * Creates the writable folders and empties the scratch folder. Links are removed without entering their target.
 * `SCRATCH_KEPT_AT_START` stays: queued import jobs may name files in it. Returns what was left alone, for the log.
 */
export function prepareAppDirs(paths: AppPaths, options: { isolated: boolean }): { notes: string[] } {
  const notes: string[] = []
  if (!options.isolated) {
    try {
      removeTreeSync(path.join(os.tmpdir(), LEGACY_ASSEMBLY_TEMP))
    } catch {
      // still held open
    }
  }
  mkdirSync(paths.data, { recursive: true })
  mkdirSync(paths.logs, { recursive: true })
  let scratch = entryKindSync(paths.temp)
  if (scratch === 'link') {
    try {
      removeTreeSync(paths.temp)
    } catch {
      // reported below
    }
    scratch = entryKindSync(paths.temp)
    notes.push(
      scratch === 'link'
        ? `could not remove a link in place of the scratch folder (${paths.temp})`
        : `removed a link in place of the scratch folder (${paths.temp})`
    )
  }
  if (scratch === 'missing' || scratch === 'file') {
    mkdirSync(paths.temp, { recursive: true })
    scratch = entryKindSync(paths.temp)
  }
  if (scratch !== 'folder') {
    if (scratch === 'redirected') notes.push(`scratch folder resolves elsewhere, not emptied (${paths.temp})`)
    return { notes }
  }
  for (const entry of readdirSync(paths.temp)) {
    if (SCRATCH_KEPT_AT_START.includes(entry) && entryKindSync(path.join(paths.temp, entry)) === 'folder') continue
    try {
      removeTreeSync(path.join(paths.temp, entry))
    } catch {
      // held by a scanner
    }
  }
  return { notes }
}
