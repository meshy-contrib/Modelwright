import fs from 'node:fs'
import path from 'node:path'
import { AppFailure, appError, detailsOf, errnoCode, toAppError } from '@shared/common'
import { BRIDGE_PACKAGE_NAME } from '@shared/bridge/protocol'
import { DEFAULT_RETRY, ioFailure, pathExists, present, readTextIfExists, removeWithRetry, renameWithRetry } from './fs-retry'
import type { RetryPolicy } from './fs-retry'
import { physicalProjectKey } from './paths'
import { SHIPPED_PLUGINS, checkPackageAgainst, digestsOfPackage, fingerprintOfDigests, fingerprintOfPackage, isShippedPackage, isShippedVersion, manifestOfPackage, pluginFilesRefused } from './pluginManifest'
import type { PluginFileManifest, ShippedRegister } from './pluginManifest'
import { readPackageVersion } from './project'
import { GLTFAST_PACKAGE, compareVersions } from './version'
import { removeTree } from '@main/fsRemove'
import { writeFileAtomic } from '@main/settings/atomicFile'

export interface PluginFilesResult {
  action: 'installed' | 'upgraded' | 'up-to-date' | 'removed' | 'not-installed'
  from: string | null
  to: string | null
  /** Project-relative backup folder of the replaced package, null when none was needed. */
  backup?: string | null
}

/** `auto` replaces only an unmodified released version, `manual` also a changed one (kept as a backup). */
export type PluginInstallMode = 'auto' | 'manual'

export type PluginKeptReason = 'newer' | 'customized' | 'unverified' | 'external'

export function keptReasonOf(thrown: unknown): PluginKeptReason | null {
  const { reason, kept } = detailsOf(toAppError(thrown))
  return reason === 'plugin_kept' && typeof kept === 'string' ? (kept as PluginKeptReason) : null
}

function pluginKept(kept: PluginKeptReason, from: string | null, to: string): AppFailure {
  const shown = from ?? '?'
  const text: Record<PluginKeptReason, { en: string; zh: string; ja: string }> = {
    newer: {
      en: `The Modelwright plugin in the project (${shown}) is newer than the one in this app (${to}), so it was not changed.`,
      zh: `项目中的模匠插件（${shown}）版本高于应用自带的版本（${to}），未做更改。`,
      ja: `プロジェクトの Modelwright プラグイン（${shown}）はアプリ同梱のもの（${to}）より新しいため、変更していません。`
    },
    customized: {
      en: `The Modelwright plugin in the project (${shown}) was changed, so it was not upgraded automatically. To replace it, press “Upgrade” on the Engine page; the current plugin is backed up to Library/Modelwright.`,
      zh: `项目中的模匠插件（${shown}）已被修改，未自动升级。如需替换，请在「引擎」页点击「升级」，原插件将备份到 Library/Modelwright。`,
      ja: `プロジェクトの Modelwright プラグイン（${shown}）は変更されているため、自動では更新していません。置き換えるには「エンジン」ページの「更新」を押してください。元のプラグインは Library/Modelwright にバックアップされます。`
    },
    unverified: {
      en: `The Modelwright plugin in the project (${shown}) was not recognized, so it was not upgraded to ${to} automatically. To replace it, press “Upgrade” on the Engine page; the current plugin is backed up to Library/Modelwright.`,
      zh: `无法识别项目中的模匠插件（${shown}），未自动升级到 ${to}。如需替换，请在「引擎」页点击「升级」，原插件将备份到 Library/Modelwright。`,
      ja: `プロジェクトの Modelwright プラグイン（${shown}）を識別できないため、${to} への自動更新は行っていません。置き換えるには「エンジン」ページの「更新」を押してください。元のプラグインは Library/Modelwright にバックアップされます。`
    },
    external: {
      en: `The project uses a Modelwright plugin from another location (set in Packages/manifest.json), so it was not changed.`,
      zh: `项目使用其他位置的模匠插件（在 Packages/manifest.json 中引用），未做更改。`,
      ja: `プロジェクトは別の場所の Modelwright プラグイン（Packages/manifest.json で指定）を使っているため、変更していません。`
    }
  }
  return new AppFailure(
    appError('validation', text[kept].en, { messageZh: text[kept].zh, messageJa: text[kept].ja, retryable: false, details: { reason: 'plugin_kept', kept, from, to } })
  )
}

