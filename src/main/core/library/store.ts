//   adding    journal note, files, then one transaction that registers them and erases the note
//   removing  one transaction that deletes the rows and writes a note, then the files

import { mkdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import type { AssetId, FolderId, VersionId } from '@shared/common'
import { errnoCode, isId, pickText } from '@shared/common'
import { canNameSlug, isDeviceName } from '@shared/naming'
import type {
  Asset,
  AssetCategory,
  AssetDetail,
  AssetFile,
  AssetFlags,
  AssetFileFormat,
  AssetFileRole,
  AssetPage,
  AssetPatch,
  AssetQuery,
  AssetSort,
  AssetVersion,
  Grade,
  LibraryFacets,
  MeshStats,
  QualityReport,
  RigSkipped,
  TrashEntry,
  VersionProvenance,
  AssetKind
} from '@shared/domain/asset'
import { ASSET_CATEGORIES, SAMPLE_TAGS, gradeOf, gradeScopeOf, versionDir } from '@shared/domain/asset'
import type { AcceptanceReport } from '@shared/domain/preflight'
import type { Model3dProviderId, PostOp, TaskHandle } from '@shared/domain/provider'
import { handleExpired } from '@shared/domain/retention'
import type { AvailableSlug } from '@shared/ipc/contract'
import type { PartsPlan } from '@shared/domain/parts'
import { MOTIONS_BACKUP_ORIGINAL, MOTIONS_BACKUP_PREVIOUS, MOTIONS_FILE_NAME, parseMotionsFile } from '@shared/motion/recipe'
import type { MotionsFile } from '@shared/motion/recipe'
import type { SqlParam } from '@main/db/types'
import type { LibraryContext } from './context'
import { DELIVERED_EXISTS, createDeliveryCounts } from './deliveries'
import { invalid, io, notFound, versionNotFound } from './errors'
import type { FolderStore } from './folders'
import { isQuadDominant } from './facts'
import { hashFile, isPartFile, listDir, plainCopy, removeEmptyDir, removeFile, removeTree, sha256Hex, statOrNull, walkFiles, writeFileAtomicInExistingDir } from './fsx'
import { journalTarget } from './journal'
import type { JournalTarget } from './journal'
import { MOVE_MARKER, extensionOf, splitRelative } from './paths'
import type { AssetRow, VersionRow } from './rows'
import {
  ASSET_SELECT,
  jsonOrNull,
  parseJson,
  readAssetRow,
  readAssetRows,
  readVersion,
  readVersionRow,
  readVersions,
  readVersionsById,
  toAsset, readFileRows } from './rows'
import { foldSearchTerm, reindexAsset, repairSearchIndex, unindexAsset } from './search'
import { isDerivedSlug, normaliseTags, uniqueSlug } from './slug'
import type { Thumbnails } from './thumbnails'
import type { CommitVersionInput, SetMotionsOptions, StagedVersion } from './types'

const FORMAT_BY_EXTENSION: Record<string, AssetFileFormat> = {
  glb: 'glb',
  gltf: 'gltf',
  fbx: 'fbx',
  obj: 'obj',
  mtl: 'mtl',
  stl: 'stl',
  usdz: 'usdz',
  '3mf': '3mf',
  ply: 'ply',
  png: 'png',
  jpg: 'jpg',
  jpeg: 'jpg',
  webp: 'webp',
  json: 'json',
  zip: 'zip',
  bin: 'bin'
}
const SECONDARY_MODEL_ROLES: ReadonlySet<AssetFileRole> = new Set<AssetFileRole>(['model_source', 'model_export'])
const CATEGORY_IDS: ReadonlySet<string> = new Set(ASSET_CATEGORIES.map((c) => c.id))

const FROM_ASSETS = 'FROM assets a JOIN versions v ON v.id = a.current_version_id'
const ORDER_BY: Record<Exclude<AssetSort, 'name_asc'>, string> = {
  created_desc: 'a.created_at DESC, a.id DESC',
  created_asc: 'a.created_at ASC, a.id ASC',
  updated_desc: 'a.updated_at DESC, a.id DESC',
  // unmeasured versions sort last in both directions
  triangles_asc: 'v.triangles IS NULL, v.triangles ASC, a.id ASC',
  triangles_desc: 'v.triangles IS NULL, v.triangles DESC, a.id ASC',
  // A–D, best first. Ungraded assets sort last in both directions.
  grade_asc: 'v.grade IS NULL, v.grade ASC, a.created_at DESC, a.id DESC',
  grade_desc: 'v.grade IS NULL, v.grade DESC, a.created_at DESC, a.id DESC'
}
const FLAG_FILTERS = ['textured', 'pbr', 'rigged', 'animated', 'lods', 'collider', 'postprocessed', 'quad'] as const satisfies ReadonlyArray<
  keyof AssetQuery & keyof AssetFlags
>
// SQLite has no pinyin collation, ICU has. `numeric`: Rock2 < Rock10
const NAME_COLLATOR = new Intl.Collator(['zh-Hans-CN', 'en'], { numeric: true, sensitivity: 'base' })
const MAX_SEARCH_TERMS = 8
/** SQLite's trigram tokenizer needs three characters. */
const TRIGRAM_MIN = 3
const NAME_MAX = 120
const REPARENT_MEMORY = 2000
const GRADE_LIST = "'A', 'B', 'C', 'D'"
const UNGRADED = `(v.grade IS NULL OR v.grade NOT IN (${GRADE_LIST}))`

/** Cuts to NAME_MAX without splitting a surrogate pair. */
function clipName(text: string): string {
  const trimmed = text.trim()
  if (trimmed.length <= NAME_MAX) return trimmed
  let cut = trimmed.slice(0, NAME_MAX)
  const last = cut.charCodeAt(cut.length - 1)
  if (last >= 0xd800 && last <= 0xdbff) cut = cut.slice(0, -1)
  return cut.trimEnd()
}

function unique<T>(values: readonly T[]): T[] {
  return [...new Set(values)]
}

const SAMPLE_PROVIDER: Model3dProviderId = 'demo'
const SAMPLE_TAG_KEYS: ReadonlySet<string> = new Set(Object.values(SAMPLE_TAGS).map((tag) => tag.toLowerCase()))
const isSampleTag = (tag: string): boolean => SAMPLE_TAG_KEYS.has(tag.trim().toLowerCase())

function isSampleVersion(provenance: VersionProvenance | null, op: AssetVersion['op'], parentSample: boolean): boolean {
  if (provenance !== null) return provenance.provider === SAMPLE_PROVIDER
  return op === 'import' ? false : parentSample
}

/** `hasDeliveries`: the engine module's deliveries table exists. */
function buildWhere(query: AssetQuery, hasDeliveries: boolean): { where: string; params: SqlParam[] } {
  const clauses: string[] = [query.trash === 'only' ? 'a.deleted_at IS NOT NULL' : 'a.deleted_at IS NULL']
  const params: SqlParam[] = []
  if (query.categories !== null) {
    clauses.push('a.category IN (SELECT value FROM json_each(?))')
    params.push(JSON.stringify(query.categories))
  }
  for (const flag of FLAG_FILTERS) {
    const wanted = query[flag]
    if (wanted === null || wanted === undefined) continue
    clauses.push(`v.${flag} = ?`)
    params.push(wanted ? 1 : 0)
  }
  if (query.grades !== null && query.grades !== undefined) {
    const graded = 'v.grade IN (SELECT value FROM json_each(?))'
    clauses.push(query.grades.includes('none') ? `(${graded} OR ${UNGRADED})` : graded)
    params.push(JSON.stringify(query.grades.filter((grade) => grade !== 'none')))
  }
  if (query.origins !== null && query.origins !== undefined) {
    clauses.push('a.origin IN (SELECT value FROM json_each(?))')
    params.push(JSON.stringify(query.origins))
  }
  if (query.delivered !== null && query.delivered !== undefined) {
    if (hasDeliveries) clauses.push(`${query.delivered ? '' : 'NOT '}${DELIVERED_EXISTS}`)
    else if (query.delivered) clauses.push('0')
  }
  if (query.createdAfter !== null && query.createdAfter !== undefined) {
    clauses.push('a.created_at >= ?')
    params.push(new Date(query.createdAfter).toISOString())
  }
  if (query.createdBefore !== null && query.createdBefore !== undefined) {
    clauses.push('a.created_at < ?')
    params.push(new Date(query.createdBefore).toISOString())
  }
  if (query.favourite !== null) {
    clauses.push('a.favourite = ?')
    params.push(query.favourite ? 1 : 0)
  }
  if (query.maxTriangles !== null) {
    clauses.push('v.triangles IS NOT NULL AND v.triangles <= ?')
    params.push(query.maxTriangles)
  }
  if (query.provider !== null) {
    clauses.push('a.provider = ?')
    params.push(query.provider)
  }
  if (query.batchId !== null) {
    clauses.push('a.batch_id = ?')
    params.push(query.batchId)
  }
  if (query.folderId !== null && query.folderId !== undefined) {
    if (query.folderId === 'inbox') clauses.push('a.folder_id IS NULL')
    else {
      clauses.push('a.folder_id = ?')
      params.push(query.folderId)
    }
  }
  const terms = (query.text ?? '')
    .trim()
    .split(/\s+/u)
    .filter((t) => t.length > 0)
    .slice(0, MAX_SEARCH_TERMS)
  if (terms.length > 0) {
    // every term must match, terms shorter than three characters scan the JS-folded text
    const long = terms.filter((t) => [...t].length >= TRIGRAM_MIN)
    if (long.length > 0) {
      clauses.push('a.id IN (SELECT asset_id FROM assets_fts WHERE assets_fts MATCH ?)')
      params.push(long.map((t) => `"${t.replace(/"/g, '""')}"`).join(' AND '))
    }
    const short = terms.filter((t) => [...t].length < TRIGRAM_MIN)
    if (short.length > 0) {
      clauses.push(`a.id IN (SELECT asset_id FROM assets_folded WHERE ${short.map(() => 'instr(text, ?) > 0').join(' AND ')})`)
      for (const term of short) params.push(foldSearchTerm(term))
    }
  }
  return { where: `WHERE ${clauses.join(' AND ')}`, params }
}

export interface AssetStore {
  query(query: AssetQuery): AssetPage
  getAsset(assetId: AssetId): Asset | null
  getDetail(assetId: AssetId): AssetDetail
  getVersion(versionId: VersionId): AssetVersion | null
  resolveVersions(versionIds: VersionId[]): Array<{ asset: Asset; version: AssetVersion }>
  facets(): LibraryFacets
  availableSlugs(wishes: readonly string[], ahead?: readonly string[]): AvailableSlug[]
  findChainHandle(versionId: VersionId, provider: Model3dProviderId, op: PostOp): TaskHandle | null
  beginVersion(assetId: AssetId | null): Promise<StagedVersion>
  commitVersion(input: CommitVersionInput): Promise<AssetVersion>
  abortVersion(staged: StagedVersion): Promise<void>
  setAnalysis(
    versionId: VersionId,
    analysis: { stats?: MeshStats | null; quality?: QualityReport | null; acceptance?: AcceptanceReport | null; rigSkipped?: RigSkipped | null; texturesSeen?: number }
  ): Promise<AssetVersion>
  clearHandle(versionId: VersionId): Promise<void>
  setCurrentVersion(assetId: AssetId, versionId: VersionId): Promise<AssetDetail>
  labelVersion(versionId: VersionId, label: string | null): Promise<AssetDetail>
  /** Registers outside files (e.g. animation clips) with a version. Names are made unique. */
  attachFiles(versionId: VersionId, inputs: ReadonlyArray<{ sourcePath: string; role: AssetFileRole; label: string | null }>): Promise<AssetDetail>
  detachFile(versionId: VersionId, filePath: string): Promise<AssetDetail>
  setMotions(versionId: VersionId, file: MotionsFile, options?: SetMotionsOptions): Promise<AssetDetail>
  readMotions(versionId: VersionId): Promise<MotionsFile | null>
  readMotionsSnapshot(versionId: VersionId): Promise<{ file: MotionsFile | null; sha256: string | null; recordedSha256?: string }>
  setPartsPlan(plan: PartsPlan): Promise<PartsPlan>
  readPartsPlan(assetId: AssetId): Promise<PartsPlan | null>
  deletePartsPlan(assetId: AssetId): Promise<void>
  deleteVersion(versionId: VersionId): Promise<AssetDetail>
  updateAsset(assetId: AssetId, patch: AssetPatch): Promise<AssetDetail>
  deleteAssets(assetIds: AssetId[], permanent: boolean): Promise<void>
  deleteFromTrash(entries: readonly TrashEntry[]): Promise<{ deleted: AssetId[] }>
  restoreAssets(assetIds: AssetId[]): Promise<void>
  deliveryChanged(assetId: AssetId): void
  sweepOrphans(): Promise<void>
  stagedCount(): number
}

export function createAssetStore(ctx: LibraryContext, thumbnails: Thumbnails, folders: FolderStore): AssetStore {
  const { db } = ctx
  const staged = new Map<VersionId, StagedVersion>()
  /** Deleted version → its parent, for versions still in progress. */
  const reparented = new Map<VersionId, VersionId | null>()
  /** Deleted version → was it a sample. */
  const deletedSample = new Map<VersionId, boolean>()

  const deliveries = createDeliveryCounts(db)
  const assetOf = (row: AssetRow): Asset => {
    const count = deliveries.count(row.id)
    return toAsset(row, count, count === 0 ? [] : deliveries.projects(row.id))
  }
  const hasDeliveries = deliveries.available

  const requireVersionRow = (versionId: VersionId): VersionRow => {
    const row = readVersionRow(db, versionId)
    if (!row) throw versionNotFound()
    return row
  }

  const versionTurns = new Map<VersionId, Promise<unknown>>()
  const inVersionTurn = <T>(versionId: VersionId, work: () => Promise<T>): Promise<T> => {
    const previous = versionTurns.get(versionId) ?? Promise.resolve()
    const turn = previous.catch(() => undefined).then(work)
    const settled = turn.catch(() => undefined)
    versionTurns.set(versionId, settled)
    void settled.then(() => {
      if (versionTurns.get(versionId) === settled) versionTurns.delete(versionId)
    })
    return turn
  }
  const motionsPaths = (versionId: VersionId): { assetId: AssetId; dirRel: string; relPath: string; absPath: string } => {
    const row = requireVersionRow(versionId)
    const dirRel = versionDir(row.asset_id, versionId)
    return { assetId: row.asset_id, dirRel, relPath: `${dirRel}/${MOTIONS_FILE_NAME}`, absPath: path.join(ctx.abs(dirRel), MOTIONS_FILE_NAME) }
  }
  const parseMotionsBytes = (bytes: Uint8Array): MotionsFile => {
    let parsed: unknown
    try {
      parsed = JSON.parse(Buffer.from(bytes).toString('utf8'))
    } catch {
      throw invalid('The motion file is damaged. Click “Start a new motion file” in the motion studio.', '动作文件已损坏，请在动作设计台点击「新建动作文件」', 'モーションファイルが破損しています。モーションスタジオで「新しいモーションファイルを作成」をクリックしてください。', { reason: 'motions_damaged' })
    }
    let file: MotionsFile | null
    try {
      file = parseMotionsFile(parsed)
    } catch {
      file = null
    }
    if (file === null) throw invalid('The motion file has the wrong format. Click “Start a new motion file” in the motion studio.', '动作文件格式不正确，请在动作设计台点击「新建动作文件」', 'モーションファイルの形式が正しくありません。モーションスタジオで「新しいモーションファイルを作成」をクリックしてください。', { reason: 'motions_damaged' })
    return file
  }
  /**
   * Registered motions file with the hash of its bytes, null when none is registered. A hash equal to `pending_sha256`
   * is a save that was cut short: the row is updated. Any other difference is reported in `recordedSha256`.
   */
  const readMotionsRaw = async (versionId: VersionId): Promise<{ bytes: Buffer; sha256: string; recordedSha256?: string } | null> => {
    const { assetId, relPath, absPath } = motionsPaths(versionId)
    const registered = readFileRows(db, versionId).find((f) => f.path === relPath)
    if (registered === undefined) return null
    let bytes: Buffer
    try {
      bytes = await readFile(absPath)
    } catch (error) {
      if (errnoCode(error) === 'ENOENT') {
        throw invalid('The motion file of this version is missing. Click “Start a new motion file” in the motion studio.', '该版本的动作文件不存在，请在动作设计台点击「新建动作文件」', 'このバージョンのモーションファイルが見つかりません。モーションスタジオで「新しいモーションファイルを作成」をクリックしてください。', { reason: 'motions_missing' })
      }
      return io('Reading the motions file', () => Promise.reject(error))
    }
    const sha256 = sha256Hex(bytes)
    if (registered.sha256 !== sha256) {
      parseMotionsBytes(bytes)
      if (registered.sha256 !== null && registered.pending_sha256 !== sha256) {
        ctx.log.warn('Motions file differs from its record, record kept', { versionId, row: registered.sha256, file: sha256 })
        return { bytes, sha256, recordedSha256: registered.sha256 }
      }
      db.run('UPDATE files SET bytes = ?, sha256 = ?, pending_sha256 = NULL WHERE version_id = ? AND path = ?', bytes.length, sha256, versionId, relPath)
      ctx.log.warn('Motions file differs from its record, record updated', { versionId, row: registered.sha256, file: sha256 })
      ctx.changed([assetId], [versionId], 'updated')
    }
    return { bytes, sha256 }
  }
  const saveMotions = async (versionId: VersionId, file: MotionsFile, options: SetMotionsOptions): Promise<AssetDetail> => {
    ctx.assertWritable()
    const { assetId, dirRel, relPath, absPath } = motionsPaths(versionId)
    const stillThere = (): boolean => Boolean(db.get('SELECT 1 AS x FROM versions WHERE id = ?', versionId))
    const intoFolder = async (what: string, write: () => Promise<void>): Promise<void> => {
      try {
        await io(what, write)
      } catch (error) {
        if (!stillThere()) throw versionNotFound()
        throw error
      }
    }
    let before: { bytes: Buffer; sha256: string } | null
    try {
      before = await readMotionsRaw(versionId)
    } catch (error) {
      if (options.expectedSha256 !== undefined) throw error
      const bytes = await readFile(absPath).catch(() => null)
      before = bytes === null ? null : { bytes, sha256: sha256Hex(bytes) }
    }
    if (options.expectedSha256 !== undefined && (before?.sha256 ?? null) !== options.expectedSha256) {
      throw invalid(
        'The motions of this version were changed by another operation, so nothing was saved. Open them again before saving.',
        '该版本的动作已被其他操作修改，未保存。请重新打开后再保存。',
        'このバージョンのモーションは別の操作で変更されたため、保存されていません。開き直してから保存してください。',
        { reason: 'motions_changed' }
      )
    }
    if (options.backup === true && before !== null) {
      await intoFolder('Keeping a copy of the motions file', async () => {
        const original = path.join(ctx.abs(dirRel), MOTIONS_BACKUP_ORIGINAL)
        if ((await statOrNull(original)) === null) await writeFileAtomicInExistingDir(original, before.bytes)
        await writeFileAtomicInExistingDir(path.join(ctx.abs(dirRel), MOTIONS_BACKUP_PREVIOUS), before.bytes)
      })
    }
    const empty = file.recipes.length === 0 && (file.imported?.length ?? 0) === 0 && Object.keys(file.mapping.joints).length === 0 && file.mapping.forward === null
    if (empty) {
      await io('Removing the motions file', () => removeFile(absPath))
      try {
        db.run('DELETE FROM files WHERE version_id = ? AND path = ?', versionId, relPath)
      } catch (error) {
        if (before !== null) await writeFileAtomicInExistingDir(absPath, before.bytes).catch((undo: unknown) => ctx.log.warn('Could not restore the motions file', { versionId, error: undo }))
        throw error
      }
    } else {
      const bytes = Buffer.from(JSON.stringify(file, null, 2), 'utf8')
      const sha256 = sha256Hex(bytes)
      // noted before the write, `readMotionsRaw` recognises a save that was cut short
      db.run('UPDATE files SET pending_sha256 = ? WHERE version_id = ? AND path = ?', sha256, versionId, relPath)
      await intoFolder('Writing the motions file', () => writeFileAtomicInExistingDir(absPath, bytes))
      let kept: boolean
      try {
        kept = db.transaction(() => {
          if (!stillThere()) return false
          if (before === null && readFileRows(db, versionId).every((f) => f.path !== relPath)) {
            const seq = (db.get<{ n: number | null }>('SELECT MAX(seq) AS n FROM files WHERE version_id = ?', versionId)?.n ?? -1) + 1
            db.run('INSERT INTO files (version_id, path, seq, role, format, bytes, sha256, label) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', versionId, relPath, seq, 'motion', 'json', bytes.length, sha256, 'motions')
          } else {
            db.run('UPDATE files SET bytes = ?, sha256 = ?, pending_sha256 = NULL WHERE version_id = ? AND path = ?', bytes.length, sha256, versionId, relPath)
          }
          return true
        })
      } catch (error) {
        try {
          if (before !== null) await writeFileAtomicInExistingDir(absPath, before.bytes)
          else await removeFile(absPath)
        } catch (undo) {
          ctx.log.warn('Could not restore the motions file', { versionId, error: undo })
        }
        throw error
      }
      if (!kept) {
        await removeFile(absPath).catch(() => undefined)
        throw versionNotFound()
      }
    }
    if (!stillThere()) throw versionNotFound()
    ctx.changed([assetId], [versionId], 'updated')
    return getDetail(assetId)
  }

  const getDetail = (assetId: AssetId): AssetDetail => {
    const row = readAssetRow(db, assetId)
    if (!row) throw notFound('This asset does not exist or was deleted', '该资产不存在或已被删除', 'このアセットは存在しないか、削除されています')
    return { asset: assetOf(row), versions: readVersions(db, assetId) }
  }

  const slugTaken =
    (exceptId: AssetId | null) =>
    (candidate: string): boolean =>
      db.get(
        'SELECT 1 AS x FROM assets WHERE lower(slug) = lower(?) AND deleted_at IS NULL AND id <> ? LIMIT 1',
        candidate,
        exceptId ?? ''
      ) !== undefined

  const reindex = (assetId: AssetId): void => reindexAsset(db, assetId)

  const sampleTag = (): string => pickText(SAMPLE_TAGS, ctx.deps.settings.get().language)
  /** In front: the tag cap cuts at the end. */
  const withSampleTag = (tags: readonly string[]): string[] => (tags.some(isSampleTag) ? [...tags] : [sampleTag(), ...tags])
  const currentIsSample = (assetId: AssetId): boolean =>
    (db.get<{ sample: number }>('SELECT v.sample AS sample FROM assets a JOIN versions v ON v.id = a.current_version_id WHERE a.id = ?', assetId)?.sample ?? 0) !== 0
  const syncSampleTag = (assetId: AssetId, was: boolean): void => {
    const now = currentIsSample(assetId)
    if (was === now) return
    const tags = parseJson<string[]>(db.get<{ tags: string }>('SELECT tags FROM assets WHERE id = ?', assetId)?.tags, [])
    const next = normaliseTags(now ? withSampleTag(tags) : tags.filter((tag) => !isSampleTag(tag)))
    if (next.length === tags.length && next.every((tag, index) => tag === tags[index])) return
    db.run('UPDATE assets SET tags = ? WHERE id = ?', JSON.stringify(next), assetId)
    reindex(assetId)
  }

  /** `wanted`, else its nearest surviving ancestor. Throws when that belongs to another asset. */
  const survivingParent = (assetId: AssetId, wanted: VersionId): VersionId | null => {
    const seen = new Set<VersionId>()
    let candidate: VersionId | null = wanted
    while (candidate !== null && !seen.has(candidate)) {
      const row: { asset_id: string } | undefined = db.get<{ asset_id: string }>('SELECT asset_id FROM versions WHERE id = ?', candidate)
      if (row) {
        if (row.asset_id !== assetId) throw invalid('The parent version does not belong to this asset', '父版本不属于该资产', '元になるバージョンが、このアセットのものではありません')
        return candidate
      }
      seen.add(candidate)
      candidate = reparented.get(candidate) ?? null
    }
    return null
  }

  const isRegistered = (target: JournalTarget, relPath: string): boolean => {
    switch (target.kind) {
      case 'version':
        return db.get('SELECT 1 AS x FROM versions WHERE id = ?', target.versionId) !== undefined
      case 'asset':
        return db.get('SELECT 1 AS x FROM assets WHERE id = ?', target.assetId) !== undefined
      case 'image':
        return db.get('SELECT 1 AS x FROM images WHERE id = ? OR path = ?', target.imageId, relPath) !== undefined
    }
  }

  /** Rows, then files. `still(id)` is checked inside the delete transaction. Returns the deleted assets. */
  const purge = async (ids: readonly AssetId[], still: (id: AssetId) => boolean): Promise<AssetId[]> => {
    ctx.assertWritable()
    const removedVersions: VersionId[] = []
    const removed = db.transaction(() => {
      const gone: AssetId[] = []
      for (const id of ids) {
        if (!db.get('SELECT 1 AS x FROM assets WHERE id = ?', id) || !still(id)) continue
        for (const v of db.all<{ id: VersionId }>('SELECT id FROM versions WHERE asset_id = ?', id)) removedVersions.push(v.id)
        db.run('DELETE FROM files WHERE version_id IN (SELECT id FROM versions WHERE asset_id = ?)', id)
        db.run('DELETE FROM version_images WHERE version_id IN (SELECT id FROM versions WHERE asset_id = ?)', id)
        db.run('DELETE FROM versions WHERE asset_id = ?', id)
        unindexAsset(db, id)
        db.run('DELETE FROM parts_plans WHERE asset_id = ?', id)
        db.run('DELETE FROM assets WHERE id = ?', id)
        ctx.journal.record(`assets/${id}`, 'remove')
        gone.push(id)
      }
      return gone
    })
    thumbnails.forget(removedVersions)
    for (const id of removed) {
      const lost = [...staged.values()].filter((entry) => entry.assetId === id)
      for (const entry of lost) staged.delete(entry.versionId)
      try {
        await removeTree(ctx.abs(`assets/${id}`))
        for (const entry of lost) ctx.journal.close(versionDir(id, entry.versionId))
        ctx.journal.close(`assets/${id}`)
      } catch (error) {
        for (const entry of lost) ctx.journal.release(versionDir(id, entry.versionId))
        ctx.journal.release(`assets/${id}`)
        ctx.log.warn('Could not remove the files of a deleted asset', { assetId: id, error })
      }
    }
    if (removed.length > 0) ctx.changed(removed, [], 'deleted')
    return removed
  }

  /** Stamps are strictly increasing, one `deleted_at` identifies one trash entry. */
  let lastTrashStamp = ''
  const trashStamp = (): string => {
    let at: string = ctx.nowIso()
    if (at <= lastTrashStamp) at = new Date(Date.parse(lastTrashStamp) + 1).toISOString()
    lastTrashStamp = at
    return at
  }

  const dropEmptyAssetDir = async (assetId: AssetId): Promise<void> => {
    if (db.get('SELECT 1 AS x FROM assets WHERE id = ?', assetId)) return
    for (const entry of staged.values()) if (entry.assetId === assetId) return
    await removeEmptyDir(ctx.abs(`assets/${assetId}`)).catch(() => false)
  }

  const inspectStagedFiles = async (input: CommitVersionInput, dirRel: string, dirAbs: string): Promise<{ files: AssetFile[]; model: AssetFile }> => {
    const seen = new Set<string>()
    const files: AssetFile[] = []
    for (const file of input.files) {
      const segments = splitRelative(file.name)
      if (segments.length === 0) throw invalid('The name of a file to save is empty', '要保存的文件名为空', '保存するファイルの名前が空です')
      const inner = segments.join('/')
      if (seen.has(inner.toLowerCase())) throw invalid(`The file to save is listed twice: ${inner}`, '要保存的文件重复', '保存するファイルが重複しています')
      seen.add(inner.toLowerCase())
      const abs = path.join(dirAbs, ...segments)
      const info = await io('Reading a staged file', () => statOrNull(abs))
      if (!info?.isFile) throw invalid(`The file to save does not exist: ${inner}`, `要保存的文件不存在：${inner}`, `保存するファイルが見つかりません：${inner}`)

      let format = FORMAT_BY_EXTENSION[extensionOf(inner)]
      if (format === undefined) {
        // unknown secondary formats (BLEND, USDC) are kept as opaque files
        if (SECONDARY_MODEL_ROLES.has(file.role)) {
          ctx.log.info('Registering a model file of an unknown format as an opaque file', { file: inner, role: file.role })
        }
        format = 'bin'
      }
      const { bytes, sha256 } = await io('Hashing a staged file', () => hashFile(abs))
      files.push({ role: file.role, format, path: `${dirRel}/${inner}`, bytes, sha256, label: file.label })
    }
    const models = files.filter((f) => f.role === 'model')
    const model = models[0]
    if (model === undefined || models.length > 1) {
      throw invalid(`A version needs exactly one model file (got ${models.length})`, '每个版本必须有且只有一个主模型文件', '1 つのバージョンには、メインモデルファイルがちょうど 1 つ必要です')
    }
    if (model.format !== 'glb' && model.format !== 'fbx' && model.format !== 'obj') {
      throw invalid('The primary model must be GLB, FBX or OBJ', '主模型文件必须是 GLB、FBX 或 OBJ', 'メインモデルファイルは GLB、FBX、OBJ のいずれかにしてください')
    }
    return { files, model }
  }

  const store: AssetStore = {
    // queries

    query(query) {
      const { limit, offset } = query
      const { where, params } = buildWhere(query, hasDeliveries())
      const total = db.get<{ n: number }>(`SELECT COUNT(*) AS n ${FROM_ASSETS} ${where}`, ...params)?.n ?? 0

      let rows: AssetRow[]
      if (query.sort === 'name_asc') {
        const names = db.all<{ id: AssetId; name: string }>(`SELECT a.id, a.name ${FROM_ASSETS} ${where}`, ...params)
        names.sort((x, y) => NAME_COLLATOR.compare(x.name, y.name) || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0))
        const pageIds = names.slice(offset, offset + limit).map((n) => n.id)
        const found = db.all<AssetRow>(`${ASSET_SELECT} WHERE a.id IN (SELECT value FROM json_each(?))`, JSON.stringify(pageIds))
        const byId = new Map(found.map((row) => [row.id, row]))
        rows = pageIds.flatMap((id) => byId.get(id) ?? [])
      } else {
        rows = db.all<AssetRow>(`${ASSET_SELECT} ${where} ORDER BY ${ORDER_BY[query.sort]} LIMIT ? OFFSET ?`, ...params, limit, offset)
      }
      return { items: rows.map(assetOf), total, offset }
    },

    getAsset(assetId) {
      const row = readAssetRow(db, assetId)
      return row ? assetOf(row) : null
    },

    getDetail,

    getVersion: (versionId) => readVersion(db, versionId),

    resolveVersions(versionIds) {
      const versions = readVersionsById(db, versionIds)
      const assets = new Map(readAssetRows(db, [...versions.values()].map((version) => version.assetId)).map((row) => [row.id, assetOf(row)]))
      return versionIds.flatMap((versionId) => {
        const version = versions.get(versionId)
        const asset = version === undefined ? undefined : assets.get(version.assetId)
        return version !== undefined && asset !== undefined ? [{ asset, version }] : []
      })
    },

    facets() {
      const byCategory = Object.fromEntries(ASSET_CATEGORIES.map((c) => [c.id, 0])) as Record<AssetCategory, number>
      let total = 0
      let favourites = 0
      const live = db.all<{ category: string; n: number; fav: number | null }>(
        'SELECT category, COUNT(*) AS n, SUM(favourite) AS fav FROM assets WHERE deleted_at IS NULL GROUP BY category'
      )
      for (const row of live) {
        total += row.n
        favourites += row.fav ?? 0
        if (CATEGORY_IDS.has(row.category)) byCategory[row.category as AssetCategory] = row.n
      }
      const trashed = db.get<{ n: number }>('SELECT COUNT(*) AS n FROM assets WHERE deleted_at IS NOT NULL')?.n ?? 0
      const fileBytes = db.get<{ n: number | null }>('SELECT SUM(bytes) AS n FROM files')?.n ?? 0
      const imageBytes = db.get<{ n: number | null }>('SELECT SUM(bytes) AS n FROM images')?.n ?? 0

      const flagSums = db.get<Record<string, number | null>>(
        `SELECT ${FLAG_FILTERS.map((flag) => `SUM(v.${flag}) AS ${flag}`).join(', ')} ${FROM_ASSETS} WHERE a.deleted_at IS NULL`
      )
      const byFlag = Object.fromEntries(FLAG_FILTERS.map((flag) => [flag, flagSums?.[flag] ?? 0])) as Record<keyof AssetFlags, number>
      const byGrade: Record<Grade | 'none', number> = { A: 0, B: 0, C: 0, D: 0, none: 0 }
      for (const row of db.all<{ grade: string | null; n: number }>(`SELECT v.grade AS grade, COUNT(*) AS n ${FROM_ASSETS} WHERE a.deleted_at IS NULL GROUP BY v.grade`)) {
        if (row.grade === 'A' || row.grade === 'B' || row.grade === 'C' || row.grade === 'D') byGrade[row.grade] = row.n
        else byGrade.none += row.n
      }
      const delivered = hasDeliveries()
        ? (db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM assets a WHERE a.deleted_at IS NULL AND ${DELIVERED_EXISTS}`)?.n ?? 0)
        : 0
      return { total, byCategory, favourites, trashed, bytes: fileBytes + imageBytes, byFlag, byGrade, delivered }
    },

    availableSlugs(wishes, ahead = []) {
      const live = slugTaken(null)
      const promised = new Map<string, 'job' | 'wish'>()
      const give = (wish: string, to: 'job' | 'wish'): AvailableSlug => {
        let heldBy: AvailableSlug['heldBy'] = null
        let asked = 0
        const slug = uniqueSlug(wish, (candidate) => {
          const holder = live(candidate) ? 'asset' : (promised.get(candidate.toLowerCase()) ?? null)
          if (asked++ === 0) heldBy = holder
          return holder !== null
        })
        promised.set(slug.toLowerCase(), to)
        return { slug, heldBy }
      }
      for (const wish of ahead) give(wish, 'job')
      return wishes.map((wish) => give(wish, 'wish'))
    },

    findChainHandle(versionId, provider, op) {
      const row = readVersionRow(db, versionId)
      const provenance = row ? parseJson<VersionProvenance | null>(row.provenance, null) : null
      const handle = provenance?.handle ?? null
      if (!provenance || !handle || provenance.provider !== provider || handle.provider !== provider) return null
      let source: { task: boolean; upload: boolean; taskOps: readonly string[] } | undefined
      try {
        source = ctx.deps.providers()?.catalog(provider).opCaps[op]?.source
      } catch {
        return null
      }
      if (!source || !source.task || !source.taskOps.includes(provenance.op)) return null
      // expired handle: upload the file instead
      // Animation takes no upload and still tries the task, the date is an estimate.
      if (source.upload && handleExpired(handle, ctx.clock.now())) return null
      return handle
    },

    // two-phase version commit

    async beginVersion(assetId) {
      ctx.assertWritable()
      const newAsset = assetId === null
      if (assetId !== null && !db.get('SELECT 1 AS x FROM assets WHERE id = ?', assetId)) {
        throw notFound('This asset does not exist or was deleted', '该资产不存在或已被删除', 'このアセットは存在しないか、削除されています')
      }
      const id = assetId ?? ctx.ids.next('ast')
      const versionId = ctx.ids.next('ver')
      const dirRel = versionDir(id, versionId)
      const dir = ctx.abs(dirRel)
      const entry: StagedVersion = { assetId: id, versionId, newAsset, dir }
      ctx.journal.record(dirRel, 'staged')
      staged.set(versionId, entry)
      try {
        await io('Creating the version folder', () => mkdir(dir, { recursive: true }))
      } catch (error) {
        staged.delete(versionId)
        ctx.journal.close(dirRel)
        throw error
      }
      return { ...entry }
    },

    async commitVersion(input) {
      ctx.assertWritable()
      const known = staged.get(input.staged.versionId)
      if (!known || known.assetId !== input.staged.assetId) {
        throw invalid('This version has already been saved or is no longer valid', '该版本已保存或已失效', 'このバージョンは保存済みか、無効になっています')
      }
      const { assetId, versionId, newAsset } = known
      const fields = input.asset
      if (newAsset && fields === null) throw invalid('The new asset has no name or other details', '新资产缺少名称等信息', '新しいアセットの名前などの情報がありません')

      const dirRel = versionDir(assetId, versionId)
      const { files, model } = await inspectStagedFiles(input, dirRel, ctx.abs(dirRel))
      const now = ctx.nowIso()
      const handle = input.provenance?.handle ?? null
      const imageIds = unique(input.inputImageIds)
      // the version the run read, `parentId` can be re-linked later
      const recipe = input.recipe.kind === 'postprocess' ? { ...input.recipe, sourceVersionId: input.parentId } : input.recipe

      let droppedParent = false
      let touched: AssetId[] = []
      db.transaction(() => {
        const guard = input.sourceFilesAtCommit
        if (guard !== undefined) {
          const source = db.get<{ asset_id: string }>('SELECT asset_id FROM versions WHERE id = ?', guard.versionId)
          const expected = new Map(guard.files.map((file) => [file.path, file]))
          const actual = readFileRows(db, guard.versionId).filter((f) => f.role === 'model' || f.role === 'motion' || f.role === 'animation')
          // old rows can lack a SHA, the producer has hashed their files
          const matches = actual.length === expected.size && actual.every((file) => {
            const was = expected.get(file.path)
            return was !== undefined && file.role === was.role && (file.sha256 === null || file.sha256 === was.sha256)
          })
          if (source?.asset_id !== assetId || !matches) {
            throw invalid('The source files changed while saving, so this change was not saved. Try again.', '保存期间源文件发生了变化，修改未保存。请重试。', '保存中に元のファイルが変更されたため、変更は保存されていません。もう一度お試しください。', { reason: 'source_snapshot_changed' })
          }
        }
        const makeCurrent = input.makeCurrent &&
          (input.currentVersionAtCommit === undefined ||
            (db.get<{ current_version_id: string | null }>('SELECT current_version_id FROM assets WHERE id = ?', assetId)?.current_version_id ?? null) === input.currentVersionAtCommit)
        let index: number
        let parentId: VersionId | null = null
        let sample: boolean
        const wasSample = !newAsset && makeCurrent ? currentIsSample(assetId) : false
        if (newAsset && fields !== null) {
          const name = clipName(fields.name) || clipName(fields.slug) || '未命名'
          const slug = uniqueSlug(fields.slug.trim().length > 0 ? fields.slug : name, slugTaken(null))
          index = 1
          sample = isSampleVersion(input.provenance, input.op, false)
          const tags = normaliseTags(sample ? withSampleTag(fields.tags) : fields.tags)
          const filed = folders.folderForNewAsset(tags, fields.folderId)
          touched = filed.touched
          db.run(
            'INSERT INTO assets (id, name, slug, category, asset_type, tags, favourite, origin, provider, prompt, batch_id, folder_id, ' +
              'current_version_id, version_seq, created_at, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, 1, ?, ?, NULL)',
            assetId,
            name,
            slug,
            fields.category,
            fields.assetType,
            JSON.stringify(tags),
            fields.origin,
            fields.provider,
            fields.prompt ?? input.prompt,
            fields.batchId,
            filed.folderId,
            versionId,
            now,
            now
          )
        } else {
          const asset = db.get<{ version_seq: number }>('SELECT version_seq FROM assets WHERE id = ?', assetId)
          if (!asset) throw notFound('This asset does not exist or was deleted', '该资产不存在或已被删除', 'このアセットは存在しないか、削除されています')
          if (input.parentId !== null) {
            parentId = survivingParent(assetId, input.parentId)
            droppedParent = parentId !== input.parentId
          }
          index = asset.version_seq + 1
          const madeFrom =
            input.parentId === null
              ? false
              : (deletedSample.get(input.parentId) ??
                (db.get<{ sample: number }>('SELECT sample FROM versions WHERE id = ?', parentId ?? input.parentId)?.sample ?? 0) !== 0)
          sample = isSampleVersion(input.provenance, input.op, madeFrom)
        }

        db.run(
          'INSERT INTO versions (id, asset_id, parent_id, idx, op, label, job_id, provenance, task_id, recipe, prompt, input_image_ids, ' +
            'preset, model_path, model_format, kind, textured, pbr, rigged, animated, quad, lods, collider, postprocessed, stats, quality, ' +
            'acceptance, pipeline, triangles, grade, sample, thumb_rev, turntable_rev, thumb_error, rig_skipped, created_at) ' +
            'VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, 0, 0, NULL, ?, ?)',
          versionId,
          assetId,
          parentId,
          index,
          input.op,
          input.jobId,
          jsonOrNull(input.provenance),
          handle?.taskId ?? null,
          JSON.stringify(recipe),
          input.prompt,
          JSON.stringify(imageIds),
          jsonOrNull(input.preset),
          model.path,
          model.format,
          input.kind,
          input.flags.textured ? 1 : 0,
          input.flags.pbr ? 1 : 0,
          input.flags.rigged ? 1 : 0,
          input.flags.animated ? 1 : 0,
          input.flags.quad ? 1 : 0,
          input.flags.lods ? 1 : 0,
          input.flags.collider ? 1 : 0,
          input.flags.postprocessed ? 1 : 0,
          jsonOrNull(input.stats),
          jsonOrNull(input.quality),
          jsonOrNull(input.pipeline),
          input.stats?.triangles ?? null,
          gradeOf({ quality: input.quality, acceptance: null }),
          sample ? 1 : 0,
          jsonOrNull(input.rigSkipped ?? null),
          now
        )
        files.forEach((file, seq) => {
          db.run(
            'INSERT INTO files (version_id, path, seq, role, format, bytes, sha256, label) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            versionId,
            file.path,
            seq,
            file.role,
            file.format,
            file.bytes,
            file.sha256,
            file.label
          )
        })
        for (const imageId of imageIds) {
          db.run('INSERT INTO version_images (version_id, image_id) VALUES (?, ?)', versionId, imageId)
        }
        if (newAsset) {
          reindex(assetId)
        } else if (makeCurrent) {
          db.run('UPDATE assets SET current_version_id = ?, version_seq = ?, updated_at = ? WHERE id = ?', versionId, index, now, assetId)
          syncSampleTag(assetId, wasSample)
        } else {
          db.run('UPDATE assets SET version_seq = ?, updated_at = ? WHERE id = ?', index, now, assetId)
        }
        ctx.journal.erase(dirRel)
      })

      staged.delete(versionId)
      ctx.journal.release(dirRel)
      if (droppedParent) {
        ctx.log.warn('Parent of a new version was deleted, version re-linked', {
          versionId,
          wanted: input.parentId
        })
      }
      const version = readVersion(db, versionId)!
      ctx.changed([assetId, ...touched], [versionId], newAsset ? 'created' : 'version_added')
      thumbnails.requestFor(versionId)
      return version
    },

    async abortVersion(stagedVersion) {
      const { assetId, versionId } = stagedVersion
      // after a restart `staged` is empty, the folder is derived from the ids
      if (!isId('ast', assetId) || !isId('ver', versionId)) return
      if (db.get('SELECT 1 AS x FROM versions WHERE id = ?', versionId)) return
      staged.delete(versionId)
      const dirRel = versionDir(assetId, versionId)
      try {
        await io('Removing the staged folder', () => removeTree(ctx.abs(dirRel)))
      } catch (error) {
        ctx.journal.record(dirRel, 'remove')
        ctx.journal.release(dirRel)
        throw error
      }
      ctx.journal.close(dirRel)
      await dropEmptyAssetDir(assetId)
    },

    // version metadata

    async setAnalysis(versionId, analysis) {
      const row = requireVersionRow(versionId)
      const stats = analysis.stats !== undefined ? analysis.stats : parseJson<MeshStats | null>(row.stats, null)
      const quality = analysis.quality !== undefined ? analysis.quality : parseJson<QualityReport | null>(row.quality, null)
      const acceptance =
        analysis.acceptance !== undefined ? analysis.acceptance : parseJson<AcceptanceReport | null>(row.acceptance, null)
      const rigSkipped = analysis.rigSkipped !== undefined ? analysis.rigSkipped : parseJson<RigSkipped | null>(row.rig_skipped, null)
      // An imported FBX is measured by the renderer after the commit. Measurements can raise flags.
      const quad = row.quad !== 0 || isQuadDominant(stats?.polygons ?? null)
      const rigged = row.rigged !== 0 || stats?.hasSkin === true
      const animated = row.animated !== 0 || (stats?.animations ?? 0) > 0
      const textured = row.textured !== 0 || (analysis.texturesSeen ?? 0) > 0
      const kind: AssetKind = animated ? 'animated' : rigged ? 'rigged' : (row.kind as AssetKind)
      db.run('UPDATE versions SET rigged = ?, animated = ?, textured = ?, kind = ? WHERE id = ?', rigged ? 1 : 0, animated ? 1 : 0, textured ? 1 : 0, kind, versionId)
      // `textured` is cleared when the model file refers to no image and no texture is stored:
      // 混元 rigging can return a textured model as an FBX without material.
      if (analysis.texturesSeen === 0 && row.textured !== 0) {
        const textureFile = db.get('SELECT 1 AS x FROM files WHERE version_id = ? AND role = ? LIMIT 1', versionId, 'texture')
        if (textureFile === undefined) db.run('UPDATE versions SET textured = 0, pbr = 0 WHERE id = ?', versionId)
      }
      db.run(
        'UPDATE versions SET stats = ?, quality = ?, acceptance = ?, triangles = ?, grade = ?, grade_scope = ?, quad = ?, rig_skipped = ? WHERE id = ?',
        jsonOrNull(stats),
        jsonOrNull(quality),
        jsonOrNull(acceptance),
        stats?.triangles ?? null,
        gradeOf({ quality, acceptance }),
        gradeScopeOf(acceptance),
        quad ? 1 : 0,
        jsonOrNull(rigSkipped),
        versionId
      )
      ctx.changed([row.asset_id], [versionId], 'updated')
      return readVersion(db, versionId)!
    },

    async clearHandle(versionId) {
      const row = readVersionRow(db, versionId)
      if (!row) return
      const provenance = parseJson<VersionProvenance | null>(row.provenance, null)
      if (!provenance || provenance.handle === null) return
      // `task_id` stays, the app still owns the task
      db.run('UPDATE versions SET provenance = ? WHERE id = ?', JSON.stringify({ ...provenance, handle: null }), versionId)
      ctx.changed([row.asset_id], [versionId], 'updated')
    },

    async setCurrentVersion(assetId, versionId) {
      const row = requireVersionRow(versionId)
      if (row.asset_id !== assetId) throw invalid('The version does not belong to this asset', '该版本不属于该资产', 'このバージョンは、このアセットのものではありません')
      const changed = db.transaction(() => {
        const wasSample = currentIsSample(assetId)
        const changes = db.run(
          'UPDATE assets SET current_version_id = ?, updated_at = ? WHERE id = ? AND current_version_id <> ?',
          versionId,
          ctx.nowIso(),
          assetId,
          versionId
        ).changes
        if (Number(changes) === 0) return false
        syncSampleTag(assetId, wasSample)
        return true
      })
      if (changed) ctx.changed([assetId], [versionId], 'updated')
      return getDetail(assetId)
    },

    async labelVersion(versionId, label) {
      const row = requireVersionRow(versionId)
      const text = label === null ? null : label.trim().slice(0, 80) || null
      if (text !== row.label) {
        db.run('UPDATE versions SET label = ? WHERE id = ?', text, versionId)
        ctx.changed([row.asset_id], [versionId], 'updated')
      }
      return getDetail(row.asset_id)
    },

    attachFiles(versionId, inputs) {
      return inVersionTurn(versionId, async () => {
        ctx.assertWritable()
        const row = requireVersionRow(versionId)
        const dirRel = versionDir(row.asset_id, versionId)
        const dirAbs = ctx.abs(dirRel)
        const taken = new Set(readFileRows(db, versionId).map((f) => f.path.slice(f.path.lastIndexOf('/') + 1).toLowerCase()))
        const planned = inputs.map((input) => {
          const source = String(input.sourcePath)
          const base = source.slice(Math.max(source.lastIndexOf('/'), source.lastIndexOf('\\')) + 1)
          const dot = base.lastIndexOf('.')
          const ext = dot > 0 ? base.slice(dot) : ''
          const stem = (dot > 0 ? base.slice(0, dot) : base).replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 64) || 'file'
          let name = `${stem}${ext.toLowerCase()}`
          for (let k = 2; taken.has(name.toLowerCase()); k++) name = `${stem}-${k}${ext.toLowerCase()}`
          taken.add(name.toLowerCase())
          return { input, source, name, dest: path.join(dirAbs, name) }
        })
        for (const { source } of planned) {
          const info = await io('Reading an attached file', () => statOrNull(source))
          if (!info?.isFile) throw invalid(`The file to attach does not exist: ${source}`, `要添加的文件不存在：${source}`, `追加するファイルが見つかりません：${source}`)
        }
        const started: string[] = []
        try {
          const copied: Array<{ input: (typeof inputs)[number]; name: string; bytes: number; sha256: string }> = []
          for (const { input, source, name, dest } of planned) {
            started.push(dest)
            await io('Copying an attached file', () => plainCopy(source, dest))
            copied.push({ input, name, ...(await io('Hashing an attached file', () => hashFile(dest))) })
          }
          db.transaction(() => {
            const last = db.get<{ n: number | null }>('SELECT MAX(seq) AS n FROM files WHERE version_id = ?', versionId)?.n ?? -1
            copied.forEach(({ input, name, bytes, sha256 }, index) => {
              db.run(
                'INSERT INTO files (version_id, path, seq, role, format, bytes, sha256, label) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
                versionId,
                `${dirRel}/${name}`,
                last + 1 + index,
                input.role,
                FORMAT_BY_EXTENSION[extensionOf(name)] ?? 'bin',
                bytes,
                sha256,
                input.label
              )
            })
          })
        } catch (error) {
          for (const dest of started) await removeFile(dest).catch(() => undefined)
          throw error
        }
        ctx.changed([row.asset_id], [versionId], 'updated')
        return getDetail(row.asset_id)
      })
    },

    async detachFile(versionId, filePath) {
      ctx.assertWritable()
      const row = requireVersionRow(versionId)
      const file = readFileRows(db, versionId).find((f) => f.path === filePath)
      if (file === undefined) throw notFound(`The version has no file ${filePath}`, '该版本中没有此文件', 'このファイルは、このバージョンにありません')
      if (file.role !== 'animation') throw invalid('Only an attached animation file can be removed', '只能移除附加的动作文件', '取り外せるのは、追加したモーションファイルのみです')
      db.run('DELETE FROM files WHERE version_id = ? AND path = ?', versionId, filePath)
      await removeFile(ctx.abs(filePath)).catch(() => undefined)
      ctx.changed([row.asset_id], [versionId], 'updated')
      return getDetail(row.asset_id)
    },

    setMotions(versionId, file, options = {}) {
      return inVersionTurn(versionId, () => saveMotions(versionId, file, options))
    },

    readMotionsSnapshot(versionId) {
      return inVersionTurn(versionId, async () => {
        const raw = await readMotionsRaw(versionId)
        if (raw === null) return { file: null, sha256: null }
        const file = parseMotionsBytes(raw.bytes)
        return raw.recordedSha256 === undefined ? { file, sha256: raw.sha256 } : { file, sha256: raw.sha256, recordedSha256: raw.recordedSha256 }
      })
    },

    async readMotions(versionId) {
      const raw = await readMotionsRaw(versionId)
      return raw === null ? null : parseMotionsBytes(raw.bytes)
    },

    async setPartsPlan(plan) {
      ctx.assertWritable()
      if (!readAssetRow(db, plan.assetId)) throw notFound('This asset does not exist or was deleted', '该资产不存在或已被删除', 'このアセットは存在しないか、削除されています')
      const stored: PartsPlan = { ...plan, updatedAt: new Date(ctx.clock.now()).toISOString() }
      db.run(
        'INSERT INTO parts_plans (asset_id, plan, updated_at) VALUES (?, ?, ?) ON CONFLICT (asset_id) DO UPDATE SET plan = excluded.plan, updated_at = excluded.updated_at',
        plan.assetId,
        JSON.stringify(stored),
        stored.updatedAt
      )
      ctx.changed([plan.assetId], [], 'updated')
      return stored
    },

    async readPartsPlan(assetId) {
      const row = db.get<{ plan: string }>('SELECT plan FROM parts_plans WHERE asset_id = ?', assetId)
      if (!row) return null
      try {
        const value = JSON.parse(row.plan) as { schema?: unknown; assetId?: unknown }
        return typeof value === 'object' && value !== null && value.schema === 1 && value.assetId === assetId ? (value as PartsPlan) : null
      } catch {
        return null
      }
    },

    async deletePartsPlan(assetId) {
      ctx.assertWritable()
      if (!db.get('SELECT 1 AS x FROM parts_plans WHERE asset_id = ?', assetId)) return
      db.run('DELETE FROM parts_plans WHERE asset_id = ?', assetId)
      ctx.changed([assetId], [], 'updated')
    },

    async deleteVersion(versionId) {
      ctx.assertWritable()
      const row = requireVersionRow(versionId)
      const assetId = row.asset_id
      const dirRel = versionDir(assetId, versionId)
      db.transaction(() => {
        const count = db.get<{ n: number }>('SELECT COUNT(*) AS n FROM versions WHERE asset_id = ?', assetId)?.n ?? 0
        if (count <= 1) {
          throw invalid('The only version of an asset cannot be deleted. Delete the asset instead.', '无法删除资产的唯一版本，请直接删除资产', 'アセットの唯一のバージョンは削除できません。アセットごと削除してください。')
        }
        const wasSample = currentIsSample(assetId)
        db.run('UPDATE versions SET parent_id = ? WHERE parent_id = ?', row.parent_id, versionId)
        db.run('DELETE FROM files WHERE version_id = ?', versionId)
        db.run('DELETE FROM version_images WHERE version_id = ?', versionId)
        db.run('DELETE FROM versions WHERE id = ?', versionId)
        ctx.journal.record(dirRel, 'remove')
        const asset = db.get<{ current_version_id: string }>('SELECT current_version_id FROM assets WHERE id = ?', assetId)
        const now = ctx.nowIso()
        if (asset?.current_version_id === versionId) {
          // new current version: the parent, else the newest
          const parentAlive = row.parent_id !== null && db.get('SELECT 1 AS x FROM versions WHERE id = ?', row.parent_id) !== undefined
          const next = parentAlive
            ? row.parent_id
            : (db.get<{ id: string }>('SELECT id FROM versions WHERE asset_id = ? ORDER BY idx DESC LIMIT 1', assetId)?.id ?? null)
          db.run('UPDATE assets SET current_version_id = ?, updated_at = ? WHERE id = ?', next, now, assetId)
          syncSampleTag(assetId, wasSample)
        } else {
          db.run('UPDATE assets SET updated_at = ? WHERE id = ?', now, assetId)
        }
      })
      reparented.set(versionId, row.parent_id)
      deletedSample.set(versionId, row.sample !== 0)
      if (reparented.size > REPARENT_MEMORY) {
        const oldest = reparented.keys().next()
        if (!oldest.done) {
          reparented.delete(oldest.value)
          deletedSample.delete(oldest.value)
        }
      }
      thumbnails.forget([versionId])
      try {
        await removeTree(ctx.abs(dirRel))
        ctx.journal.close(dirRel)
      } catch (error) {
        // a folder locked by Windows is removed by the next sweep
        ctx.journal.release(dirRel)
        ctx.log.warn('Could not remove the files of a deleted version', { versionId, error })
      }
      ctx.changed([assetId], [versionId], 'updated')
      return getDetail(assetId)
    },

    // assets

    async updateAsset(assetId, patch) {
      const row = db.get<{ name: string; slug: string; category: string; asset_type: string | null; tags: string; favourite: number; folder_id: FolderId | null }>(
        'SELECT name, slug, category, asset_type, tags, favourite, folder_id FROM assets WHERE id = ?',
        assetId
      )
      if (!row) throw notFound('This asset does not exist or was deleted', '该资产不存在或已被删除', 'このアセットは存在しないか、削除されています')

      let name = row.name
      if (patch.name !== undefined) {
        name = patch.name.trim()
        if (name.length === 0) throw invalid('The name must be 1-120 characters', '名称长度需在 1 到 120 个字符之间', '名前は 1〜120 文字で入力してください')
      }
      if (patch.slug !== undefined && isDeviceName(patch.slug)) {
        throw invalid(`Windows keeps the name ${patch.slug} for a device; choose another engine name`, `${patch.slug} 是 Windows 保留的设备名，请更换引擎名称`, `${patch.slug} は Windows が予約しているデバイス名です。別のエンジン名にしてください。`)
      }
      const category = patch.category ?? row.category
      const assetType = patch.assetType !== undefined ? patch.assetType : row.asset_type
      const tags = patch.tags !== undefined ? JSON.stringify(normaliseTags(patch.tags)) : row.tags
      const favourite = patch.favourite !== undefined ? (patch.favourite ? 1 : 0) : row.favourite
      let folderId = row.folder_id
      if (patch.folderId !== undefined) {
        if (patch.folderId !== null && folders.getFolder(patch.folderId) === null) throw notFound('This folder does not exist or was deleted', '该文件夹不存在或已被删除', 'このフォルダーは存在しないか、削除されています')
        folderId = patch.folderId
      }

      const changed = db.transaction(() => {
        let slug = row.slug
        if (patch.slug !== undefined) {
          slug = uniqueSlug(patch.slug, slugTaken(assetId))
        } else if (name !== row.name && isDerivedSlug(row.slug, row.name) && canNameSlug(name) && deliveries.count(assetId) === 0) {
          slug = uniqueSlug(name, slugTaken(assetId))
        }
        const content = name !== row.name || slug !== row.slug || category !== row.category || assetType !== row.asset_type || tags !== row.tags
        if (!content && favourite === row.favourite && folderId === row.folder_id) return false
        // `updated_at` ignores favourite and folder changes
        db.run(
          `UPDATE assets SET name = ?, slug = ?, category = ?, asset_type = ?, tags = ?, favourite = ?, folder_id = ?${content ? ', updated_at = ?' : ''} WHERE id = ?`,
          ...(content
            ? [name, slug, category, assetType, tags, favourite, folderId, ctx.nowIso(), assetId]
            : [name, slug, category, assetType, tags, favourite, folderId, assetId])
        )
        if (name !== row.name || slug !== row.slug || tags !== row.tags) reindex(assetId)
        return true
      })
      if (changed) ctx.changed([assetId], [], 'updated')
      return getDetail(assetId)
    },

    async deleteAssets(assetIds, permanent) {
      const ids = unique(assetIds)
      if (!permanent) {
        const now = trashStamp()
        const trashed = db.transaction(() =>
          ids.filter((id) => Number(db.run('UPDATE assets SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL', now, id).changes) > 0)
        )
        if (trashed.length > 0) ctx.changed(trashed, [], 'deleted')
        return
      }
      await purge(ids, () => true)
    },

    async deleteFromTrash(entries) {
      const stamps = new Map<AssetId, string>()
      for (const entry of entries) if (!stamps.has(entry.assetId)) stamps.set(entry.assetId, entry.deletedAt)
      // skip assets restored or trashed again since the confirmation
      const deleted = await purge([...stamps.keys()], (id) => Boolean(db.get('SELECT 1 AS x FROM assets WHERE id = ? AND deleted_at = ?', id, stamps.get(id) ?? '')))
      return { deleted }
    },

    async restoreAssets(assetIds) {
      const restored = db.transaction(() => {
        const back: AssetId[] = []
        for (const id of unique(assetIds)) {
          const row = db.get<{ slug: string; deleted_at: string | null }>('SELECT slug, deleted_at FROM assets WHERE id = ?', id)
          if (!row || row.deleted_at === null) continue
          const slug = uniqueSlug(row.slug, slugTaken(id))
          db.run('UPDATE assets SET deleted_at = NULL, slug = ? WHERE id = ?', slug, id)
          if (slug !== row.slug) reindex(id)
          back.push(id)
        }
        return back
      })
      if (restored.length > 0) ctx.changed(restored, [], 'restored')
    },

    deliveryChanged(assetId) {
      if (deliveries.changed(assetId)) ctx.changed([assetId], [], 'updated')
    },

    // maintenance

    async sweepOrphans() {
      // 1. dangling rows (databases written without foreign keys)
      db.transaction(() => {
        db.run('DELETE FROM files WHERE version_id IN (SELECT id FROM versions WHERE asset_id NOT IN (SELECT id FROM assets))')
        db.run('DELETE FROM version_images WHERE version_id IN (SELECT id FROM versions WHERE asset_id NOT IN (SELECT id FROM assets))')
        db.run('DELETE FROM versions WHERE asset_id NOT IN (SELECT id FROM assets)')
        db.run('DELETE FROM parts_plans WHERE asset_id NOT IN (SELECT id FROM assets)')
        db.run('DELETE FROM files WHERE version_id NOT IN (SELECT id FROM versions)')
        db.run('DELETE FROM version_images WHERE version_id NOT IN (SELECT id FROM versions)')
        const stale = db.all<{ id: AssetId }>(
          'SELECT a.id FROM assets a WHERE NOT EXISTS (SELECT 1 FROM versions v WHERE v.id = a.current_version_id AND v.asset_id = a.id)'
        )
        for (const { id } of stale) {
          const newest = db.get<{ id: string }>('SELECT id FROM versions WHERE asset_id = ? ORDER BY idx DESC LIMIT 1', id)
          if (newest) db.run('UPDATE assets SET current_version_id = ? WHERE id = ?', newest.id, id)
          else db.run('DELETE FROM assets WHERE id = ?', id)
        }
        repairSearchIndex(db)
      })

      // unreachable root (unplugged drive): keep the notes for a later start
      const reachable = await statOrNull(ctx.root()).then(
        (info) => info?.isDirectory === true,
        () => false
      )
      if (!reachable) return

      // left by a move that had already switched the setting
      await removeFile(path.join(ctx.root(), MOVE_MARKER)).catch(() => undefined)

      // 2. unfinished writes and deletes noted in the journal for this folder
      const legacy: string[] = []
      const elsewhere: string[] = []
      for (const note of ctx.journal.stale()) {
        const target = journalTarget(note.path)
        if (target === null) {
          ctx.log.warn('Ignoring a clean-up note that does not name a library path', { path: note.path })
          ctx.journal.close(note.path)
          continue
        }
        if (target.kind === 'version' && staged.has(target.versionId)) continue
        if (isRegistered(target, note.path)) {
          ctx.journal.close(note.path)
          continue
        }
        if (!ctx.journal.belongsHere(note)) {
          if (note.root === null) legacy.push(note.path)
          else elsewhere.push(note.path)
          continue
        }
        try {
          const abs = ctx.abs(note.path)
          if (await statOrNull(abs)) await removeTree(abs)
          if (target.kind === 'version') await dropEmptyAssetDir(target.assetId)
          ctx.journal.close(note.path)
        } catch (error) {
          ctx.log.warn('Could not remove a library leftover', { path: note.path, error })
        }
      }
      if (legacy.length > 0) {
        ctx.log.warn('Kept clean-up notes without a library folder', {
          count: legacy.length,
          paths: legacy.slice(0, 50)
        })
      }
      if (elsewhere.length > 0) {
        ctx.log.info('Kept clean-up notes of another library folder', { count: elsewhere.length, paths: elsewhere.slice(0, 50) })
      }

      // 3. interrupted atomic writes
      const dropPart = async (file: string): Promise<void> => {
        await removeFile(file).catch((error: unknown) => ctx.log.warn('Could not remove an interrupted write', { file, error }))
      }
      let unknown = 0
      const assetsDir = ctx.abs('assets')
      for (const assetEntry of await listDir(assetsDir)) {
        if (!assetEntry.isDirectory || !isId('ast', assetEntry.name)) continue
        const assetDir = path.join(assetsDir, assetEntry.name)
        for (const versionEntry of await listDir(assetDir)) {
          if (!versionEntry.isDirectory || !isId('ver', versionEntry.name)) continue
          if (staged.has(versionEntry.name)) continue
          const registered =
            db.get('SELECT 1 AS x FROM versions WHERE id = ? AND asset_id = ?', versionEntry.name, assetEntry.name) !== undefined
          if (!registered) {
            unknown++
            continue
          }
          const versionPath = path.join(assetDir, versionEntry.name)
          for (const file of await walkFiles(versionPath)) {
            if (isPartFile(file)) await dropPart(path.join(versionPath, ...file.split('/')))
          }
        }
      }
      const inputsDir = ctx.abs('inputs')
      for (const entry of await listDir(inputsDir)) {
        if (entry.isFile && isPartFile(entry.name)) await dropPart(path.join(inputsDir, entry.name))
      }
      if (unknown > 0) ctx.log.warn('Library folder holds unlisted version folders', { folders: unknown })
    },

    stagedCount: () => staged.size
  }
  return store
}
