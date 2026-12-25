// Checks header and description of a model file before import. Geometry is read later.

import { close, fstat, open, read } from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { AppFailure, appError, detailsOf, isRecord } from '@shared/common'
import type { AppError, JsonObject } from '@shared/common'
import { inspectSideFiles, outsideFilesText, tooMuchText } from '../mesh/sideFiles'

const openFile = promisify(open)
const readFile = promisify(read)
const statFile = promisify(fstat)
const closeFile = promisify(close)

export type ImportFormat = 'glb' | 'gltf' | 'fbx' | 'obj'

const IMPORT_FORMATS: readonly string[] = ['glb', 'gltf', 'fbx', 'obj'] satisfies ImportFormat[]

export function isImportFormat(ext: string): ext is ImportFormat {
  return IMPORT_FORMATS.includes(ext)
}

export type ImportRefusal =
  | 'empty'
  | 'not_glb'
  | 'glb_version'
  | 'truncated'
  | 'json'
  | 'not_gltf'
  | 'missing_files'
  | 'outside_files'
  | 'too_large'
  | 'not_fbx'
  | 'not_obj'
  | 'no_geometry'

const SNIFF_BYTES = 64 * 1024
/** Larger descriptions go to the mesh worker unparsed. */
const JSON_MAX_BYTES = 64 * 1024 * 1024
const MISSING_SHOWN = 3

const GLB_MAGIC = 'glTF'
const GLB_JSON_CHUNK = 0x4e4f534a
const FBX_BINARY_MAGIC = 'Kaydara FBX Binary  '

const OBJ_STATEMENT =
  /^(v|vt|vn|vp|f|l|p|o|g|s|mg|mtllib|usemtl|usemap|maplib|cstype|deg|bmat|step|curv|curv2|surf|parm|trim|hole|scrv|sp|end|con|bevel|c_interp|d_interp|lod|shadow_obj|trace_obj|ctech|stech|call|csh)(\s|$)/

function refuse(reason: ImportRefusal, file: string, en: string, zh: string, ja: string, extra: Record<string, string | number | string[]> = {}): AppFailure {
  return new AppFailure(appError('invalid_input', en, { messageZh: zh, messageJa: ja, details: { reason, file: path.basename(file), ...extra } }))
}

function shown(file: string): string {
  const name = path.basename(file)
  return name.length <= 80 ? name : `${name.slice(0, 77)}…`
}

/** Readable GLB / glTF without a single vertex. */
export function noGeometryRefusal(file: string): AppFailure {
  return refuse(
    'no_geometry',
    file,
    `${shown(file)} contains no geometry (0 vertices), so there is nothing to import`,
    `${shown(file)} 中没有几何体（顶点数为 0），无法导入`,
    `${shown(file)} にはジオメトリがないため（頂点数 0）、インポートできません`
  )
}

/** Rewords the worker's refusal for the picked file. The parser's exception goes to `details.parser`. */
export function workerRefusal(file: string, error: AppError, cause?: unknown): AppFailure {
  const details: JsonObject = { ...detailsOf(error), file: path.basename(file) }
  if (details['reason'] === 'damaged') {
    details['parser'] = error.message
    return new AppFailure(
      appError('invalid_input', `${shown(file)} is damaged: the model data in it cannot be read. Export it again from the tool that made it.`, {
        messageZh: `${shown(file)} 已损坏，无法读取模型数据，请从原软件重新导出`,
        messageJa: `${shown(file)} は破損しており、モデルデータを読み取れません。元のソフトから書き出し直してください。`,
        details
      }),
      cause === undefined ? undefined : { cause }
    )
  }
  return new AppFailure(
    appError('invalid_input', `${shown(file)}: ${error.message}`, { messageZh: `${shown(file)}：${error.messageZh ?? error.message}`, messageJa: `${shown(file)}：` + (error.messageJa ?? error.message), details }),
    cause === undefined ? undefined : { cause }
  )
}

async function readAt(fd: number, position: number, length: number): Promise<Buffer> {
  const buffer = Buffer.alloc(length)
  let filled = 0
  while (filled < length) {
    const { bytesRead } = await readFile(fd, buffer, filled, length - filled, position + filled)
    if (bytesRead === 0) break
    filled += bytesRead
  }
  return filled === length ? buffer : buffer.subarray(0, filled)
}