// one change at a time per project

const packageLocks = new Map<string, Promise<unknown>>()

async function withPackageLock<T>(projectDir: string, run: () => Promise<T>): Promise<T> {
  const key = physicalProjectKey(projectDir)
  const previous = packageLocks.get(key) ?? Promise.resolve()
  const next = previous.catch(() => undefined).then(run)
  packageLocks.set(key, next)
  try {
    return await next
  } finally {
    if (packageLocks.get(key) === next) packageLocks.delete(key)
  }
}

/** `file:` line from an older app version, pointing into the app's resources folder. */
function isAppFileEntry(entry: string): boolean {
  if (!entry.startsWith('file:')) return false
  return entry.slice(5).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase().endsWith(`/resources/unity/${BRIDGE_PACKAGE_NAME}`)
}

/** True when the folder of the `file:` line holds a released plugin version or the bundled one. */
async function isVerifiedAppLine(projectDir: string, entry: string, bundledPackageDir: string, shipped: ShippedRegister): Promise<boolean> {
  if (!isAppFileEntry(entry)) return false
  const target = path.resolve(path.join(projectDir, 'Packages'), entry.slice(5))
  if (!(await pathExists(path.join(target, 'package.json')))) return false
  try {
    const fingerprint = await fingerprintOfPackage(target)
    const version = await readPackageVersion(target)
    if (version !== null && isShippedPackage(version, fingerprint, shipped)) return true
    return fingerprint === (await fingerprintOfPackage(bundledPackageDir))
  } catch {
    return false
  }
}

async function manifestEntryOf(projectDir: string): Promise<string | null> {
  const text = await readTextIfExists(path.join(projectDir, 'Packages', 'manifest.json'))
  if (text === null || !text.includes(`"${BRIDGE_PACKAGE_NAME}"`)) return null
  try {
    const json = JSON.parse(text.replace(/^﻿/, '')) as { dependencies?: Record<string, unknown> }
    const entry = json.dependencies?.[BRIDGE_PACKAGE_NAME]
    return typeof entry === 'string' && entry.length > 0 ? entry : null
  } catch {
    return null
  }
}

const WHAT_INSTALL = { en: 'Could not install the Unity plugin', ja: 'Unity プラグインをインストールできませんでした', zh: '无法安装 Unity 插件' }
const WHAT_REMOVE = { en: 'Could not remove the Unity plugin', ja: 'Unity プラグインを削除できませんでした', zh: '无法卸载 Unity 插件' }
const WHAT_MANIFEST = { en: 'Could not write Packages/manifest.json', zh: '无法写入 Packages/manifest.json', ja: 'Packages/manifest.json に書き込めませんでした' }

function workDir(projectDir: string): string {
  return path.join(projectDir, 'Library', 'Modelwright')
}

const STALE_WORK_MS = 10 * 60_000

async function cleanWorkDir(projectDir: string, retry: RetryPolicy, own: readonly string[]): Promise<void> {
  const work = workDir(projectDir)
  let entries: string[]
  try {
    entries = await fs.promises.readdir(work)
  } catch {
    return
  }
  const now = Date.now()
  for (const name of entries) {
    if (!name.startsWith('bridge-old-') && !name.startsWith('bridge-new-')) continue
    const abs = path.join(work, name)
    if (!own.includes(name)) {
      const stat = await fs.promises.stat(abs).catch(() => null)
      if (stat === null || now - stat.mtimeMs < STALE_WORK_MS) continue
      if (await pathExists(path.join(work, `bridge-pending-${name.slice(name.lastIndexOf('-') + 1)}.json`))) continue
    }
    await removeWithRetry(abs, { attempts: 3, delayMs: retry.delayMs }).catch(() => undefined)
  }
  const packages = path.join(projectDir, 'Packages')
  for (const name of await fs.promises.readdir(packages).catch(() => [] as string[])) {
    if (!name.startsWith(STAGE_PREFIX) || !name.endsWith('~')) continue
    const abs = path.join(packages, name)
    const stat = await fs.promises.stat(abs).catch(() => null)
    if (stat === null || now - stat.mtimeMs < STALE_WORK_MS) continue
    if (entries.includes(`bridge-pending-${name.slice(STAGE_PREFIX.length, -1)}.json`)) continue
    await removeTree(abs).catch(() => undefined)
  }
}

