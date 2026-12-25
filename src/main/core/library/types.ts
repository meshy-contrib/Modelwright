// Below the library root: `assets/<assetId>/<versionId>/…` (fixed names: VERSION_FILES), `inputs/<imageId>.<ext>`.
// `beginVersion` hands out a version directory, the producer fills it, `commitVersion` registers it.

import type { AssetId, BatchId, FolderId, ImageId, JobId, LocalizedText, VersionId } from '@shared/common'
import type { Asset, AssetCategory, AssetDetail, AssetFileRole, AssetFlags, AssetKind, AssetOrigin, AssetPage, AssetPatch, AssetQuery, AssetVersion, Folder, FolderList, FolderPatch, LibraryChangeReason, LibraryFacets, MeshStats, QualityReport, RigSkipped, TrashEntry, VersionOp, VersionProvenance, VersionRecipe } from '@shared/domain/asset'
import type { ImageMime, ImageOrigin, ImagePrepSummary, InputImage, InputImageKind } from '@shared/domain/image'
import type { PipelineManifest } from '@shared/domain/postprocess'
import type { PartsPlan } from '@shared/domain/parts'
import type { MotionsFile } from '@shared/motion/recipe'
import type { AcceptanceReport } from '@shared/domain/preflight'
import type { AssetTypeId, PresetSelection, ResolvedPreset } from '@shared/domain/preset'
import type { Model3dProviderId, PostOp, TaskHandle } from '@shared/domain/provider'
import type { LibraryLocationQuestion } from '@shared/domain/settings'
import type { AvailableSlug, ExportRequest, ExportResult, StoreImageRequest, ThumbnailRequest } from '@shared/ipc/contract'
import type { AdoptTaskResultInput, TaskResultAdoption } from './images'

export interface StagedVersion {
  assetId: AssetId
  versionId: VersionId
  newAsset: boolean
  dir: string
}

export interface NewAssetFields {
  name: string
  /** ASCII PascalCase, numbered when taken ("Rock01"). */
  slug: string
  category: AssetCategory
  assetType: AssetTypeId | null
  tags: string[]
  origin: AssetOrigin
  provider: Model3dProviderId | null
  prompt: string | null
  batchId: BatchId | null
  /** null = the inbox, absent = by `part-of:` tag (`folderForNewAsset`). */
  folderId?: FolderId | null
}

export interface StagedFile {
  role: Exclude<AssetFileRole, 'thumbnail' | 'turntable'>
  /** Relative to the staged directory, forward slashes. */
  name: string
  label: string | null
}

export interface CommitVersionInput {
  staged: StagedVersion
  asset: NewAssetFields | null
  parentId: VersionId | null
  op: VersionOp
  jobId: JobId | null
  provenance: VersionProvenance | null
  recipe: VersionRecipe
  prompt: string | null
  inputImageIds: ImageId[]
  preset: { selection: PresetSelection; resolved: ResolvedPreset } | null
  /** One `model` entry. Formats, sizes and hashes are read from disk. */
  files: StagedFile[]
  kind: AssetKind
  flags: AssetFlags
  stats: MeshStats | null
  quality: QualityReport | null
  pipeline: PipelineManifest | null
  rigSkipped?: RigSkipped | null
  makeCurrent: boolean
  /** Compare-and-set inside the commit transaction. */
  currentVersionAtCommit?: VersionId | null
  sourceFilesAtCommit?: {
    versionId: VersionId
    files: Array<{ path: string; role: 'model' | 'motion' | 'animation'; sha256: string }>
  }
}

export interface Library {
  readonly root: string
  abs(relPath: string): string
  rel(absPath: string): string | null

  // queries
  query(query: AssetQuery): AssetPage
  getAsset(assetId: AssetId): Asset | null
  getDetail(assetId: AssetId): AssetDetail
  getVersion(versionId: VersionId): AssetVersion | null
  resolveVersions(versionIds: VersionId[]): Array<{ asset: Asset; version: AssetVersion }>
  facets(): LibraryFacets
  /** Names `commitVersion` would give `wishes`, in order. `ahead` = names of running tasks, served first. */
  availableSlugs(wishes: readonly string[], ahead?: readonly string[]): AvailableSlug[]
  /**
   * Handle of this version's own task, null = upload the model file.
   * Expired handles are returned for animation only, which takes no upload.
   */
  findChainHandle(versionId: VersionId, provider: Model3dProviderId, op: PostOp): TaskHandle | null