function parseJson(bytes: Uint8Array): unknown {
  // some exporters write a byte-order mark
  const text = new TextDecoder('utf-8').decode(bytes)
  return JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text)
}

function isGltf(json: unknown): json is Record<string, unknown> {
  return isRecord(json) && isRecord(json['asset']) && typeof json['asset']['version'] === 'string'
}

async function sideFileRefusal(json: Record<string, unknown>, file: string): Promise<AppFailure | null> {
  const report = await inspectSideFiles(json, file)
  if (report.outside.length > 0) {
    const text = outsideFilesText(report.outside)
    return refuse('outside_files', file, `${shown(file)}: ${text.en}`, `${shown(file)}：${text.zh}`, `${shown(file)}：${text.ja}`, { outside: report.outside })
  }
  if (report.tooMuch !== null) {
    const text = tooMuchText(report.tooMuch)
    return refuse('too_large', file, `${shown(file)}: ${text.en}`, `${shown(file)}：${text.zh}`, `${shown(file)}：${text.ja}`)
  }
  return report.missing.length > 0 ? missingFilesRefusal(file, report.missing) : null
}

function missingFilesRefusal(file: string, missing: string[]): AppFailure {
  const named = missing.slice(0, MISSING_SHOWN).join(', ')
  const more = missing.length - MISSING_SHOWN
  const one = missing.length === 1
  return refuse(
    'missing_files',
    file,
    `${shown(file)} refers to ${one ? 'a file that is' : `${missing.length} files that are`} missing: ${named}${more > 0 ? ` and ${more} more` : ''}. Put ${one ? 'it' : 'them'} back next to the model and import again.`,
    `${shown(file)} 引用的文件不存在：${named}${more > 0 ? ` 等 ${missing.length} 个` : ''}。请将缺少的文件放回模型所在的文件夹后重新导入。`,
    `${shown(file)} が参照しているファイルが見つかりません：${named}${more > 0 ? ` ほか ${more} 件` : ''}。足りないファイルをモデルと同じフォルダーに戻してから、もう一度インポートしてください。`,
    { missing }
  )
}

async function checkGlb(file: string, fd: number, size: number): Promise<void> {
  const header = await readAt(fd, 0, Math.min(size, 20))
  if (header.length < 4 || header.toString('latin1', 0, 4) !== GLB_MAGIC) {
    throw refuse(
      'not_glb',
      file,
      `${shown(file)} is not a GLB model. It may be another kind of file with a .glb extension.`,
      `${shown(file)} 不是 GLB 模型，可能是修改了扩展名的其他文件`,
      `${shown(file)} は GLB モデルではありません。拡張子だけを変えた別のファイルの可能性があります。`
    )
  }
  const incomplete = (declared: number): AppFailure =>
    refuse(
      'truncated',
      file,
      `${shown(file)} is incomplete: ${declared} bytes expected, ${size} found. Download or copy it again.`,
      `${shown(file)} 不完整：应为 ${declared} 字节，实际为 ${size} 字节。请重新下载或复制。`,
      `${shown(file)} は不完全です。本来は ${declared} バイトですが、実際は ${size} バイトです。ダウンロードまたはコピーをやり直してください。`,
      { declared, size }
    )
  if (header.length < 20) throw incomplete(header.length >= 12 ? header.readUInt32LE(8) : 20)
  const version = header.readUInt32LE(4)
  if (version !== 2) {
    throw refuse(
      'glb_version',
      file,
      `${shown(file)} is glTF version ${version}; only glTF 2.0 can be imported. Export it again as glTF 2.0.`,
      `${shown(file)} 的 glTF 版本为 ${version}，仅支持 glTF 2.0，请重新导出`,
      `${shown(file)} の glTF バージョンは ${version} です。対応しているのは glTF 2.0 のみのため、書き出し直してください。`,
      { version }
    )
  }
  const declared = header.readUInt32LE(8)
  if (declared > size) throw incomplete(declared)
  const chunkLength = header.readUInt32LE(12)
  const damaged = (): AppFailure =>
    refuse(
      'json',
      file,
      `${shown(file)} is damaged: its glTF data cannot be read. Export it again from the tool that made it.`,
      `${shown(file)} 已损坏，无法读取 glTF 数据，请从原软件重新导出`,
      `${shown(file)} は破損しており、glTF データを読み取れません。元のソフトから書き出し直してください。`
    )
  if (header.readUInt32LE(16) !== GLB_JSON_CHUNK || chunkLength === 0) throw damaged()
  if (20 + chunkLength > size) throw incomplete(20 + chunkLength)
  if (chunkLength > JSON_MAX_BYTES) return
  let json: unknown
  try {
    json = parseJson(await readAt(fd, 20, chunkLength))
  } catch {
    throw damaged()
  }
  if (!isGltf(json)) throw damaged()
  const refusal = await sideFileRefusal(json, file)
  if (refusal !== null) throw refusal
}

