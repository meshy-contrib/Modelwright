// Written GLBs are uncompressed: Unity's glTFast needs an extra package for every compression extension.

import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { Format, Logger, NodeIO, VERSION, Verbosity } from '@gltf-transform/core'
import type { Document, JSONDocument, ReaderContext, Texture, WriterContext } from '@gltf-transform/core'
import { ALL_EXTENSIONS, EXTTextureAVIF, EXTTextureWebP } from '@gltf-transform/extensions'
import { dequantize, metalRough } from '@gltf-transform/functions'
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer'
import { AppFailure, appError } from '@shared/common'
import { samePath } from '@main/pathInside'
import { inspectSideFiles, outsideFilesText, readSideFiles, tooMuchText } from '@main/core/mesh/sideFiles'
import type { SideFileReport } from '@main/core/mesh/sideFiles'
import type { MeshUnreadableReason } from '@main/core/mesh/types'
import { fail, toWorkerError } from './errors'

const STORAGE_EXTENSIONS = new Set(['KHR_draco_mesh_compression', 'EXT_meshopt_compression', 'KHR_meshopt_compression', 'KHR_mesh_quantization'])

const QUIET = new Logger(Verbosity.SILENT)

const GLB_MAGIC = 0x46546c67
const CHUNK_JSON = 0x4e4f534a
const CHUNK_BIN = 0x004e4942

/**
 * glTF-Transform writes a WebP / AVIF texture without its core PNG / JPEG `source`. This restores the fallback while
 * the picture still has the bytes it was read with.
 */
class CoreFallbacks {
  /** image index of the extension's picture → image index of its fallback */
  private pairs: Array<[number, number]> = []
  private readonly fallbacks = new Map<Texture, { core: Texture; bytes: Uint8Array | null }>()

  constructor(
    private readonly extensionName: string,
    private readonly mimeType: string
  ) {}

  private sourceOf(textureDef: { extensions?: unknown }): unknown {
    return (textureDef.extensions as Record<string, { source?: unknown }> | undefined)?.[this.extensionName]?.source
  }

  preread(context: ReaderContext): void {
    this.pairs = []
    for (const textureDef of context.jsonDoc.json.textures ?? []) {
      const own = this.sourceOf(textureDef)
      const core = textureDef.source
      if (typeof own === 'number' && typeof core === 'number' && own !== core) this.pairs.push([own, core])
    }
  }

  read(context: ReaderContext): void {
    for (const [own, core] of this.pairs) {
      const ownTexture = context.textures[own]
      const coreTexture = context.textures[core]
      if (ownTexture === undefined || coreTexture === undefined || this.fallbacks.has(ownTexture)) continue
      this.fallbacks.set(ownTexture, { core: coreTexture, bytes: ownTexture.getImage() })
    }
    this.pairs = []
  }

  write(context: WriterContext): void {
    const textureDefs = context.jsonDoc.json.textures ?? []
    for (const [own, { core, bytes }] of this.fallbacks) {
      if (own.isDisposed() || core.isDisposed() || own.getImage() !== bytes || own.getMimeType() !== this.mimeType) continue
      if (core.getMimeType() !== 'image/png' && core.getMimeType() !== 'image/jpeg') continue
      const ownIndex = context.imageIndexMap.get(own)
      const coreIndex = context.imageIndexMap.get(core)
      if (ownIndex === undefined || coreIndex === undefined) continue
      for (const textureDef of textureDefs) {
        if (this.sourceOf(textureDef) === ownIndex && textureDef.source === undefined) textureDef.source = coreIndex
      }
    }
  }
}

class EXTTextureWebPWithFallback extends EXTTextureWebP {
  private readonly kept = new CoreFallbacks('EXT_texture_webp', 'image/webp')

  override preread(context: ReaderContext): this {
    this.kept.preread(context)
    return super.preread(context)
  }

  override read(context: ReaderContext): this {
    this.kept.read(context)
    return super.read(context)
  }

  override write(context: WriterContext): this {
    super.write(context)
    this.kept.write(context)
    return this
  }
}

class EXTTextureAVIFWithFallback extends EXTTextureAVIF {
  private readonly kept = new CoreFallbacks('EXT_texture_avif', 'image/avif')

  override preread(context: ReaderContext): this {
    this.kept.preread(context)
    return super.preread(context)
  }