/** Note written before the old package moves, read back after an interrupted install. */
interface PendingInstall {
  moved: string
  /** null when the package holds a link, undefined in notes of older builds. */
  oldFingerprint?: string | null
  target: { version: string; files: Record<string, string> } | null
}

const MOVED_NAME = /^bridge-(backup|old)-[0-9a-z]+$/

async function readPendingInstall(file: string, work: string, stamp: string): Promise<PendingInstall | null> {
  try {
    const value = JSON.parse(await fs.promises.readFile(file, 'utf8')) as Record<string, unknown>
    if (typeof value.moved === 'string' && MOVED_NAME.test(value.moved)) {
      const target = value.target as { version?: unknown; files?: unknown } | undefined
      const usable = typeof target?.version === 'string' && typeof target.files === 'object' && target.files !== null
      return {
        moved: value.moved,
        ...(typeof value.oldFingerprint === 'string' || value.oldFingerprint === null ? { oldFingerprint: value.oldFingerprint } : {}),
        target: usable ? { version: target.version as string, files: target.files as Record<string, string> } : null
      }
    }
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e
  }
  for (const moved of [`bridge-backup-${stamp}`, `bridge-old-${stamp}`]) {
    if (await present(path.join(work, moved))) return { moved, target: null }
  }
  return null
}

function recoveryPending(dest: string): AppFailure {
  return new AppFailure(
    appError('io', 'The last upgrade of the Modelwright plugin was interrupted. Press “Upgrade” on the Engine page to reinstall it', {
      messageZh: '上次升级模匠插件时被中断，请在「引擎」页点击「升级」重新安装',
      messageJa: '前回の Modelwright プラグインの更新が中断されました。「エンジン」ページの「更新」で入れ直してください',
      retryable: false,
      details: { file: dest, code: 'plugin_recovery_pending' }
    })
  )
}

/**
 * Settles an interrupted install. New or old package whole: drop the note. A half copy: put the old package back.
 * Other files: `auto` stops, `manual` backs both up and returns the backup folders.
 */
async function recoverInterruptedInstall(projectDir: string, dest: string, retry: RetryPolicy, mode: PluginInstallMode): Promise<string[]> {
  const work = workDir(projectDir)
  let entries: string[]
  try {
    entries = await fs.promises.readdir(work)
  } catch {
    return []
  }
  const kept: string[] = []
  for (const name of entries) {
    if (!name.startsWith('bridge-pending-') || !name.endsWith('.json')) continue
    const mark = path.join(work, name)
    const stamp = name.slice('bridge-pending-'.length, -'.json'.length)
    const stage = stageDirOf(dest, stamp)
    const settled = async (): Promise<void> => {
      await removeTree(stage)
      await removeWithRetry(mark, { attempts: 3, delayMs: retry.delayMs })
    }
    const note = await readPendingInstall(mark, work, stamp)
    if (note === null) {
      await settled()
      continue
    }
    const saved = path.join(work, note.moved)
    const temporary = note.moved.startsWith('bridge-old-')
    const savedThere = await present(saved)
    const savedDigests = savedThere ? await digestsOfPackage(saved) : null
    const savedPrint = savedDigests === null ? null : fingerprintOfDigests(savedDigests)
    const oldPrint = note.oldFingerprint !== undefined ? note.oldFingerprint : savedPrint
    const savedWhole = savedPrint !== null && savedPrint === oldPrint
    const targetFiles = note.target === null ? null : new Map(Object.entries(note.target.files))

    const activeThere = await present(dest)
    if (activeThere) {
      const activeDigests = await digestsOfPackage(dest)
      const activePrint = activeDigests === null ? null : fingerprintOfDigests(activeDigests)
      if (activePrint !== null && targetFiles !== null && activePrint === fingerprintOfDigests(targetFiles)) {
        if (temporary) await removeTree(saved).catch(() => undefined)
        await settled()
        continue
      }
      if (activePrint !== null && activePrint === oldPrint) {
        if (savedThere) await removeTree(saved).catch(() => undefined)
        await settled()
        continue
      }
      const ofOld = (rel: string, sha: string): boolean => savedDigests?.get(rel === PARKED_PACKAGE_JSON ? 'package.json' : rel) === sha
      const ofNew = (rel: string, sha: string): boolean => targetFiles?.get(rel === PARKED_PACKAGE_JSON ? 'package.json' : rel) === sha
      const files = activeDigests === null ? null : [...activeDigests]
      if (files !== null && savedWhole && files.every(([rel, sha]) => ofOld(rel, sha) || ofNew(rel, sha))) {
        await removeHalfPackage(dest, retry)
        await putOldBack(saved, dest, stage, oldPrint, retry)
        await settled()
        continue
      }
      if (files !== null && !savedThere && files.every(([rel, sha]) => ofNew(rel, sha))) {
        await removeHalfPackage(dest, retry)
        await settled()
        continue
      }
    } else if (!savedThere) {
      await settled()
      continue
    } else if (savedWhole || (savedDigests === null && note.oldFingerprint === null)) {
      await putOldBack(saved, dest, stage, oldPrint, retry)
      await settled()
      continue
    }

    if (mode === 'auto') throw recoveryPending(dest)
    if (activeThere) {
      const aside = `bridge-backup-${Date.now().toString(36)}a`
      await moveWhole(dest, path.join(work, aside), retry)
      kept.push(aside)
    }
    if (savedThere) {
      if (temporary) {
        const named = `bridge-backup-${stamp}`
        await renameWithRetry(saved, path.join(work, named), retry)
        kept.push(named)
      } else kept.push(note.moved)
    }
    await settled()
  }
  return kept
}

