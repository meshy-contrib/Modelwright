import { mkdirSync, statSync } from 'node:fs'
import path from 'node:path'
import type { AssetId, VersionId } from '@shared/common'
import type { LibraryChangeReason } from '@shared/domain/asset'
import type { AppSettings } from '@shared/domain/settings'
import { samePath } from '@main/pathInside'
import type { LibraryChange, LibraryContext, LibraryDeps, LibraryIo, LibraryNotice } from './context'
import { createEmitter, createWriteGate } from './context'
import { relocating, settingsUnread } from './errors'
import { createExporter } from './export'
import { createFolderStore } from './folders'
import { freeBytesOf, plainCopy } from './fsx'
import { createImageStore } from './images'
import { createJournal, rootIdentityOf } from './journal'
import { locationQuestion } from './location'
import { relativeInside, resolveInside } from './paths'
import { createRelocator } from './relocate'
import type { Relocator } from './relocate'
import { migrateLibrary } from './schema'
import { createAssetStore } from './store'
import { createThumbnails } from './thumbnails'
import type { Library } from './types'

export type { LibraryDeps, LibraryIo } from './context'
export { meshStatsFromRendererFacts } from './facts'
export { ioFailure } from './errors'
export { slugsOnTheWay } from './slug'
export { planPostprocess } from './postprocess-plan'
export type { PostprocessPlanDeps } from './postprocess-plan'