async function checkGltf(file: string, fd: number, size: number): Promise<void> {
  const notGltf = (): AppFailure =>
    refuse(
      'not_gltf',
      file,
      `${shown(file)} is not a valid glTF 2.0 file`,
      `${shown(file)} 不是有效的 glTF 2.0 文件`,
      `${shown(file)} は有効な glTF 2.0 ファイルではありません`
    )
  if (size > JSON_MAX_BYTES) return
  let json: unknown
  try {
    json = parseJson(await readAt(fd, 0, size))
  } catch {
    throw notGltf()
  }
  if (!isGltf(json)) throw notGltf()
  const refusal = await sideFileRefusal(json, file)
  if (refusal !== null) throw refusal
}

async function checkFbx(file: string, fd: number, size: number): Promise<void> {
  const head = await readAt(fd, 0, Math.min(size, SNIFF_BYTES))
  // Binary files start with "Kaydara FBX Binary", two spaces, NUL. Text files start with the header node.
  if (head.length > FBX_BINARY_MAGIC.length && head.toString('latin1', 0, FBX_BINARY_MAGIC.length) === FBX_BINARY_MAGIC && head[FBX_BINARY_MAGIC.length] === 0) return
  if (!head.includes(0) && /FBXHeaderExtension\s*:|FBXVersion\s*:/.test(head.toString('latin1'))) return
  throw refuse(
    'not_fbx',
    file,
    `${shown(file)} is not a valid FBX file`,
    `${shown(file)} 不是有效的 FBX 文件`,
    `${shown(file)} は有効な FBX ファイルではありません`
  )
}

async function checkObj(file: string, fd: number, size: number): Promise<void> {
  const notObj = (): AppFailure =>
    refuse(
      'not_obj',
      file,
      `${shown(file)} is not a valid OBJ file`,
      `${shown(file)} 不是有效的 OBJ 文件`,
      `${shown(file)} は有効な OBJ ファイルではありません`
    )
  const head = await readAt(fd, 0, Math.min(size, SNIFF_BYTES))
  // NUL: binary or UTF-16
  if (head.includes(0)) throw notObj()
  const whole = head.length === size
  // skip a UTF-8 byte-order mark
  const text = head.subarray(head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf ? 3 : 0).toString('latin1')
  const lines = text.split(/\r\n|\r|\n/)
  // the last line may be cut off
  if (!whole) lines.pop()
  let statements = 0
  let known = 0
  let vertices = 0
  let continued = false
  for (const raw of lines) {
    const line = raw.trim()
    // a trailing backslash continues the statement on the next line
    const continuation = continued
    continued = line.endsWith('\\')
    if (continuation || line.length === 0 || line.startsWith('#')) continue
    statements++
    if (OBJ_STATEMENT.test(line)) known++
    if (/^v\s/.test(line)) vertices++
  }
  if (statements === 0) {
    if (whole) throw notObj()
    return
  }
  // exporters add statements of their own
  if (known * 2 < statements) throw notObj()
  if (whole && vertices === 0) throw notObj()
}

export async function assertModelFile(file: string, format: ImportFormat): Promise<void> {
  const fd = await openFile(file, 'r')
  try {
    const { size } = await statFile(fd)
    if (size === 0) throw refuse('empty', file, `${shown(file)} is empty (0 bytes)`, `${shown(file)} 是空文件（0 字节）`, `${shown(file)} は空のファイルです（0 バイト）`)
    switch (format) {
      case 'glb':
        return await checkGlb(file, fd, size)
      case 'gltf':
        return await checkGltf(file, fd, size)
      case 'fbx':
        return await checkFbx(file, fd, size)
      case 'obj':
        return await checkObj(file, fd, size)
    }
  } finally {
    await closeFile(fd).catch(() => undefined)
  }
}
