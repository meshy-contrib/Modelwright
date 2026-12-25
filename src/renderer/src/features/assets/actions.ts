// Library operations with their toasts. A bulk change is one `library:update` per asset.

import type { AssetId, FolderId } from '@shared/common'
import type { Asset, AssetCategory, AssetPatch, Folder, TrashEntry } from '@shared/domain/asset'
import type { Job } from '@shared/domain/job'
import { isJobSettled } from '@shared/domain/job'
import { LIBRARY_ASSET_IDS_MAX } from '@shared/ipc/limits'
import { startDemoImport, useDemoImport } from '@/features/home/gallery/demoImport'
import { announceJobCreated } from '@/features/queue'
import { translate } from '@/i18n'
import { invoke, pathForFile } from '@/ipc/client'
import { chunks } from '@/lib/chunks'
import { userFailure } from '@/lib/errors'
import { presentError } from '@/lib/present-error'
import { assetQuery, openQueue, useJobsStore, useLibraryStore } from '@/stores'
import { toast } from '@/ui'
import { MAX_PAGE_SIZE, NAME_MAX_LENGTH, TAGS_MAX, isModelFile, mergeTags, nameFromFile } from './model'

const t = (key: string, options?: Record<string, unknown>): string => translate(`assets:${key}`, options)

const BULK_CONCURRENCY = 8
const ID_BATCH = LIBRARY_ASSET_IDS_MAX

interface BulkOutcome {
  done: number
  failed: number
  error: unknown
}

async function forEachAsset(assets: readonly Asset[], run: (asset: Asset) => Promise<unknown>): Promise<BulkOutcome> {
  const outcome: BulkOutcome = { done: 0, failed: 0, error: null }
  let next = 0
  const worker = async (): Promise<void> => {
    for (;;) {
      const asset = assets[next++]
      if (asset === undefined) return
      try {
        await run(asset)
        outcome.done++
      } catch (thrown) {
        outcome.failed++
        outcome.error ??= thrown
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(BULK_CONCURRENCY, assets.length) }, worker))
  return outcome
}

function report(outcome: BulkOutcome, successKey: string | null, failureKey: string, values: Record<string, unknown> = {}): void {
  if (outcome.done > 0 && successKey !== null) {
    toast.success(t(successKey, { count: outcome.done, ...values }), {
      description: outcome.failed > 0 ? t('toast.partial', { failed: outcome.failed }) : undefined
    })
  }
  if (outcome.failed > 0) presentError(outcome.error, { title: t(failureKey) })
}

export interface MoveOutcome {
  moved: AssetId[]
  calls: number
  error: unknown
}

/** null = 未归类. Stops at the first failure, earlier batches stay moved. */
export async function moveToFolderInBatches(assetIds: readonly AssetId[], folderId: FolderId | null): Promise<MoveOutcome> {
  const outcome: MoveOutcome = { moved: [], calls: 0, error: null }
  for (const batch of chunks(assetIds, ID_BATCH)) {
    try {
      const { moved } = await useLibraryStore.getState().moveToFolder(batch, folderId)
      outcome.moved.push(...moved)
      outcome.calls++
    } catch (thrown) {
      outcome.error = thrown
      break
    }
  }
  return outcome
}

/** Removes the new folder again when no asset could be moved into it. */
export async function createFolderWith(name: string, assets: readonly Asset[]): Promise<Folder | null> {
  let created: Folder
  try {
    created = await useLibraryStore.getState().createFolder({ name })
  } catch (thrown) {
    presentError(thrown, { title: t('folders.failed.create') })
    return null
  }
  const shownName = created.name ?? name
  if (assets.length === 0) {
    toast.success(t('folders.toast.created', { name: shownName }))
    return created
  }
  const outcome = await moveToFolderInBatches(
    assets.map((asset) => asset.id),
    created.id
  )
  if (outcome.error === null) {
    toast.success(t('folders.toast.created', { name: shownName }))
    return created
  }
  if (outcome.calls === 0) {
    await useLibraryStore
      .getState()
      .deleteFolder(created.id)
      .catch(() => undefined)
    presentError(outcome.error, { title: t('folders.failed.create') })
    return null
  }
  toast.success(t('folders.toast.moved', { count: outcome.moved.length, name: shownName }))
  presentError(outcome.error, { title: t('folders.failed.move') })
  return created
}