  override read(context: ReaderContext): this {
    this.kept.read(context)
    return super.read(context)
  }

  override write(context: WriterContext): this {
    super.write(context)
    this.kept.write(context)
    return this
  }
}

const WORKER_EXTENSIONS = [
  ...ALL_EXTENSIONS.filter((extension) => extension !== EXTTextureWebP && extension !== EXTTextureAVIF),
  EXTTextureWebPWithFallback,
  EXTTextureAVIFWithFallback
]

let ioPromise: Promise<NodeIO> | undefined
let dracoPromise: Promise<string | null> | undefined

export function getIO(): Promise<NodeIO> {
  ioPromise ??= (async () => {
    await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready])
    const io = new NodeIO().registerExtensions(WORKER_EXTENSIONS)
    io.setLogger(QUIET)
    io.registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder })
    return io
  })()
  return ioPromise
}

/** Loaded on the first Draco file. Resolves to null, or to the reason the decoder could not be loaded. */
function ensureDraco(io: NodeIO): Promise<string | null> {
  dracoPromise ??= (async () => {
    try {
      const { default: draco3d } = await import('draco3dgltf')
      io.registerDependencies({ 'draco3d.decoder': await draco3d.createDecoderModule() })
      return null
    } catch (cause) {
      return cause instanceof Error ? cause.message : String(cause)
    }
  })()
  return dracoPromise
}

export interface LoadedModel {
  doc: Document
  bytes: Uint8Array
  isGlb: boolean
}

const MISSING_SHOWN = 3

function unreadable(reason: MeshUnreadableReason, file: string, message: string, messageZh: string, messageJa: string, extra: Record<string, string | number | string[]> = {}): Error {
  return fail('invalid_input', message, messageZh, messageJa, { file, reason, ...extra })
}

function truncated(file: string, extra: Record<string, number>): Error {
  return unreadable('truncated', file, 'The GLB file is incomplete. Download or copy it again', 'GLB 文件不完整，请重新下载或复制', 'GLB ファイルが不完全です。もう一度ダウンロードまたはコピーしてください', extra)
}

function damagedGlb(file: string, problem: string): Error {
  return unreadable('json', file, 'The GLB file is damaged and cannot be read', 'GLB 文件已损坏，无法读取', 'GLB ファイルが破損しているため、読み込めません', { problem })
}

function notGltf(file: string, problem: string): Error {
  return unreadable('not_gltf', file, 'This is not a valid glTF file', '不是有效的 glTF 模型文件', '有効な glTF モデルファイルではありません', { problem })
}

function startsWithGlbMagic(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x67 && bytes[1] === 0x6c && bytes[2] === 0x54 && bytes[3] === 0x46
}

function parseJsonObject(text: string): { json: Record<string, unknown> } | { problem: string } {
  try {
    const json: unknown = JSON.parse(text)
    if (typeof json !== 'object' || json === null || Array.isArray(json)) return { problem: 'it is not a JSON object' }
    return { json: json as Record<string, unknown> }
  } catch (cause) {
    return { problem: cause instanceof Error ? cause.message : String(cause) }
  }
}

function looksLikeGltfJson(bytes: Uint8Array): boolean {
  // skip a byte-order mark
  let at = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0
  while (at < bytes.length && (bytes[at] === 0x20 || bytes[at] === 0x09 || bytes[at] === 0x0a || bytes[at] === 0x0d)) at++
  if (bytes[at] !== 0x7b) return false
  const parsed = parseJsonObject(new TextDecoder().decode(bytes))
  if ('problem' in parsed) return false
  const asset = parsed.json['asset']
  return typeof asset === 'object' && asset !== null && typeof (asset as { version?: unknown }).version === 'string'
}

interface Container {
  isGlb: boolean
  json: Record<string, unknown>
}