async function clearCutOffFirstInstall(dest: string, expected: PluginFileManifest): Promise<void> {
  if (!(await present(path.join(dest, PARKED_PACKAGE_JSON))) || (await present(path.join(dest, 'package.json')))) return
  const digests = await digestsOfPackage(dest)
  if (digests === null) return
  const wanted = new Map(expected.files.map((file) => [file.path, file.sha256]))
  if ([...digests].every(([rel, sha]) => wanted.get(rel === PARKED_PACKAGE_JSON ? 'package.json' : rel) === sha)) await removeTree(dest)
}

async function removeHalfPackage(dest: string, retry: RetryPolicy): Promise<void> {
  await removeWithRetry(path.join(dest, 'package.json'), retry)
  await removeWithRetry(dest, retry)
}

async function putOldBack(saved: string, dest: string, stage: string, fingerprint: string | null, retry: RetryPolicy): Promise<void> {
  const temporary = path.basename(saved).startsWith('bridge-old-')
  if (temporary || fingerprint === null) {
    try {
      await renameWithRetry(saved, dest, retry)
      return
    } catch (e) {
      if (errnoCode(e) !== 'EXDEV' || fingerprint === null) throw e
    }
  }
  await stagePackage(saved, stage, fingerprint)
  await placeStaged(stage, dest, fingerprint, retry)
  if (temporary) await removeTree(saved).catch(() => undefined)
}

async function moveWhole(from: string, to: string, retry: RetryPolicy): Promise<void> {
  try {
    await renameWithRetry(from, to, retry)
    return
  } catch (e) {
    if (errnoCode(e) !== 'EXDEV') throw e
  }
  const print = await fingerprintOfPackage(from)
  if (print === null) throw recoveryPending(from)
  await fs.promises.cp(from, to, { recursive: true })
  if ((await fingerprintOfPackage(to)) !== print) {
    await removeTree(to).catch(() => undefined)
    throw recoveryPending(from)
  }
  await removeHalfPackage(from, retry)
}

/** Symlink, junction or other reparse point at the package folder. Links above it do not count. */
export async function isLinkedPackage(dest: string): Promise<boolean> {
  let stat: fs.Stats
  try {
    stat = await fs.promises.lstat(dest)
  } catch {
    return false
  }
  if (stat.isSymbolicLink()) return true
  try {
    const real = await fs.promises.realpath(dest)
    const standing = path.join(await fs.promises.realpath(path.dirname(dest)), path.basename(dest))
    const same = process.platform === 'win32' ? real.toLowerCase() === standing.toLowerCase() : real === standing
    return !same
  } catch {
    return false
  }
}