function updateAsset(asset: Asset, patch: AssetPatch): Promise<unknown> {
  return useLibraryStore.getState().updateAsset(asset.id, patch)
}

export async function setFavourite(assets: readonly Asset[], favourite: boolean): Promise<void> {
  const targets = assets.filter((asset) => asset.favourite !== favourite)
  if (targets.length === 0) return
  const outcome = await forEachAsset(targets, (asset) => updateAsset(asset, { favourite }))
  report(outcome, assets.length > 1 ? (favourite ? 'toast.favourited' : 'toast.unfavourited') : null, 'failed.favourite')
}

export async function setCategory(assets: readonly Asset[], category: AssetCategory): Promise<void> {
  const targets = assets.filter((asset) => asset.category !== category)
  if (targets.length === 0) return
  const outcome = await forEachAsset(targets, (asset) => updateAsset(asset, { category }))
  report(outcome, 'toast.categoryChanged', 'failed.category', { category: translate(`common:category.${category}`) })
}

export async function addTags(assets: readonly Asset[], tags: readonly string[]): Promise<boolean> {
  const outcome = await forEachAsset(assets, async (asset) => {
    const merged = mergeTags(asset.tags, tags)
    if (merged.length > TAGS_MAX) throw userFailure(t('tagsDialog.tooMany'))
    if (merged.length === asset.tags.length) return
    await updateAsset(asset, { tags: merged })
  })
  report(outcome, 'toast.tagsAdded', 'failed.tags')
  return outcome.failed === 0
}

export async function restoreAssets(ids: readonly AssetId[]): Promise<boolean> {
  // the selection can empty while its menu is open
  if (ids.length === 0) return true
  try {
    for (const batch of chunks(ids, ID_BATCH)) await useLibraryStore.getState().restoreAssets(batch)
    toast.success(t('toast.restored', { count: ids.length }))
    return true
  } catch (thrown) {
    presentError(thrown, { title: t('failed.restore') })
    return false
  }
}

/** Rejects on failure to keep the confirm dialog open. */
export async function trashAssets(assets: readonly Asset[]): Promise<void> {
  const ids = assets.map((asset) => asset.id)
  try {
    for (const batch of chunks(ids, ID_BATCH)) await useLibraryStore.getState().deleteAssets(batch, false)
  } catch (thrown) {
    presentError(thrown, { title: t('failed.trash') })
    throw thrown
  }
  toast.success(t('toast.trashed', { count: ids.length }), {
    description: ids.length === 1 ? assets[0]?.name : undefined,
    action: { label: t('toast.undo'), onClick: () => void restoreAssets(ids) }
  })
}

/** Matched by `deletedAt`: assets restored or trashed again since the question are skipped. */
export async function deleteAssetsForever(assets: readonly Asset[]): Promise<AssetId[]> {
  const entries = assets.flatMap((asset): TrashEntry[] => (asset.deletedAt === null ? [] : [{ assetId: asset.id, deletedAt: asset.deletedAt }]))
  const deleted: AssetId[] = []
  try {
    for (const batch of chunks(entries, ID_BATCH)) deleted.push(...(await useLibraryStore.getState().deleteFromTrash(batch)))
  } catch (thrown) {
    presentError(thrown, { title: t('failed.delete') })
    throw thrown
  }
  const kept = assets.length - deleted.length
  const only = deleted.length === 1 ? assets.find((asset) => asset.id === deleted[0]) : undefined
  if (deleted.length === 0) toast.warning(t('toast.notDeleted', { count: kept }))
  else toast.success(t('toast.deleted', { count: deleted.length }), { description: kept > 0 ? t('toast.notDeleted', { count: kept }) : only?.name })
  return deleted
}

function announceQueued(jobs: readonly Job[], manyKey: string): void {
  const [only] = jobs
  if (jobs.length === 1 && only !== undefined) announceJobCreated(only)
  else if (jobs.length > 1) {
    toast.success(t(manyKey, { count: jobs.length }), { action: { label: t('toast.viewQueue'), onClick: () => openQueue() } })
  }
}