/** Checks header and description first because the reader has one error text for every cause. */
function openContainer(bytes: Uint8Array, file: string): Container {
  if (bytes.length === 0) {
    throw unreadable('empty', file, 'The model file is empty (0 bytes)', '模型文件为空（0 字节）', 'モデルファイルが空です（0 バイト）')
  }
  if (!startsWithGlbMagic(bytes)) {
    if (path.extname(file).toLowerCase() !== '.gltf') {
      if (looksLikeGltfJson(bytes)) {
        throw unreadable(
          'not_glb',
          file,
          'This file is really a .gltf. Rename it to .gltf and keep its .bin and texture files in the same folder',
          '该文件实际为 .gltf 格式。请将扩展名改为 .gltf，并将 .bin / 贴图文件放在同一文件夹中',
          'このファイルの中身は .gltf 形式です。拡張子を .gltf に変更し、.bin とテクスチャのファイルを同じフォルダーに置いてください'
        )
      }
      throw unreadable('not_glb', file, 'This is not a GLB / glTF model file, so it cannot be processed locally', '不是 GLB / glTF 模型文件，无法在本地处理', 'GLB / glTF のモデルファイルではないため、ローカルで処理できません')
    }
    const parsed = parseJsonObject(new TextDecoder().decode(bytes))
    if ('problem' in parsed) {
      throw notGltf(file, parsed.problem)
    }
    return { isGlb: false, json: parsed.json }
  }

  // GLB: 12-byte header, then a JSON chunk and (usually) one binary chunk, each with an 8-byte header
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.length < 12) {
    throw truncated(file, { size: bytes.length })
  }
  const version = view.getUint32(4, true)
  if (version !== 2) {
    throw unreadable('glb_version', file, `GLB version ${version} is not supported. Export the model as glTF 2.0`, `不支持 GLB 版本 ${version}，请导出为 glTF 2.0`, `GLB バージョン ${version} には対応していません。glTF 2.0 で書き出してください`, { version })
  }
  const declared = view.getUint32(8, true)
  if (declared > bytes.length) {
    throw truncated(file, { declared, size: bytes.length })
  }
  if (bytes.length < 20) {
    throw truncated(file, { size: bytes.length })
  }
  const jsonLength = view.getUint32(12, true)
  if (view.getUint32(16, true) !== CHUNK_JSON) {
    throw damagedGlb(file, 'the first chunk is not JSON')
  }
  if (20 + jsonLength > bytes.length) {
    throw truncated(file, { size: bytes.length })
  }
  const parsed = parseJsonObject(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLength)))
  if ('problem' in parsed) {
    throw damagedGlb(file, parsed.problem)
  }
  // the binary chunk holds the first buffer unless that has a `uri`
  const buffers = Array.isArray(parsed.json['buffers']) ? (parsed.json['buffers'] as unknown[]) : []
  const first = buffers[0]
  if (typeof first === 'object' && first !== null && (first as { uri?: unknown }).uri === undefined) {
    const needed = Number((first as { byteLength?: unknown }).byteLength)
    const at = 20 + jsonLength
    const has = at + 8 <= bytes.length && view.getUint32(at + 4, true) === CHUNK_BIN ? view.getUint32(at, true) : null
    if (Number.isFinite(needed) && needed > 0 && (has === null || has < needed || at + 8 + has > bytes.length)) {
      throw truncated(file, { size: bytes.length })
    }
  }
  return { isGlb: true, json: parsed.json }
}

function assertGltf(json: Record<string, unknown>, file: string): void {
  const asset = json['asset']
  const version = typeof asset === 'object' && asset !== null ? (asset as { version?: unknown }).version : undefined
  if (typeof version !== 'string') {
    throw notGltf(file, 'no asset.version')
  }
  if (!version.startsWith('2.')) {
    throw unreadable('not_gltf', file, `glTF ${version} is not supported. Export the model as glTF 2.0`, `不支持 glTF ${version}，请导出为 glTF 2.0`, `glTF ${version} には対応していません。glTF 2.0 で書き出してください`)
  }
}