async function refuseLinkedPackage(dest: string, what: { en: string; zh: string; ja: string }): Promise<void> {
  if (!(await isLinkedPackage(dest))) return
  throw new AppFailure(
    appError('io', `${what.en}: Packages/${BRIDGE_PACKAGE_NAME} is a link to another folder. Resolve the link by hand first`, {
      messageZh: `${what.zh}：Packages/${BRIDGE_PACKAGE_NAME} 是指向其他文件夹的链接，请先手动处理该链接`,
      messageJa: `${what.ja}：Packages/${BRIDGE_PACKAGE_NAME} は別のフォルダーへのリンクです。先にこのリンクを手動で解消してください`,
      details: { file: dest, reason: 'linked_package' }
    })
  )
}

export async function readBundledPluginVersion(bundledPackageDir: string): Promise<string> {
  const version = await readPackageVersion(bundledPackageDir)
  if (version === null) {
    throw new AppFailure(
      appError('io', `The Unity plugin that comes with the app is missing (${bundledPackageDir}). Reinstall Modelwright`, {
        messageZh: '应用自带的 Unity 插件文件缺失，请重新安装模匠',
        messageJa: 'アプリ同梱の Unity プラグインのファイルが見つかりません。Modelwright を再インストールしてください',
        details: { file: bundledPackageDir }
      })
    )
  }
  return version
}

/** UPM finds embedded packages by package.json, hence the other name while staging. */
const PARKED_PACKAGE_JSON = '.package.json.part~'
const STAGE_PREFIX = '.modelwright-stage-'

function stageDirOf(dest: string, stamp: string): string {
  return path.join(path.dirname(dest), `${STAGE_PREFIX}${stamp}~`)
}

async function stagePackage(from: string, stage: string, fingerprint: string): Promise<void> {
  await removeTree(stage)
  await fs.promises.cp(from, stage, { recursive: true, filter: (src) => path.basename(src) !== 'package.json' || path.dirname(src) !== from })
  await fs.promises.copyFile(path.join(from, 'package.json'), path.join(stage, PARKED_PACKAGE_JSON))
  const digests = await digestsOfPackage(stage)
  const parked = digests?.get(PARKED_PACKAGE_JSON)
  if (digests === null || parked === undefined) throw new Error('the staged copy of the plugin package cannot be read')
  digests.delete(PARKED_PACKAGE_JSON)
  digests.set('package.json', parked)
  if (fingerprintOfDigests(digests) !== fingerprint) throw new Error('the staged copy of the plugin package differs from it')
}

async function placeStaged(stage: string, dest: string, fingerprint: string, retry: RetryPolicy): Promise<void> {
  await renameWithRetry(stage, dest, retry)
  await renameWithRetry(path.join(dest, PARKED_PACKAGE_JSON), path.join(dest, 'package.json'), retry)
  if ((await fingerprintOfPackage(dest)) !== fingerprint) throw new Error('the plugin package in place differs from the one staged')
}

/**
 * Copy to Library/Modelwright/bridge-new-<ts>, move the old package out, rename the new one into place. With Library/
 * on another volume the new copy is staged inside Packages/.
 */
export async function installBridgePlugin(
  projectDir: string,
  bundledPackageDir: string,
  retry: RetryPolicy,
  mode: PluginInstallMode = 'manual',
  shipped: ShippedRegister = SHIPPED_PLUGINS
): Promise<PluginFilesResult> {
  return withPackageLock(projectDir, () => installUnlocked(projectDir, bundledPackageDir, retry, mode, shipped))
}

