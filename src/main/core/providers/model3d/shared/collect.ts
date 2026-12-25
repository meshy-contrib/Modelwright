// Downloads the outputs of a finished task and unpacks the archives among them.

import { rename, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { detailsOf, failure, toAppError } from '@shared/common'
import { removeTree } from '@main/fsRemove'
import { VERSION_FILES } from '@shared/domain/asset'
import type { CollectedFile, OutputRole, ProviderOutput, TaskSnapshot } from '@shared/domain/provider'
import { extensionOf } from '@main/core/library/paths'
import type { TransferProgress } from '../../../../net/types'
import type { ProviderContext } from '../types'
import { fail, throwIfAborted } from './errors'
import { extractZip, formatOf, namedFormat, storableName } from './files'
import type { Collected } from './files'
import { taskMeter } from './taskBudget'
import type { UnzippedMember } from './unzip'

export interface CollectRequest {
  snapshot: TaskSnapshot
  destDir: string
  ctx: Pick<ProviderContext, 'download' | 'signal' | 'log'>
  /** Reads the task again, for links that have expired. */
  refresh: () => Promise<readonly ProviderOutput[]>
  /**
   * `role`: `model.glb`, `texture_normal.png`, the main archive unpacked next to them.
   * `link`: the file names in the links, each archive in a folder of its own.
   */
  names: 'role' | 'link'
  /** Second model files that may be missing once the main model is in. Previews always may. */
  spareModels: readonly OutputRole[]
  /** `main`: the main file with its size. `all`: bytes of all files, with a size when there is only one. */
  progress: 'main' | 'all'
  onProgress: ((p: TransferProgress) => void) | undefined
}

/** In archives. The first format found is the main model. */
const MODEL_FORMATS: readonly string[] = ['fbx', 'glb', 'gltf', 'obj', 'usdz', 'stl', '3mf', 'ply']
const IMAGE_FORMATS: readonly string[] = ['png', 'jpg', 'webp', 'tga', 'bmp', 'tif', 'tiff', 'exr', 'hdr']
const SIZE_REFUSALS: readonly unknown[] = ['too_large', 'archive_too_large', 'task_too_large']

/** Deletes what is left of a failed download and returns the bytes that had arrived. */
async function abandon(dest: string): Promise<number> {
  const bytes = await stat(`${dest}.part`).then((part) => part.size, () => 0)
  for (const file of [dest, `${dest}.part`, `${dest}.part.json`]) await rm(file, { force: true }).catch(() => undefined)
  return bytes
}

function roleName({ primary, role, label, format }: ProviderOutput): string {
  const slug = (label ?? '')
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48)
  return `${primary ? 'model' : label ? `${role}_${slug || 'file'}` : role}.${format ?? 'bin'}`
}

function linkName(output: ProviderOutput): string {
  let name = ''
  try {
    name = storableName(decodeURIComponent(path.posix.basename(new URL(output.url).pathname)))
  } catch {
    // not a file name
  }
  return extensionOf(name) === '' ? roleName(output) : name
}

/** `used`: lower-case names in the folder. */
function uniqueName(name: string, used: Set<string>): string {
  const { name: stem, ext } = path.parse(name)
  let unique = name
  for (let n = 2; used.has(unique.toLowerCase()); n++) unique = `${stem}_${n}${ext}`
  used.add(unique.toLowerCase())
  return unique
}

/** Of two files in the same format, the one nearer to the top. */
function mainModelOf(members: readonly UnzippedMember[], formats: readonly string[]): UnzippedMember | undefined {
  const depth = (member: UnzippedMember): number => member.rel.split('/').length
  const byDepth = [...members].sort((a, b) => depth(a) - depth(b))
  for (const format of formats) {
    const hit = byDepth.find((member) => namedFormat(member.rel) === format)
    if (hit !== undefined) return hit
  }
  return undefined
}