/** Side files come from the model's own folder (`@main/core/mesh/sideFiles`), web addresses count as missing. */
async function checkedSideFiles(json: Record<string, unknown>, file: string): Promise<SideFileReport> {
  const report = await inspectSideFiles(json, file)
  if (report.outside.length > 0) {
    const text = outsideFilesText(report.outside)
    throw new AppFailure(appError('invalid_input', text.en, { messageZh: text.zh, messageJa: text.ja, details: { file, reason: 'outside_files', outside: report.outside } }))
  }
  if (report.tooMuch !== null) {
    const text = tooMuchText(report.tooMuch)
    throw new AppFailure(appError('invalid_input', text.en, { messageZh: text.zh, messageJa: text.ja, details: { file, reason: 'too_large' } }))
  }
  const missing = [...report.remote, ...report.missing]
  if (missing.length > 0) {
    const named = missing.slice(0, MISSING_SHOWN).join(', ')
    const more = missing.length - MISSING_SHOWN
    const online = report.missing.length === 0
    throw unreadable(
      'missing_files',
      file,
      online ? `The model refers to ${missing.length === 1 ? 'a file' : `${missing.length} files`} on the network, which cannot be read: ${named}${more > 0 ? ` and ${more} more` : ''}. Save ${missing.length === 1 ? 'it' : 'them'} next to the model and refer to ${missing.length === 1 ? 'it' : 'them'} by file name, or export the model as GLB` : `${missing.length === 1 ? 'A file the model refers to is missing' : `${missing.length} files the model refers to are missing`}: ${named}${more > 0 ? ` and ${more} more` : ''}. Put ${missing.length === 1 ? 'it' : 'them'} in the model’s folder and try again`,
      online ? `模型引用了网络上的文件，无法读取：${missing.slice(0, MISSING_SHOWN).join('、')}${more > 0 ? ` 等 ${missing.length} 个` : ''}。请将文件保存到模型所在的文件夹并改用文件名引用，或导出为 GLB 后重试` : `模型引用的文件缺失：${missing.slice(0, MISSING_SHOWN).join('、')}${more > 0 ? ` 等 ${missing.length} 个` : ''}。请将缺失的文件放入模型所在的文件夹后重试`,
      online ? `モデルがネットワーク上のファイルを参照しているため、読み込めません（${missing.length} 件）：${named}。ファイルをモデルと同じフォルダーに保存してファイル名で参照するか、GLB で書き出してからもう一度お試しください` : `モデルが参照しているファイルがありません（${missing.length} 件）：${named}。モデルと同じフォルダーに入れてから、もう一度お試しください`,
      { missing }
    )
  }
  return report
}

/** Throws `io`, `invalid_input` with `details.reason`, or `unsupported` (unknown required extension, Draco). */
export async function readModel(file: string): Promise<LoadedModel> {
  let bytes: Uint8Array
  try {
    bytes = await readFile(file)
  } catch (cause) {
    throw fail('io', `Could not read the model file. Check that it exists and is not in use: ${toWorkerError(cause).message}`, '无法读取模型文件，请确认文件存在且未被占用', 'モデルファイルを読み込めませんでした。ファイルが存在し、使用中でないことを確認してください', { file })
  }
  const { isGlb, json } = openContainer(bytes, file)
  assertGltf(json, file)
  const sideFiles = await checkedSideFiles(json, file)
  const io = await getIO()
  const extensions = json['extensionsUsed']
  if (Array.isArray(extensions) && extensions.includes('KHR_draco_mesh_compression')) {
    const reason = await ensureDraco(io)
    if (reason !== null) {
      throw fail('unsupported', `The model uses Draco compression and the decoder could not be loaded, so it cannot be processed locally: ${reason}`, '该模型使用 Draco 压缩，解码组件无法加载，无法在本地处理', 'このモデルは Draco 圧縮を使っていますが、デコーダーを読み込めないため、ローカルで処理できません', {
        file
      })
    }
  }
  let doc: Document
  try {
    // readJSON with the checked side files: by path the reader resolves every `uri` itself
    doc = isGlb ? await io.readBinary(bytes) : await io.readJSON({ json: json as unknown as JSONDocument['json'], resources: await readSideFiles(sideFiles) })
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause)
    if (/required extension/i.test(message)) {
      const needed = message.match(/\b(?:KHR|EXT|[A-Z]{2,})_\w+/)?.[0] ?? message
      throw fail('unsupported', `The model uses a glTF extension that is not supported: ${message}`, `该模型使用了不支持的 glTF 扩展：${needed}`, `このモデルは、対応していない glTF 拡張機能を使っています：${needed}`, { file })
    }
    throw unreadable('damaged', file, `The model file is damaged or malformed and cannot be read: ${message}`, '模型文件已损坏或格式不正确，无法解析', 'モデルファイルが破損しているか、形式が正しくないため、解析できません')
  }
  doc.setLogger(QUIET)
  return { doc, bytes, isGlb }
}