async function installUnlocked(
  projectDir: string,
  bundledPackageDir: string,
  retry: RetryPolicy,
  mode: PluginInstallMode,
  shipped: ShippedRegister
): Promise<PluginFilesResult> {
  const dest = path.join(projectDir, 'Packages', BRIDGE_PACKAGE_NAME)
  const bundled = await readBundledPluginVersion(bundledPackageDir)
  const expected = await manifestOfPackage(bundledPackageDir)
  if (await isLinkedPackage(dest)) {
    const linked = await readPackageVersion(dest)
    if (linked === bundled) return { action: 'up-to-date', from: linked, to: bundled }
    await refuseLinkedPackage(dest, WHAT_INSTALL)
  }
  const recoveredBackups = await (async () => {
    const kept = await recoverInterruptedInstall(projectDir, dest, retry, mode)
    await clearCutOffFirstInstall(dest, expected)
    return kept
  })().catch((e: unknown) => {
    throw ioFailure(e, WHAT_INSTALL, dest)
  })
  const exists = await pathExists(dest)
  const current = exists ? await readPackageVersion(dest) : null
  const entry = await manifestEntryOf(projectDir)
  const appLine = entry !== null && isAppFileEntry(entry) && (mode === 'manual' || (await isVerifiedAppLine(projectDir, entry, bundledPackageDir, shipped)))
  if (!exists && entry !== null && !appLine) throw pluginKept('external', null, bundled)

  let keep = false
  if (exists) {
    if (current !== null && current !== bundled && compareVersions(current, bundled) > 0) throw pluginKept('newer', current, bundled)
    if (current === bundled) {
      const problems = await checkPackageAgainst(dest, expected)
      if (problems.length === 0) {
        if (mode === 'manual') await removeManifestEntry(projectDir).catch(() => undefined)
        return { action: 'up-to-date', from: current, to: bundled }
      }
      const onlyMissing = problems.every((problem) => problem.kind === 'missing')
      if (!onlyMissing && mode === 'auto') throw pluginKept('customized', current, bundled)
      keep = true
    } else {
      const official = current !== null && isShippedPackage(current, await fingerprintOfPackage(dest), shipped)
      if (!official) {
        // Unity does not load a folder without package.json
        if (mode === 'auto' && (await pathExists(path.join(dest, 'package.json')))) throw pluginKept(current !== null && isShippedVersion(current, shipped) ? 'customized' : 'unverified', current, bundled)
        keep = true
      }
    }
  }

  const work = workDir(projectDir)
  const stamp = Date.now().toString(36)
  const staging = path.join(work, `bridge-new-${stamp}`)
  const trash = path.join(work, keep ? `bridge-backup-${stamp}` : `bridge-old-${stamp}`)
  const pendingMark = path.join(work, `bridge-pending-${stamp}.json`)
  const stage = stageDirOf(dest, stamp)
  const targetPrint = fingerprintOfDigests(new Map(expected.files.map((file) => [file.path, file.sha256])))
  // Packages/ holds the old package whole, or had none
  let oldStandsWhole = true
  let step = work
  try {
    await fs.promises.mkdir(work, { recursive: true })
    step = staging
    await removeTree(staging)
    await fs.promises.cp(bundledPackageDir, staging, { recursive: true })
    if ((await fs.promises.lstat(staging)).isSymbolicLink() || (await fs.promises.lstat(bundledPackageDir)).isSymbolicLink()) {
      throw pluginFilesRefused([{ kind: 'link', path: '.' }], bundledPackageDir)
    }
    const differences = await checkPackageAgainst(staging, expected)
    if (differences.length > 0) throw pluginFilesRefused(differences, bundledPackageDir)

    step = dest
    let movedOld = false
    let copiedOld = false
    let stagedHere = false
    if (exists) {
      const oldFingerprint = await fingerprintOfPackage(dest)
      await writeFileAtomic(
        pendingMark,
        JSON.stringify({ version: 2, moved: path.basename(trash), oldFingerprint, target: { version: bundled, files: Object.fromEntries(expected.files.map((file) => [file.path, file.sha256])) } })
      )
      try {
        await renameWithRetry(dest, trash, retry)
        movedOld = true
        oldStandsWhole = false
      } catch (e) {
        if (errnoCode(e) !== 'EXDEV') throw e
        // Library/ is on another volume: copy the old package out, stage the new one here, then swap
        if (oldFingerprint === null) {
          await fs.promises.cp(dest, trash, { recursive: true }).finally(() => removeTree(trash).catch(() => undefined))
          throw new Error('the old plugin package holds a link and cannot be copied to the other volume')
        }
        await fs.promises.cp(dest, trash, { recursive: true })
        if ((await fingerprintOfPackage(trash)) !== oldFingerprint || (await fingerprintOfPackage(dest)) !== oldFingerprint) {
          await removeTree(trash).catch(() => undefined)
          throw new Error('the copy of the old plugin package differs from it')
        }
        copiedOld = true
        await stagePackage(staging, stage, targetPrint)
        stagedHere = true
        oldStandsWhole = false
        try {
          await removeHalfPackage(dest, retry)
        } catch (removing) {
          await fs.promises
            .cp(trash, dest, { recursive: true, force: false, filter: (src) => path.basename(src) !== 'package.json' || path.dirname(src) !== trash })
            .then(() => fs.promises.copyFile(path.join(trash, 'package.json'), path.join(dest, 'package.json')))
            .catch(() => undefined)
          oldStandsWhole = (await fingerprintOfPackage(dest)) === oldFingerprint
          if (oldStandsWhole && !keep) await removeTree(trash).catch(() => undefined)
          throw removing
        }
      }
    }
    try {
      if (stagedHere) await placeStaged(stage, dest, targetPrint, retry)
      else {
        try {
          await renameWithRetry(staging, dest, retry)
        } catch (e) {
          if (errnoCode(e) !== 'EXDEV') throw e
          await stagePackage(staging, stage, targetPrint)
          await placeStaged(stage, dest, targetPrint, retry)
        }
      }
    } catch (e) {
      if (movedOld) {
        await renameWithRetry(trash, dest, retry)
          .then(() => {
            oldStandsWhole = true
          })
          .catch(() => undefined)
      } else if (copiedOld) {
        const print = await fingerprintOfPackage(trash)
        if (print !== null) {
          await removeTree(dest)
            .then(() => putOldBack(trash, dest, stage, print, retry))
            .then(() => {
              oldStandsWhole = true
            })
            .catch(() => undefined)
        }
      }
      throw e
    }
  } catch (e) {
    await removeTree(staging).catch(() => undefined)
    await removeTree(stage).catch(() => undefined)
    if (oldStandsWhole) await removeWithRetry(pendingMark, { attempts: 3, delayMs: retry.delayMs }).catch(() => undefined)
    throw ioFailure(e, WHAT_INSTALL, step)
  }
  await removeWithRetry(pendingMark, { attempts: 3, delayMs: retry.delayMs }).catch(() => undefined)

  const backup =
    exists && keep
      ? path.relative(projectDir, trash).split(path.sep).join('/')
      : recoveredBackups.length > 0
        ? `Library/Modelwright/${recoveredBackups[0]}`
        : null
  // an embedded package wins over a `file:` line of the same name
  if (entry !== null && (mode === 'manual' || appLine)) await removeManifestEntry(projectDir).catch(() => undefined)
  await cleanWorkDir(projectDir, retry, [path.basename(staging), ...(keep ? [] : [path.basename(trash)])])
  const kept = backup !== null ? { backup } : {}
  return exists ? { action: 'upgraded', from: current, to: bundled, ...kept } : { action: 'installed', from: null, to: bundled, ...kept }
}

