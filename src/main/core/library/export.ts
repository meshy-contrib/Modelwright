// Copies or locally converts versions into a folder outside the library.
// Side files (MTL, textures) land first, the model last. Taken names get `_2`, `_3`, …

import { randomBytes } from 'node:crypto'
import { mkdir, readFile, realpath, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { VersionId } from '@shared/common'
import { AppFailure, appError, toAppError } from '@shared/common'
import { referenceFileName } from '@shared/domain/asset'
import type { Asset, AssetFile, AssetVersion } from '@shared/domain/asset'
import type { ExportRequest, ExportResult } from '@shared/ipc/contract'
import { sameOrInside } from '@main/pathInside'
import type { LibraryContext } from './context'
import { folderFailure, invalid, ioFailure, notFound, versionNotFound } from './errors'
import { hashFile, listDir, partPathFor, removeTree, sameContent, statOrNull, walkFiles } from './fsx'
import { commitExclusive, nameTaken } from './exclusiveCommit'
import { isSafeSegment, safeFileStem } from './paths'
import { copyObjRenamingLibraries, mtlPictureRefs, readSideText } from './sideTextures'

type LocalFormat = 'glb' | 'obj' | 'stl' | 'ply'

const CONVERTER_STEM = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/
const CONVERTER_FALLBACK_STEM = 'Model'
const EXPORTED_MEMORY = 5000
const EXPORT_FOLDER = { en: 'export folder', ja: 'エクスポート先のフォルダー', zh: '导出文件夹' }

function pathKey(realPath: string): string {
  return process.platform === 'win32' ? realPath.toLowerCase() : realPath
}

function isLocalFormat(format: ExportRequest['format']): format is LocalFormat {
  return format === 'glb' || format === 'obj' || format === 'stl' || format === 'ply'
}

export interface Exporter {
  export(request: ExportRequest): Promise<ExportResult>
  wasExported(realPath: string): boolean
}

export interface ExportSource {
  getVersion(versionId: VersionId): AssetVersion | null
  getAsset(assetId: AssetVersion['assetId']): Asset | null
}

class FolderNames {
  private constructor(
    readonly dir: string,
    private readonly taken: Set<string>
  ) {}

  static async open(dir: string): Promise<FolderNames> {
    await mkdir(dir, { recursive: true })
    return new FolderNames(dir, new Set((await listDir(dir)).map((e) => e.name.toLowerCase())))
  }

  has(name: string): boolean {
    return this.taken.has(name.toLowerCase())
  }

  add(name: string): void {
    this.taken.add(name.toLowerCase())
  }

  /** First free of `stem.ext`, `stem_2.ext`, … (reserved). */
  free(stem: string, ext: string): { stem: string; name: string } {
    for (let n = 1; ; n++) {
      const candidate = n === 1 ? stem : `${stem}_${n}`
      const name = `${candidate}.${ext}`
      if (!this.has(name)) {
        this.add(name)
        return { stem: candidate, name }
      }
    }
  }

  /** First of `stem`, `stem_2`, … that is free for all `exts` (not reserved). */
  freeStem(stem: string, exts: readonly string[]): string {
    for (let n = 1; ; n++) {
      const candidate = n === 1 ? stem : `${stem}_${n}`
      if (!exts.some((ext) => this.has(`${candidate}.${ext}`))) return candidate
    }
  }
}

export function createExporter(ctx: LibraryContext, source: ExportSource): Exporter {
  const exported = new Set<string>()

  const remember = async (paths: readonly string[]): Promise<void> => {
    for (const written of new Set(paths)) {
      const real = await realpath(written).catch(() => null)
      if (real === null) continue
      const key = pathKey(real)
      // re-insert at the end
      exported.delete(key)
      exported.add(key)
    }
    for (const oldest of exported) {
      if (exported.size <= EXPORTED_MEMORY) break
      exported.delete(oldest)
    }
  }

  /** Side files used by running exports, with a use count. */
  const relying = new Map<string, number>()
  const rely = (file: string): void => {
    const key = pathKey(path.resolve(file))
    relying.set(key, (relying.get(key) ?? 0) + 1)
  }
  /** True when no other export uses `file`. */
  const letGo = (file: string): boolean => {
    const key = pathKey(path.resolve(file))
    const left = (relying.get(key) ?? 1) - 1
    if (left <= 0) relying.delete(key)
    else relying.set(key, left)
    return left <= 0
  }
  /** Side files that exported models refer to. */
  const delivered = new Set<string>()
  const deliver = (file: string): void => {
    delivered.add(pathKey(path.resolve(file)))
  }
  const isDelivered = (file: string): boolean => delivered.has(pathKey(path.resolve(file)))

  const prepareDestination = async (dest: string): Promise<void> => {
    try {
      await mkdir(dest, { recursive: true })
    } catch (thrown) {
      throw folderFailure(thrown, dest, EXPORT_FOLDER)
    }
  }

  const destinationOf = (destDir: string): string => {
    if (typeof destDir !== 'string' || destDir.includes('\0') || !path.isAbsolute(destDir)) {
      throw invalid('The export folder must be an absolute path', '导出文件夹必须是绝对路径', 'エクスポート先のフォルダーは絶対パスで指定してください')
    }
    const dest = path.resolve(destDir)
    if (sameOrInside(ctx.root(), dest)) {
      throw invalid('The export folder must be outside the asset library', '导出文件夹不能位于资产库内部', 'エクスポート先には、ライブラリの外のフォルダーを指定してください')
    }
    return dest
  }

  const folderFor = (dest: string, asset: Asset, folderPerAsset: boolean): string => {
    if (!folderPerAsset) return dest
    if (!isSafeSegment(asset.slug)) throw invalid('The asset has an unusable engine name', '资产的引擎名称不可用作文件夹名', 'アセットのエンジン名をフォルダー名に使えません')
    const folder = path.join(dest, asset.slug)
    if (sameOrInside(ctx.root(), folder)) {
      throw invalid('The export folder must be outside the asset library', '导出文件夹不能位于资产库内部', 'エクスポート先には、ライブラリの外のフォルダーを指定してください', { folder: asset.slug })
    }
    return folder
  }

  /** Moves `from` to the first name of `next` that is still free. */
  const landUnderFreeName = async (from: string, names: FolderNames, next: () => { stem: string; name: string }): Promise<{ path: string; stem: string }> => {
    for (let attempt = 1; ; attempt++) {
      const free = next()
      const out = path.join(names.dir, free.name)
      try {
        await commitExclusive(from, out)
        return { path: out, stem: free.stem }
      } catch (error) {
        if (!nameTaken(error) || attempt >= 1000) throw error
      }
    }
  }

  /** Writes `src` to a `.part` next to `near`, runs `land` on it and cleans up. */
  const viaPart = async <T>(src: string | Uint8Array | ((part: string) => Promise<void>), near: string, land: (part: string) => Promise<T>): Promise<T> => {
    const part = partPathFor(near)
    try {
      if (typeof src === 'string') await ctx.io.copyFile(src, part)
      else if (typeof src === 'function') await src(part)
      else await writeFile(part, src)
      return await land(part)
    } finally {
      await unlink(part).catch(() => undefined)
    }
  }

  const copyAs = async (file: AssetFile, names: FolderNames, stem: string, ext: string): Promise<{ path: string; stem: string }> =>
    viaPart(ctx.abs(file.path), path.join(names.dir, `${stem}.${ext}`), (part) => landUnderFreeName(part, names, () => names.free(stem, ext)))

  const copyKeepingName = (file: AssetFile, names: FolderNames): Promise<string | null> => landKeepingName(ctx.abs(file.path), path.posix.basename(file.path), names)

  /** Returns the path written, null when an identical file is already there. */
  const landKeepingName = async (src: string | Uint8Array, base: string, names: FolderNames): Promise<string | null> => {
    const existing = path.join(names.dir, base)
    const identical = async (): Promise<boolean> => {
      if ((await statOrNull(existing))?.isFile !== true) return false
      if (typeof src === 'string') return sameContent(src, existing)
      return Buffer.from(src).equals(await readFile(existing))
    }
    const dot = base.lastIndexOf('.')
    const nextFree = (): { stem: string; name: string } => (dot > 0 ? names.free(base.slice(0, dot), base.slice(dot + 1)) : names.free(base, 'bin'))
    if (names.has(base) && (await identical())) return null
    return viaPart(src, existing, async (part) => {
      if (!names.has(base)) {
        names.add(base)
        try {
          await commitExclusive(part, existing)
          return existing
        } catch (error) {
          if (!nameTaken(error)) throw error
          if (await identical()) return null
        }
      }
      return (await landUnderFreeName(part, names, nextFree)).path
    })
  }

  /** `stem` names the model file. `asciiStem` is used where the converter cannot take `stem`. */
  const convertInto = async (
    version: AssetVersion,
    names: FolderNames,
    stem: string,
    asciiStem: string,
    format: LocalFormat,
    request: ExportRequest
  ): Promise<{ files: string[]; stem: string }> => {
    const mesh = ctx.deps.mesh()
    if (!mesh) {
      throw new AppFailure(
        appError('unsupported', 'Local conversion is not available', { messageZh: '本地格式转换不可用', messageJa: 'ローカルの形式変換は利用できません' })
      )
    }
    const free = names.free(stem, format)
    let workStem = free.stem
    if (!CONVERTER_STEM.test(workStem)) {
      workStem = format === 'obj' ? names.freeStem(asciiStem, ['obj', 'mtl']) : asciiStem
    }
    const mainRel = `${workStem}.${format}`
    const scratch = path.join(names.dir, `.modelwright-export-${randomBytes(4).toString('hex')}`)
    await mkdir(scratch, { recursive: true })
    try {
      const result = await mesh.convertLocal({
        inputPath: ctx.abs(version.modelPath),
        outputDir: scratch,
        name: workStem,
        format,
        units: request.units,
        upAxis: request.upAxis
      })
      const produced = await walkFiles(scratch)
      if (produced.length === 0 || result.files.length === 0) {
        throw new AppFailure(appError('io', 'The conversion produced no file', { messageZh: '格式转换没有生成任何文件', messageJa: '形式変換でファイルが生成されませんでした' }))
      }
      const clash = (rel: string): AppFailure =>
        new AppFailure(
          appError('io', `A different file named ${rel} already exists in the export folder. Choose an empty folder.`, {
            messageZh: `导出文件夹中已有同名但内容不同的文件：${rel}，请选择空文件夹`,
            messageJa: `エクスポート先に、同名で内容の異なるファイルがあります：${rel}。空のフォルダーを選んでください。`,
            details: { file: rel }
          })
        )
      const main = produced.find((rel) => rel.toLowerCase() === mainRel.toLowerCase()) ?? null
      const sides: Array<{ rel: string; from: string; to: string; sha256: string }> = []
      const placed: Array<{ to: string; sha256: string }> = []
      const found: string[] = []
      try {
        for (const rel of produced) {
          if (rel === main) continue
          const from = path.join(scratch, ...rel.split('/'))
          const to = path.join(names.dir, ...rel.split('/'))
          const existing = await statOrNull(to)
          if (existing) {
            if (existing.isFile && (await sameContent(from, to))) {
              rely(to)
              found.push(to)
              continue
            }
            throw clash(rel)
          }
          sides.push({ rel, from, to, sha256: (await hashFile(from)).sha256 })
        }
        if (main === null) throw new AppFailure(appError('io', 'The conversion produced no model file', { messageZh: '格式转换没有生成模型文件', messageJa: '形式変換でモデルファイルが生成されませんでした' }))
        for (const side of sides) {
          await mkdir(path.dirname(side.to), { recursive: true })
          try {
            await commitExclusive(side.from, side.to)
          } catch (error) {
            if (!nameTaken(error)) throw error
            if ((await statOrNull(side.to))?.isFile === true && (await sameContent(side.from, side.to))) {
              rely(side.to)
              found.push(side.to)
              continue
            }
            throw clash(side.rel)
          }
          rely(side.to)
          placed.push({ to: side.to, sha256: side.sha256 })
          names.add(path.basename(side.to))
        }
        let first = true
        const model = await landUnderFreeName(path.join(scratch, ...main.split('/')), names, () => {
          if (first) {
            first = false
            return free
          }
          return names.free(stem, format)
        })
        for (const file of [...placed.map((own) => own.to), ...found]) {
          letGo(file)
          deliver(file)
        }
        return { files: [model.path, ...placed.map((own) => own.to)], stem: model.stem }
      } catch (error) {
        // remove the side files of this export unless they are in use or changed
        for (const file of found) letGo(file)
        for (const own of placed) {
          if (!letGo(own.to) || isDelivered(own.to)) continue
          if ((await hashFile(own.to).catch(() => null))?.sha256 === own.sha256) await unlink(own.to).catch(() => undefined)
        }
        throw error
      }
    } finally {
      await removeTree(scratch).catch(() => undefined)
    }
  }

  const exportOne = async (
    versionId: VersionId,
    request: ExportRequest,
    dest: string,
    stemOverride: string | null,
    folders: Map<string, FolderNames>
  ): Promise<string[]> => {
    const version = source.getVersion(versionId)
    if (!version) throw versionNotFound()
    const asset = source.getAsset(version.assetId)
    if (!asset) throw notFound('This asset does not exist or was deleted', '该资产不存在或已被删除', 'このアセットは存在しないか、削除されています')

    const targetDir = folderFor(dest, asset, request.folderPerAsset)
    let names = folders.get(targetDir.toLowerCase())
    if (!names) {
      names = await FolderNames.open(targetDir)
      folders.set(targetDir.toLowerCase(), names)
    }
    const wantedStem = stemOverride ?? asset.slug
    const written: string[] = []
    let stem = wantedStem

    const stored =
      request.format === 'original'
        ? version.files.find((f) => f.role === 'model')
        : (version.files.find((f) => f.role === 'model' && f.format === request.format) ??
          version.files.find((f) => f.role === 'model_export' && f.format === request.format))

    if (stored) {
      const materials: string[] = []
      const pictures: string[] = []
      const relied: string[] = []
      const keep = (out: string | null, base: string): string | null => {
        const file = out ?? path.join(names.dir, base)
        rely(file)
        relied.push(file)
        return out
      }
      let copied: { path: string; stem: string }
      try {
        /** Lower-cased texture name → name it landed under. */
        const pictureNames = new Map<string, string>()
        if (request.includeTextures) {
          for (const texture of version.files.filter((f) => f.role === 'texture')) {
            const storedName = path.posix.basename(texture.path)
            const out = keep(await copyKeepingName(texture, names), storedName)
            if (!pictureNames.has(storedName.toLowerCase())) pictureNames.set(storedName.toLowerCase(), out === null ? storedName : path.basename(out))
            if (out !== null) pictures.push(out)
          }
        }
        if (stored.format === 'obj') {
          // The MTL (role `other`, label `mtl`) travels with the OBJ, references follow the landed names.
          const folder = path.posix.dirname(stored.path)
          const libraryNames = new Map<string, string>()
          for (const mtl of version.files.filter((f) => f.format === 'mtl' && path.posix.dirname(f.path) === folder)) {
            const storedName = path.posix.basename(mtl.path)
            const rewritten = await mtlNamingPictures(ctx.abs(mtl.path), pictureNames)
            const out = keep(await landKeepingName(rewritten ?? ctx.abs(mtl.path), storedName, names), storedName)
            if (!libraryNames.has(storedName.toLowerCase())) libraryNames.set(storedName.toLowerCase(), out === null ? storedName : path.basename(out))
            if (out !== null) materials.push(out)
          }
          const landedAs = (written: string): string | undefined => libraryNames.get(referenceFileName(written).toLowerCase())
          copied = await viaPart((part) => copyObjRenamingLibraries(ctx.abs(stored.path), part, landedAs), path.join(names.dir, `${wantedStem}.obj`), (part) => landUnderFreeName(part, names, () => names.free(wantedStem, 'obj')))
        } else {
          copied = await copyAs(stored, names, wantedStem, stored.format)
        }
      } catch (error) {
        for (const file of relied) letGo(file)
        throw error
      }
      for (const file of relied) {
        letGo(file)
        deliver(file)
      }
      written.push(copied.path, ...materials, ...pictures)
      stem = copied.stem
    } else if (isLocalFormat(request.format)) {
      if (version.modelFormat !== 'glb') {
        throw new AppFailure(
          appError('unsupported', `Local ${request.format.toUpperCase()} export needs a GLB model`, {
            messageZh: `该版本的主模型不是 GLB，无法在本地转换为 ${request.format.toUpperCase()}`,
            messageJa: `このバージョンのメインモデルは GLB ではないため、ローカルでは ${request.format.toUpperCase()} に変換できません`,
            details: { reason: 'primary_not_glb', modelFormat: version.modelFormat }
          })
        )
      }
      const asciiStem = CONVERTER_STEM.test(asset.slug) ? asset.slug : CONVERTER_FALLBACK_STEM
      const converted = await convertInto(version, names, wantedStem, asciiStem, request.format, request)
      written.push(...converted.files)
      stem = converted.stem
    } else {
      // FBX / USDZ / 3MF need a cloud convert or the renderer
      throw notFound(
        `This version has no ${request.format.toUpperCase()} file. A cloud conversion can make one.`,
        `该版本没有 ${request.format.toUpperCase()} 文件，可通过云端转换生成`,
        `このバージョンに ${request.format.toUpperCase()} ファイルはありません。クラウドの形式変換で生成できます。`,
        { format: request.format }
      )
    }

    if (request.includeTextures && !stored) {
      for (const texture of version.files.filter((f) => f.role === 'texture')) {
        const out = await copyKeepingName(texture, names)
        if (out !== null) written.push(out)
      }
    }
    if (request.includeThumbnail) {
      const thumbnail = version.files.find((f) => f.role === 'thumbnail')
      if (thumbnail) written.push((await copyAs(thumbnail, names, `${stem}_thumb`, thumbnail.format)).path)
    }
    return written
  }

  return {
    async export(request) {
      const dest = destinationOf(request.destDir)
      const versionIds = [...new Set(request.versionIds)]
      const stemOverride = versionIds.length === 1 && request.fileName !== null ? safeFileStem(request.fileName) : null
      await prepareDestination(dest)

      const folders = new Map<string, FolderNames>()
      const files: string[] = []
      const failed: ExportResult['failed'] = []
      for (const versionId of versionIds) {
        try {
          files.push(...(await exportOne(versionId, request, dest, stemOverride, folders)))
        } catch (thrown) {
          const error = toAppError(ioFailure(thrown, 'Exporting a model'))
          if (error.kind === 'cancelled') throw thrown
          ctx.log.warn('Export failed for a version', { versionId, kind: error.kind, message: error.message })
          failed.push({ versionId, error })
        }
      }
      if (files.length > 0) await remember([dest, ...files, ...files.map((file) => path.dirname(file))])
      return { files, failed }
    },

    wasExported: (realPath) => exported.has(pathKey(realPath))
  }
}

/** MTL with its picture names replaced from `landed` (lower-cased keys), null when nothing changes. */
async function mtlNamingPictures(file: string, landed: ReadonlyMap<string, string>): Promise<Uint8Array | null> {
  if (landed.size === 0) return null
  let read: { text: string; encoding: 'utf8' | 'latin1' }
  try {
    read = await readSideText(file)
  } catch {
    return null
  }
  const lines = read.text.split(/(\r\n|\r|\n)/) // separators kept at odd indices
  const edits = new Map<number, Array<{ start: number; end: number; name: string }>>()
  for (const ref of mtlPictureRefs(read.text)) {
    const name = landed.get(referenceFileName(ref.ref).toLowerCase())
    if (name === undefined || name === ref.ref) continue
    const list = edits.get(ref.line) ?? []
    list.push({ start: ref.start, end: ref.end, name })
    edits.set(ref.line, list)
  }
  if (edits.size === 0) return null
  for (const [line, list] of edits) {
    let value = lines[line * 2] ?? ''
    for (const edit of list.sort((a, b) => b.start - a.start)) value = value.slice(0, edit.start) + edit.name + value.slice(edit.end)
    lines[line * 2] = value
  }
  return Buffer.from(lines.join(''), read.encoding)
}