export async function decodeStorage(doc: Document): Promise<void> {
  const used = doc.getRoot().listExtensionsUsed()
  try {
    if (used.some((e) => e.extensionName === 'KHR_mesh_quantization')) await doc.transform(dequantize())
    // specular-glossiness keeps its maps inside the extension
    if (used.some((e) => e.extensionName === 'KHR_materials_pbrSpecularGlossiness')) await doc.transform(metalRough())
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause)
    throw fail('invalid_input', `The model data cannot be decoded; the file may be damaged: ${message}`, '模型数据无法解码，文件可能已损坏', 'モデルデータをデコードできません。ファイルが破損している可能性があります', { reason: 'damaged' })
  }
  for (const extension of doc.getRoot().listExtensionsUsed()) {
    if (STORAGE_EXTENSIONS.has(extension.extensionName)) extension.dispose()
  }
}

/** Replaces `io.writeBinary`, which stamps glTF-Transform's name into `asset.generator`. */
async function toGlbBytes(doc: Document, generator: string | null = null): Promise<Uint8Array> {
  const io = await getIO()
  // a GLB has one binary chunk, but a .gltf may have one Buffer per .bin file
  const [first, ...others] = doc.getRoot().listBuffers()
  if (first !== undefined && others.length > 0) {
    for (const accessor of doc.getRoot().listAccessors()) accessor.setBuffer(first)
    for (const other of others) other.dispose()
  }
  const { json, resources } = await io.writeJSON(doc, { format: Format.GLB })
  if (generator !== null) json.asset.generator = `${generator} (glTF-Transform ${VERSION.replace(/^v/, '')})`
  const bin = Object.values(resources)[0] ?? new Uint8Array(0)
  if (Object.keys(resources).length > 1) throw new Error('GLB writer: more than one binary resource')
  const jsonBytes = new TextEncoder().encode(JSON.stringify(json))
  const jsonLength = Math.ceil(jsonBytes.length / 4) * 4
  const binLength = Math.ceil(bin.byteLength / 4) * 4
  const total = 12 + 8 + jsonLength + (binLength > 0 ? 8 + binLength : 0)
  const out = new Uint8Array(total)
  const view = new DataView(out.buffer)
  view.setUint32(0, GLB_MAGIC, true)
  view.setUint32(4, 2, true)
  view.setUint32(8, total, true)
  view.setUint32(12, jsonLength, true)
  view.setUint32(16, CHUNK_JSON, true)
  // JSON is padded with spaces, the binary chunk with zeros
  out.fill(0x20, 20, 20 + jsonLength)
  out.set(jsonBytes, 20)
  if (binLength > 0) {
    const o = 20 + jsonLength
    view.setUint32(o, binLength, true)
    view.setUint32(o + 4, CHUNK_BIN, true)
    out.set(bin, o + 8)
  }
  return out
}

export async function writeGlb(doc: Document, file: string, generator: string | null = null): Promise<Uint8Array> {
  const bytes = await toGlbBytes(doc, generator)
  await writeFile(file, bytes)
  return bytes
}

export async function readGlbBytes(bytes: Uint8Array): Promise<Document> {
  const io = await getIO()
  const doc = await io.readBinary(bytes)
  doc.setLogger(QUIET)
  return doc
}

/** Throws if an output is the input or lands beside a multi-file .gltf. `ownFolder`: beside any input. */
export function assertInputUntouched(inputPath: string, outputDir: string, outputFiles: readonly string[], ownFolder = false): void {
  if (outputFiles.some((file) => samePath(file, inputPath))) {
    throw fail('invalid_input', 'The output would overwrite the input model. Choose another output folder or name', '输出会覆盖输入的模型文件，请更换输出目录或名称', '出力すると入力モデルのファイルが上書きされます。出力先のフォルダーか名前を変更してください', {
      file: inputPath
    })
  }
  const beside = samePath(path.dirname(inputPath), outputDir)
  if (beside && (ownFolder || path.extname(inputPath).toLowerCase() === '.gltf')) {
    throw fail('invalid_input', 'The output folder cannot be the folder of the input model. Choose another one', '输出目录不能是输入模型所在的文件夹，请另选输出目录', '入力モデルのあるフォルダーは出力先にできません。別のフォルダーを選んでください', {
      file: inputPath
    })
  }
}