const nameKey = (name: string): string => name.trim().toLowerCase()

const NAME_LOOKUP_PAGES = 5

/** The text search in main also matches prompts and tags, the caller compares names. */
async function namesLike(base: string): Promise<Set<string>> {
  const taken = new Set<string>()
  for (const job of Object.values(useJobsStore.getState().jobs)) {
    if (job.request.kind === 'import' && !isJobSettled(job.status)) taken.add(nameKey(job.request.naming.name))
  }
  try {
    for (let page = 0; page < NAME_LOOKUP_PAGES; page++) {
      const answer = await invoke('library:query', assetQuery({ text: base, sort: 'name_asc', limit: MAX_PAGE_SIZE, offset: page * MAX_PAGE_SIZE }))
      for (const asset of answer.items) taken.add(nameKey(asset.name))
      if ((page + 1) * MAX_PAGE_SIZE >= answer.total) break
    }
  } catch {
    // keep the names found so far
  }
  return taken
}

function freeName(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(nameKey(base))) return base
  for (let n = 2; ; n++) {
    const suffix = ` (${n})`
    const candidate = `${base.slice(0, NAME_MAX_LENGTH - suffix.length).trimEnd()}${suffix}`
    if (!taken.has(nameKey(candidate))) return candidate
  }
}

/** Materials, buffers and pictures. Main reads them from next to the model. */
const SIDE_FILE = /\.(mtl|bin|png|jpe?g|webp|bmp|gif|tga|tiff?|dds|ktx2|exr|hdr|psd|avif)$/i

/** How Chromium hands over a dropped folder. */
const isFolder = (file: File): boolean => file.type === '' && file.size === 0

/** Taken names are numbered like Explorer copies: `cube (2)`. `hint` = the formats taken where the files were dropped. */
export async function importModelFiles(files: readonly File[], options: { folderId?: FolderId | null; hint?: string } = {}): Promise<Job[]> {
  const accepted = files.filter((file) => isModelFile(file.name))
  const rejected = files.filter((file) => !isModelFile(file.name) && !(accepted.length > 0 && (isFolder(file) || SIDE_FILE.test(file.name))))
  if (rejected.length > 0) {
    const names = rejected
      .slice(0, 3)
      .map((file) => file.name)
      .join(t('listSeparator'))
    toast.warning(t('import.unsupported', { names: rejected.length > 3 ? `${names}${t('listSeparator')}…` : names }), {
      description: rejected.every(isFolder) ? t('import.folderHint') : (options.hint ?? t('import.unsupportedHint'))
    })
  }
  const jobs: Job[] = []
  let failure: unknown = null
  let unreadable = 0
  const given = new Set<string>()
  for (const file of accepted) {
    const filePath = pathForFile(file)
    if (filePath === '') {
      unreadable++
      continue
    }
    const base = nameFromFile(file.name)
    const taken = await namesLike(base)
    for (const name of given) taken.add(name)
    const name = freeName(base, taken)
    given.add(nameKey(name))
    try {
      const { job } = await invoke('jobs:create', {
        request: {
          kind: 'import',
          filePath,
          naming: { name, slug: null, category: null, tags: [], folderId: options.folderId },
          assetType: null,
          postprocess: null
        }
      })
      jobs.push(job)
    } catch (thrown) {
      failure ??= thrown
    }
  }
  announceQueued(jobs, 'toast.importQueued')
  if (unreadable > 0) toast.error(t('failed.import'), { description: t('import.noPath') })
  if (failure !== null) presentError(failure, { title: t('failed.import') })
  return jobs
}

export async function importDemoModels(): Promise<void> {
  await startDemoImport()
  const { jobIds, error } = useDemoImport.getState()
  if (jobIds.length > 0) {
    toast.success(t('toast.demoQueued', { count: jobIds.length }), { action: { label: t('toast.viewQueue'), onClick: () => openQueue() } })
  }
  if (error !== null) presentError(error, { title: t('failed.demo') })
}
