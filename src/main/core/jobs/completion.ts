// 补全基础动作: the source files a completion job reads, with their hashes, frozen when the job is created.

import { failure } from '@shared/common'
import type { AppFailure, ErrorKind, IsoDateTime, JsonObject, VersionId } from '@shared/common'
import { versionDir } from '@shared/domain/asset'
import type { AssetFileFormat, AssetVersion } from '@shared/domain/asset'
import { parseMotionsFile } from '@shared/motion/recipe'
import type { MotionsFile } from '@shared/motion/recipe'
import { hashFile } from '../library/fsx'
import type { JobLibrary } from './deps'

export interface FrozenFile {
  path: string
  sha256: string
  label: string | null
  format: AssetFileFormat
}

export interface CompletionRecord {
  sourceVersionId: VersionId
  format: 'fbx' | 'glb'
  model: FrozenFile
  /** textures registered next to the model (external maps of an FBX) */
  resources: FrozenFile[]
  attachments: FrozenFile[]
  motions: MotionsFile | null
  at: IsoDateTime
  prepared: PreparedFacts | null
}

export interface PreparedFacts {
  versionId: VersionId
  hasSkin: boolean
  nativeClips: string[]
}

export function fail(kind: ErrorKind, message: string, messageZh: string, messageJa: string, reason: string, details: JsonObject = {}): AppFailure {
  return failure(kind, message, messageZh, messageJa, { details: { reason, ...details } })
}

function completableFormat(version: Pick<AssetVersion, 'modelFormat'>): 'fbx' | 'glb' | null {
  return version.modelFormat === 'fbx' || version.modelFormat === 'glb' ? version.modelFormat : null
}

export async function freezeCompletion(library: Pick<JobLibrary, 'getVersion' | 'abs' | 'readMotionsSnapshot'>, versionId: VersionId, at: IsoDateTime): Promise<CompletionRecord> {
  const version = library.getVersion(versionId)
  if (version === null) throw fail('not_found', 'The model version to complete does not exist or was deleted', '要补全动作的模型版本不存在或已被删除', 'モーションを補完するバージョンは存在しないか、削除されています', 'source_missing')
  const format = completableFormat(version)
  if (format === null) {
    throw fail('unsupported', `Base motions can only be completed on a GLB or FBX model (this one is ${version.modelFormat.toUpperCase()})`, `仅 GLB 或 FBX 模型可以补全基础动作（当前为 ${version.modelFormat.toUpperCase()}）`, `基本モーションを補完できるのは GLB または FBX モデルのみです（現在は ${version.modelFormat.toUpperCase()}）`, 'format')
  }
  const freeze = async (path: string, label: string | null, fileFormat: AssetFileFormat): Promise<FrozenFile> => {
    try {
      return { path, sha256: (await hashFile(library.abs(path))).sha256, label, format: fileFormat }
    } catch {
      throw fail('not_found', `A file of the model is missing: ${path}`, `模型的文件缺失：${path}`, `モデルのファイルが見つかりません：${path}`, 'source_file_missing')
    }
  }
  const model = await freeze(version.modelPath, null, format)
  const resources: FrozenFile[] = []
  const attachments: FrozenFile[] = []
  for (const file of version.files) {
    if (file.role === 'texture') resources.push(await freeze(file.path, file.label, file.format))
    else if (file.role === 'animation') attachments.push(await freeze(file.path, file.label, file.format))
  }
  const snapshot = await library.readMotionsSnapshot(versionId)
  return { sourceVersionId: versionId, format, model, resources, attachments, motions: snapshot.file, at, prepared: null }
}

/** Throws `validation` (`source_changed`) naming the first changed file. */
export async function checkFrozen(library: Pick<JobLibrary, 'abs'>, record: CompletionRecord): Promise<void> {
  for (const file of [record.model, ...record.resources, ...record.attachments]) {
    let sha: string
    try {
      sha = (await hashFile(library.abs(file.path))).sha256
    } catch {
      throw fail('validation', `A file of the source model is gone since the task was created: ${file.path}`, `创建任务后，源模型的文件已丢失：${file.path}`, `タスクの作成後に、元のモデルのファイルがなくなりました：${file.path}`, 'source_changed')
    }
    if (sha !== file.sha256) {
      throw fail('validation', `A file of the source model changed since the task was created: ${file.path}. Create the task again.`, `创建任务后，源模型的文件已被修改：${file.path}。请重新创建任务。`, `タスクの作成後に、元のモデルのファイルが変更されました：${file.path}。タスクを作成し直してください。`, 'source_changed')
    }
  }
}