/** An unreachable root (unplugged drive) is logged and the app still starts. */
export function createLibrary(deps: LibraryDeps): Library {
  const log = deps.log.child('library')
  migrateLibrary(deps.db)

  // settings unreadable at start: the root is a stand-in until they can be read
  const provisional = (): boolean => deps.settings.provisional?.() === true
  let root = path.resolve(deps.settings.get().libraryRoot)
  const ensureLayout = (): void => {
    if (provisional()) return
    try {
      mkdirSync(path.join(root, 'assets'), { recursive: true })
      mkdirSync(path.join(root, 'inputs'), { recursive: true })
    } catch (error) {
      log.warn('The library folder is not available', error)
    }
  }
  ensureLayout()

  const changes = createEmitter<LibraryChange>(log, 'onChanged')
  const notices = createEmitter<LibraryNotice>(log, 'onNotice')
  const io: LibraryIo = { copyFile: deps.io?.copyFile ?? plainCopy, freeBytes: deps.io?.freeBytes ?? freeBytesOf }
  let relocator: Relocator | null = null
  const nowIso = (): string => new Date(deps.clock.now()).toISOString()

  const ctx: LibraryContext = {
    deps,
    db: deps.db,
    log,
    clock: deps.clock,
    ids: deps.ids,
    io,
    journal: createJournal(deps.db, nowIso, () => rootIdentityOf(root)),
    root: () => root,
    abs: (relPath) => resolveInside(root, relPath),
    rel: (absPath) => relativeInside(root, absPath),
    nowIso,
    changed(assetIds: AssetId[], versionIds: VersionId[], reason: LibraryChangeReason) {
      changes.emit({ assetIds, versionIds, reason })
    },
    notice: (notice) => notices.emit(notice),
    assertWritable() {
      if (relocator?.running()) throw relocating()
      if (provisional()) throw settingsUnread()
    }
  }

  const thumbnails = createThumbnails(ctx)
  const folders = createFolderStore(ctx)
  const store = createAssetStore(ctx, thumbnails, folders)
  const images = createImageStore(ctx)
  const exporter = createExporter(ctx, store)
  const gate = createWriteGate()
  relocator = createRelocator(ctx, {
    stagedCount: store.stagedCount,
    idle: gate.idle,
    setRoot(next) {
      root = next
      ensureLayout()
    }
  })
  const relocation = relocator

  let sweepHeld = false
  const runHeldSweep = (): void => {
    if (!sweepHeld || provisional()) return
    sweepHeld = false
    void gate
      .run(ctx.assertWritable, () => store.sweepOrphans())
      .catch((error: unknown) => log.warn('The start-up clean-up failed', error))
  }

  /** Switches to the user's root once the settings can be read. */
  const follow = (next: AppSettings): void => {
    const wanted = path.resolve(next.libraryRoot)
    if (relocation.running() || samePath(wanted, root)) {
      runHeldSweep()
      return
    }
    const before = root
    root = wanted
    ensureLayout()
    let reachable = false
    try {
      reachable = statSync(path.join(root, 'assets')).isDirectory()
    } catch {
      // logged below
    }
    log.info('Library folder changed once the settings were readable', { from: before, to: root, reachable })
    ctx.changed([], [], 'relocated')
    runHeldSweep()
  }
  deps.settings.onChanged?.((next) => follow(next))

  const settle = async (): Promise<void> => {
    if (!provisional()) return
    if ((await deps.settings.adopt?.()) === true) follow(deps.settings.get())
  }
  const whenSettled = <T>(operation: () => Promise<T>): Promise<T> => {
    if (!provisional()) {
      if (sweepHeld) runHeldSweep()
      return operation()
    }
    return settle().then(operation)
  }
  const writing = <T>(operation: () => Promise<T>): Promise<T> => whenSettled(() => gate.run(ctx.assertWritable, operation))
  const relocate = (target: string, mode: 'move' | 'switch'): Promise<void> =>
    whenSettled(() => {
      if (provisional()) return Promise.reject(settingsUnread())
      return relocation.relocate(target, mode)
    })
  const sweepOrphans = (): Promise<void> =>
    whenSettled(() => {
      if (provisional()) {
        sweepHeld = true
        log.info('Start-up clean-up postponed, settings file not readable')
        return Promise.resolve()
      }
      return gate.run(ctx.assertWritable, () => store.sweepOrphans())
    })

  return {
    get root() {
      return root
    },
    abs: ctx.abs,
    rel: ctx.rel,

    query: store.query,
    getAsset: store.getAsset,
    getDetail: store.getDetail,
    getVersion: store.getVersion,
    resolveVersions: store.resolveVersions,
    facets: store.facets,
    availableSlugs: store.availableSlugs,
    findChainHandle: store.findChainHandle,

    beginVersion: (assetId) => writing(() => store.beginVersion(assetId)),
    commitVersion: (input) => writing(() => store.commitVersion(input)),
    abortVersion: (staged) => writing(() => store.abortVersion(staged)),
    setAnalysis: store.setAnalysis,
    clearHandle: store.clearHandle,
    setCurrentVersion: store.setCurrentVersion,
    labelVersion: store.labelVersion,
    attachFiles: (versionId, inputs) => writing(() => store.attachFiles(versionId, inputs)),
    detachFile: (versionId, filePath) => writing(() => store.detachFile(versionId, filePath)),
    setMotions: (versionId, file, options) => writing(() => store.setMotions(versionId, file, options)),
    readMotions: (versionId) => store.readMotions(versionId),
    readMotionsSnapshot: (versionId) => store.readMotionsSnapshot(versionId),
    setPartsPlan: (plan) => writing(() => store.setPartsPlan(plan)),
    readPartsPlan: (assetId) => store.readPartsPlan(assetId),
    deletePartsPlan: (assetId) => writing(() => store.deletePartsPlan(assetId)),
    deleteVersion: (versionId) => writing(() => store.deleteVersion(versionId)),

    updateAsset: store.updateAsset,
    // no files touched, allowed during a relocation
    deleteAssets: (assetIds, permanent) =>
      permanent ? writing(() => store.deleteAssets(assetIds, true)) : store.deleteAssets(assetIds, false),
    deleteFromTrash: (entries) => writing(() => store.deleteFromTrash(entries)),
    restoreAssets: store.restoreAssets,
    // rows only, allowed during a relocation
    listFolders: folders.listFolders,
    getFolder: folders.getFolder,
    createFolder: folders.createFolder,
    updateFolder: folders.updateFolder,
    deleteFolder: folders.deleteFolder,
    moveToFolder: folders.moveToFolder,
    reorderFolders: folders.reorderFolders,
    deliveryChanged: store.deliveryChanged,

    setThumbnail: (versionId, thumbnail, turntable) => writing(() => thumbnails.set(versionId, thumbnail, turntable)),
    thumbnailFailed: thumbnails.failed,
    onThumbnailNeeded: thumbnails.onNeeded,
    requestThumbnails: thumbnails.requestMany,
    awaitThumbnail: thumbnails.wait,

    storeImage: (request) => writing(() => images.storeImage(request)),
    adoptImageFile: (input) => writing(() => images.adoptImageFile(input)),
    adoptTaskResult: (input) => writing(() => images.adoptTaskResult(input)),
    taskResults: images.taskResults,
    getImage: images.getImage,
    getImages: images.getImages,
    listImages: images.listImages,
    deleteImages: (ids) => writing(() => images.deleteImages(ids)),

    export: exporter.export,
    wasExported: exporter.wasExported,
    relocate,
    locationQuestion: () => locationQuestion(ctx, deps.settings.libraryHome?.() ?? null),
    sweepOrphans,
    onChanged: (listener) => changes.on(listener),
    onNotice: (listener) => notices.on(listener)
  }
}