  // versions
  /** null = new asset */
  beginVersion(assetId: AssetId | null): Promise<StagedVersion>
  commitVersion(input: CommitVersionInput): Promise<AssetVersion>
  abortVersion(staged: StagedVersion): Promise<void>
  /** Results that arrive after the commit. Omitted fields stay unchanged. */
  setAnalysis(
    versionId: VersionId,
    analysis: {
      stats?: MeshStats | null
      quality?: QualityReport | null
      acceptance?: AcceptanceReport | null
      rigSkipped?: RigSkipped | null
      texturesSeen?: number
    }
  ): Promise<AssetVersion>
  clearHandle(versionId: VersionId): Promise<void>
  setCurrentVersion(assetId: AssetId, versionId: VersionId): Promise<AssetDetail>
  labelVersion(versionId: VersionId, label: string | null): Promise<AssetDetail>
  attachFiles(versionId: VersionId, inputs: ReadonlyArray<{ sourcePath: string; role: AssetFileRole; label: string | null }>): Promise<AssetDetail>
  detachFile(versionId: VersionId, filePath: string): Promise<AssetDetail>
  /** An empty file removes the stored one. */
  setMotions(versionId: VersionId, file: MotionsFile, options?: SetMotionsOptions): Promise<AssetDetail>
  readMotions(versionId: VersionId): Promise<MotionsFile | null>
  /** With the hash of its bytes. `recordedSha256` is set when the file on disk differs from the recorded one. */
  readMotionsSnapshot(versionId: VersionId): Promise<{ file: MotionsFile | null; sha256: string | null; recordedSha256?: string }>
  setPartsPlan(plan: PartsPlan): Promise<PartsPlan>
  readPartsPlan(assetId: AssetId): Promise<PartsPlan | null>
  deletePartsPlan(assetId: AssetId): Promise<void>
  /** Throws `validation` for the only version of an asset. */
  deleteVersion(versionId: VersionId): Promise<AssetDetail>

  // assets
  updateAsset(assetId: AssetId, patch: AssetPatch): Promise<AssetDetail>
  /** false = app trash, files stay. true = rows and files. */
  deleteAssets(assetIds: AssetId[], permanent: boolean): Promise<void>
  /** Deletes assets still in the trash under the given `deletedAt`. Returns the deleted ones. */
  deleteFromTrash(entries: readonly TrashEntry[]): Promise<{ deleted: AssetId[] }>
  restoreAssets(assetIds: AssetId[]): Promise<void>

  // folders (database rows)
  listFolders(): FolderList
  getFolder(folderId: FolderId): Folder | null
  createFolder(input: { name: string; coverImageId?: ImageId | null }): Promise<Folder>
  updateFolder(folderId: FolderId, patch: FolderPatch): Promise<Folder>
  deleteFolder(folderId: FolderId): Promise<void>
  moveToFolder(assetIds: AssetId[], folderId: FolderId | null): Promise<{ moved: AssetId[] }>
  reorderFolders(folderIds: FolderId[]): Promise<void>
  deliveryChanged(assetId: AssetId): void

  // thumbnails
  setThumbnail(versionId: VersionId, thumbnail: Uint8Array, turntable: Uint8Array | null): Promise<void>
  thumbnailFailed(versionId: VersionId, message: string): Promise<void>
  /** `wantFacts`: no statistics yet and the model is not GLB. */
  onThumbnailNeeded(listener: (request: ThumbnailRequest) => void): () => void
  /** null = all versions without a thumbnail, failed ones too. Returns the number queued. */
  requestThumbnails(versionIds: VersionId[] | null): number
  awaitThumbnail(versionId: VersionId, timeoutMs: number, signal?: AbortSignal): Promise<'stored' | 'failed' | 'timeout'>

  // images
  storeImage(request: StoreImageRequest): Promise<InputImage>
  adoptImageFile(input: {
    kind: InputImageKind
    path: string
    mime: ImageMime
    origin: ImageOrigin
    prep: ImagePrepSummary | null
  }): Promise<InputImage>
  adoptTaskResult(input: AdoptTaskResultInput): Promise<TaskResultAdoption>
  taskResults(requestId: string): InputImage[]
  getImage(imageId: ImageId): InputImage | null
  getImages(ids: ImageId[]): InputImage[]
  listImages(kind: InputImageKind | null, offset: number, limit: number): { images: InputImage[]; total: number }
  /** Images used by a version (trash included) or an unfinished job are kept. */
  deleteImages(ids: ImageId[]): Promise<{ deleted: ImageId[]; kept: ImageId[] }>

  // export / maintenance
  export(request: ExportRequest): Promise<ExportResult>
  /** File written by an export of this session, or its folder. Expects a real path. */
  wasExported(realPath: string): boolean
  /** `switch` adopts a folder that already holds the library. Fails while jobs run. */
  relocate(path: string, mode: 'move' | 'switch'): Promise<void>
  locationQuestion(): Promise<LibraryLocationQuestion | null>
  sweepOrphans(): Promise<void>
  /** `versionIds` is empty for asset-level changes. Returns an unsubscribe function. */
  onChanged(listener: (change: { assetIds: AssetId[]; versionIds: VersionId[]; reason: LibraryChangeReason }) => void): () => void
  onNotice(listener: (notice: { level: 'info' | 'warn' | 'error'; message: LocalizedText }) => void): () => void
}

/** `expectedSha256`: hash the current file must have, null = none. `backup` keeps the replaced file. */
export interface SetMotionsOptions {
  expectedSha256?: string | null
  backup?: boolean
}