/** A package that is neither a released version nor the bundled one is kept as a backup, like on an upgrade. */
export async function uninstallBridgePlugin(
  projectDir: string,
  retry: RetryPolicy = DEFAULT_RETRY,
  bundledPackageDir: string | null = null,
  shipped: ShippedRegister = SHIPPED_PLUGINS
): Promise<PluginFilesResult> {
  return withPackageLock(projectDir, () => uninstallUnlocked(projectDir, retry, bundledPackageDir, shipped))
}

async function isUnchangedPackage(dest: string, version: string | null, bundledPackageDir: string | null, shipped: ShippedRegister): Promise<boolean> {
  try {
    if (version === null) return false
    if (isShippedPackage(version, await fingerprintOfPackage(dest), shipped)) return true
    if (bundledPackageDir === null || version !== (await readBundledPluginVersion(bundledPackageDir))) return false
    return (await checkPackageAgainst(dest, await manifestOfPackage(bundledPackageDir))).every((problem) => problem.kind === 'missing')
  } catch {
    return false
  }
}

async function uninstallUnlocked(projectDir: string, retry: RetryPolicy, bundledPackageDir: string | null, shipped: ShippedRegister): Promise<PluginFilesResult> {
  const dest = path.join(projectDir, 'Packages', BRIDGE_PACKAGE_NAME)
  await refuseLinkedPackage(dest, WHAT_REMOVE)
  await recoverInterruptedInstall(projectDir, dest, retry, 'auto').catch((e: unknown) => {
    throw ioFailure(e, WHAT_REMOVE, dest)
  })
  const removedEntry = await removeManifestEntry(projectDir).catch((e: unknown) => {
    throw ioFailure(e, WHAT_MANIFEST, 'Packages/manifest.json')
  })
  if (!(await pathExists(dest))) {
    return { action: removedEntry ? 'removed' : 'not-installed', from: null, to: null }
  }
  const from = await readPackageVersion(dest)
  const keep = !(await isUnchangedPackage(dest, from, bundledPackageDir, shipped))
  const work = workDir(projectDir)
  const trash = path.join(work, `${keep ? 'bridge-backup' : 'bridge-old'}-${Date.now().toString(36)}`)
  try {
    await fs.promises.mkdir(work, { recursive: true })
    try {
      await renameWithRetry(dest, trash, retry)
    } catch (e) {
      if (errnoCode(e) !== 'EXDEV') throw e
      // Library/ is on another volume
      if (keep) await fs.promises.cp(dest, trash, { recursive: true })
      await removeHalfPackage(dest, retry)
    }
  } catch (e) {
    throw ioFailure(e, WHAT_REMOVE, dest)
  }
  await cleanWorkDir(projectDir, retry, keep ? [] : [path.basename(trash)])
  await fs.promises.rmdir(workDir(projectDir)).catch(() => undefined)
  return { action: 'removed', from, to: null, ...(keep ? { backup: path.relative(projectDir, trash).split(path.sep).join('/') } : {}) }
}