export async function collectOutputs(request: CollectRequest): Promise<Collected> {
  const { destDir, ctx, onProgress } = request
  const { handle, outputs } = request.snapshot
  const { files, skipped }: Collected = { files: [], skipped: [] }
  const used = new Set<string>([VERSION_FILES.taskRecord])
  let arrived = 0
  const meter = taskMeter()
  meter.admitOutputs(outputs.length)

  /** Link of the same output in a new answer; equal outputs are told apart by their position. */
  const freshUrl = async (output: ProviderOutput): Promise<string> => {
    const same = (o: ProviderOutput): boolean => o.role === output.role && o.label === output.label && o.format === output.format
    const fresh = (await request.refresh()).filter(same)
    const match = fresh[outputs.filter(same).indexOf(output)] ?? fresh[0]
    if (match === undefined) {
      throw failure('expired', 'The provider no longer offers this result file (it may have expired).', '服务商已不再提供该结果文件（可能已过期）。', 'この結果ファイルはプロバイダーから提供されなくなりました（期限切れの可能性があります）。')
    }
    return match.url
  }

  const unpack = async (output: ProviderOutput, name: string): Promise<CollectedFile[]> => {
    const inPlace = request.names === 'role' && output.primary
    const folder = inPlace ? destDir : path.join(destDir, uniqueName(storableName(path.parse(name).name) || 'archive', used))
    const archive = path.join(destDir, name)
    const budget = meter.zipBudget()
    let members: UnzippedMember[]
    let handled = { entries: 0, decodedBytes: 0 }
    try {
      members = await extractZip(archive, folder, { signal: ctx.signal, budget, report: (totals) => (handled = totals), log: ctx.log, ...(inPlace ? { taken: used } : {}) })
    } catch (thrown) {
      if (!inPlace) await removeTree(folder).catch(() => undefined)
      throw meter.translate(thrown, { zip: budget })
    } finally {
      meter.unpacked(handled.entries, handled.decodedBytes)
      await rm(archive, { force: true }).catch(() => undefined)
    }
    if (inPlace) for (const member of members) used.add(member.rel.split('/')[0]!.toLowerCase())
    // archives of Meshy and Hunyuan are OBJ packages
    const main = mainModelOf(members, request.names === 'link' ? ['obj', ...MODEL_FORMATS] : MODEL_FORMATS)
    if (main === undefined) ctx.log.warn('an archive contains no model file', { members: members.length })
    return members.map((member) => {
      const format = namedFormat(member.rel)
      const isMain = member === main
      return {
        role: isMain ? output.role : MODEL_FORMATS.includes(format) ? 'model_alt' : IMAGE_FORMATS.includes(format) ? 'texture' : 'other',
        primary: isMain && output.primary,
        path: path.join(folder, ...member.rel.split('/')),
        format,
        bytes: member.bytes,
        sha256: member.sha256,
        label: isMain ? output.label : path.posix.parse(member.rel).name
      }
    })
  }

  const fetchOutput = async (output: ProviderOutput, name: string): Promise<CollectedFile[]> => {
    const allowance = meter.downloadAllowance()
    const { bytes, sha256, urlExtension } = await ctx
      .download({
        url: output.url,
        dest: path.join(destDir, name),
        signal: ctx.signal,
        maxBytes: allowance,
        refreshUrl: () => freshUrl(output),
        onProgress: (p) => {
          if (request.progress === 'all') onProgress?.({ done: arrived + p.done, total: outputs.length === 1 ? p.total : null, retrying: p.retrying ?? null })
          else if (output.primary) onProgress?.(p)
        }
      })
      .catch((thrown: unknown) => {
        throw meter.translate(thrown, { downloadBytes: allowance })
      })
    meter.downloaded(bytes)
    arrived += bytes

    // a link can end in the wrong extension or in none
    const format = await formatOf(path.join(destDir, name), urlExtension)
    let stored = name
    if (format !== 'bin' && format !== namedFormat(name)) {
      used.delete(name.toLowerCase())
      stored = uniqueName(`${path.parse(name).name}.${format}`, used)
      await rename(path.join(destDir, name), path.join(destDir, stored))
    }
    if (format === 'zip') return unpack(output, stored)
    meter.stored()
    return [{ role: output.role, primary: output.primary, path: path.join(destDir, stored), format, bytes, sha256, label: output.label }]
  }

  const maySkip = (output: ProviderOutput): boolean =>
    output.role === 'thumbnail' || output.role === 'preview' || (request.spareModels.includes(output.role) && files.some((file) => file.primary))

  for (const output of [...outputs].sort((a, b) => Number(b.primary) - Number(a.primary))) {
    throwIfAborted(ctx.signal)
    const name = uniqueName(request.names === 'role' ? roleName(output) : linkName(output), used)
    try {
      files.push(...(await fetchOutput(output, name)))
    } catch (thrown) {
      const error = toAppError(thrown)
      const cause = detailsOf(error)['reason']
      if (ctx.signal.aborted || !maySkip(output) || SIZE_REFUSALS.includes(cause)) throw thrown
      used.delete(name.toLowerCase())
      meter.downloaded(await abandon(path.join(destDir, name)))
      const reason = typeof cause === 'string' ? `${error.kind}: ${cause}` : error.kind
      ctx.log.warn(`optional ${output.role} left out`, { label: output.label, reason })
      skipped.push({ role: output.role, label: output.label, format: output.format, reason })
    }
  }

  if (outputs.length > 0 && !files.some((file) => file.primary)) {
    throw fail(handle.provider, 'provider', 'The task finished, but the main model file is missing from the download.', {
      messageZh: '任务已完成，但下载结果中缺少主模型文件。',
      messageJa: 'タスクは完了しましたが、ダウンロードした結果にメインのモデルファイルがありません。',
      requestId: handle.taskId,
      retryable: false
    })
  }
  if (request.progress === 'main') {
    const bytes = files.reduce((sum, file) => sum + file.bytes, 0)
    onProgress?.({ done: bytes, total: bytes })
  }
  return { files, skipped }
}