/** `assets/<a>/<v>/x/y.glb` → `x/y.glb` */
export function nameInVersion(version: Pick<AssetVersion, 'assetId' | 'id'>, libraryPath: string): string {
  const dir = `${versionDir(version.assetId, version.id)}/`
  return libraryPath.startsWith(dir) ? libraryPath.slice(dir.length) : (libraryPath.split('/').pop() ?? libraryPath)
}

/** Points clips imported from a copied attachment at the copy, matched by path and recorded hash. */
export function remapOrigins(file: MotionsFile, copied: ReadonlyArray<{ from: FrozenFile; toPath: string }>): MotionsFile {
  const imported = (file.imported ?? []).map((clip) => {
    const origin = clip.origin
    if (origin === undefined) return clip
    const hit = copied.find((c) => c.from.path === origin.path && (origin.sha256 === null || origin.sha256 === c.from.sha256))
    if (hit === undefined) return clip
    return { ...clip, origin: { ...origin, path: hit.toPath } }
  })
  return file.imported === undefined ? file : { ...file, imported }
}

export function glbAnimationNames(bytes: Uint8Array): string[] {
  try {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    if (bytes.byteLength < 20 || view.getUint32(0, true) !== 0x46546c67) return []
    const length = view.getUint32(12, true)
    if (view.getUint32(16, true) !== 0x4e4f534a || 20 + length > bytes.byteLength) return []
    const json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + length))) as { animations?: Array<{ name?: unknown }> }
    return (json.animations ?? []).map((a, i) => (typeof a.name === 'string' && a.name.length > 0 ? a.name : `animation_${i}`))
  } catch {
    return []
  }
}

export function parseCompletionRecord(raw: unknown): CompletionRecord | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  const file = (value: unknown): FrozenFile | null => {
    if (typeof value !== 'object' || value === null) return null
    const f = value as Record<string, unknown>
    return typeof f['path'] === 'string' && typeof f['sha256'] === 'string' && typeof f['format'] === 'string'
      ? { path: f['path'], sha256: f['sha256'], label: typeof f['label'] === 'string' ? f['label'] : null, format: f['format'] as AssetFileFormat }
      : null
  }
  const files = (value: unknown): FrozenFile[] | null => {
    if (!Array.isArray(value)) return null
    const out = value.map(file)
    return out.every((f): f is FrozenFile => f !== null) ? out : null
  }
  const model = file(r['model'])
  const resources = files(r['resources'])
  const attachments = files(r['attachments'])
  if (typeof r['sourceVersionId'] !== 'string' || (r['format'] !== 'fbx' && r['format'] !== 'glb') || model === null || resources === null || attachments === null || typeof r['at'] !== 'string') return null
  const motions = r['motions'] === null ? null : parseMotionsFile(r['motions'])
  if (r['motions'] !== null && motions === null) return null
  const p = r['prepared']
  let prepared: PreparedFacts | null = null
  if (typeof p === 'object' && p !== null) {
    const q = p as Record<string, unknown>
    if (typeof q['versionId'] === 'string' && typeof q['hasSkin'] === 'boolean' && Array.isArray(q['nativeClips']) && q['nativeClips'].every((n) => typeof n === 'string')) {
      prepared = { versionId: q['versionId'] as VersionId, hasSkin: q['hasSkin'], nativeClips: q['nativeClips'] as string[] }
    }
  }
  return {
    sourceVersionId: r['sourceVersionId'] as VersionId,
    format: r['format'],
    model,
    resources,
    attachments,
    motions,
    at: r['at'] as IsoDateTime,
    prepared
  }
}