// manifest.json

/** Keeps indentation, BOM and trailing newline. False when `edit` changed nothing. */
async function editManifest(projectDir: string, edit: (dependencies: Record<string, unknown>) => boolean): Promise<boolean> {
  const file = path.join(projectDir, 'Packages', 'manifest.json')
  const raw = await fs.promises.readFile(file, 'utf8')
  const bom = raw.startsWith('﻿') ? '﻿' : ''
  const text = raw.slice(bom.length)
  const json: unknown = JSON.parse(text)
  if (typeof json !== 'object' || json === null || Array.isArray(json)) {
    throw new AppFailure(appError('io', 'Packages/manifest.json is not valid (not a JSON object)', { messageZh: 'Packages/manifest.json 格式不正确', messageJa: 'Packages/manifest.json の形式が正しくありません' }))
  }
  const root = json as Record<string, unknown>
  const existing = root['dependencies']
  const dependencies: Record<string, unknown> =
    typeof existing === 'object' && existing !== null && !Array.isArray(existing) ? (existing as Record<string, unknown>) : {}
  if (!edit(dependencies)) return false
  root['dependencies'] = dependencies
  const indent = /\n([ \t]+)"/.exec(text)?.[1] ?? '  '
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const out = bom + JSON.stringify(root, null, indent).replace(/\n/g, eol) + eol
  const tmp = `${file}.modelwright-tmp`
  await removeTree(tmp)
  await fs.promises.writeFile(tmp, out, { encoding: 'utf8', flag: 'wx' })
  try {
    await renameWithRetry(tmp, file)
  } catch (e) {
    await fs.promises.rm(tmp, { force: true }).catch(() => undefined)
    throw e
  }
  return true
}

/** The caller holds the package lock. False when there is no line of the plugin. */
async function removeManifestEntry(projectDir: string): Promise<boolean> {
  const text = await readTextIfExists(path.join(projectDir, 'Packages', 'manifest.json'))
  if (text === null || !text.includes(`"${BRIDGE_PACKAGE_NAME}"`)) return false
  return editManifest(projectDir, (deps) => {
    if (!(BRIDGE_PACKAGE_NAME in deps)) return false
    delete deps[BRIDGE_PACKAGE_NAME]
    return true
  })
}

/** Unity resolves the line at its next start or focus (packages.unity.com, packages.unity.cn for China builds). */
export async function addGltfastToManifest(projectDir: string, version: string): Promise<void> {
  return withPackageLock(projectDir, () => addGltfastUnlocked(projectDir, version))
}

async function addGltfastUnlocked(projectDir: string, version: string): Promise<void> {
  try {
    await editManifest(projectDir, (deps) => {
      const present = deps[GLTFAST_PACKAGE]
      if (typeof present === 'string' && present.length > 0) return false
      deps[GLTFAST_PACKAGE] = version
      return true
    })
  } catch (e) {
    throw ioFailure(e, WHAT_MANIFEST, 'Packages/manifest.json')
  }
}
