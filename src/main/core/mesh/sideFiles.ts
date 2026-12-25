// Buffers and images a .gltf refers to. They are read only from the model's folder or below, checked by written
// path and by real path (links resolved).

import { readFile, realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import { sameOrInside } from '@main/pathInside'

const SIDE_FILE_MAX_COUNT = 4096
export const SIDE_FILE_MAX_BYTES = 1024 * 1024 * 1024
export const SIDE_FILES_MAX_TOTAL_BYTES = 2 * 1024 * 1024 * 1024

const DOS_DEVICE_NAMES: ReadonlySet<string> = new Set(['con', 'prn', 'aux', 'nul', ...[1, 2, 3, 4, 5, 6, 7, 8, 9].flatMap((n) => [`com${n}`, `lpt${n}`])])

export type SideUri =
  | { kind: 'embedded'; uri: string; bytes: number }
  /** Not looked up yet. `relative` uses `/` and has no `.` / `..`. */
  | { kind: 'file'; uri: string; shown: string; relative: string }
  | { kind: 'remote'; uri: string; shown: string }
  | { kind: 'outside'; uri: string; shown: string }

function decoded(uri: string): string {
  try {
    return decodeURIComponent(uri)
  } catch {
    return uri
  }
}

function dataUriBytes(uri: string): number {
  const comma = uri.indexOf(',')
  if (comma === -1) return 0
  const payload = uri.length - comma - 1
  return /;base64$/i.test(uri.slice(0, comma)) ? Math.floor((payload * 3) / 4) : payload
}

/**
 * `outside` includes what Windows reads its own way: drives (`C:x`), roots (`/x`, `\\server\share`), streams
 * (`a.png:secret`), NUL, device names and segments ending in dots or spaces.
 */
export function classifySideUri(uri: string): SideUri {
  if (/^data:/i.test(uri)) return { kind: 'embedded', uri, bytes: dataUriBytes(uri) }
  const text = decoded(uri)
  const shown = text.length <= 120 ? text : `${text.slice(0, 117)}…`
  const scheme = /^([a-z][a-z0-9+.-]*):(\/\/)?/i.exec(uri)
  if (scheme !== null) {
    // Scheme + `//` = network. One letter is a drive, `file:` a local path.
    const name = (scheme[1] ?? '').toLowerCase()
    return scheme[2] !== undefined && name.length > 1 && name !== 'file' ? { kind: 'remote', uri, shown } : { kind: 'outside', uri, shown }
  }
  const slashed = text.replace(/\\/g, '/')
  if (slashed.length === 0 || slashed.includes('\0') || slashed.startsWith('/') || slashed.includes(':')) return { kind: 'outside', uri, shown }
  const kept: string[] = []
  for (const segment of slashed.split('/')) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') {
      if (kept.length === 0) return { kind: 'outside', uri, shown }
      kept.pop()
      continue
    }
    if (segment.endsWith('.') || segment.endsWith(' ')) return { kind: 'outside', uri, shown }
    if (DOS_DEVICE_NAMES.has((segment.split('.')[0] ?? '').trim().toLowerCase())) return { kind: 'outside', uri, shown }
    kept.push(segment)
  }
  if (kept.length === 0) return { kind: 'outside', uri, shown }
  return { kind: 'file', uri, shown, relative: kept.join('/') }
}

function sideUris(json: unknown): string[] {
  const uris = new Set<string>()
  if (typeof json !== 'object' || json === null) return []
  for (const key of ['buffers', 'images']) {
    const list = (json as Record<string, unknown>)[key]
    if (!Array.isArray(list)) continue
    for (const entry of list) {
      const uri: unknown = typeof entry === 'object' && entry !== null ? (entry as { uri?: unknown }).uri : undefined
      if (typeof uri === 'string' && uri.length > 0) uris.add(uri)
    }
  }
  return [...uris]
}

export type SideFileLookup =
  | { status: 'ok'; realPath: string; bytes: number }
  | { status: 'missing' }
  | { status: 'outside' }

export async function lookUpSideFile(baseDir: string, relative: string): Promise<SideFileLookup> {
  const target = path.resolve(baseDir, ...relative.split('/'))
  if (!sameOrInside(baseDir, target)) return { status: 'outside' }
  let realBase: string
  let realTarget: string
  try {
    realBase = await realpath(baseDir)
    realTarget = await realpath(target)
  } catch {
    return { status: 'missing' }
  }
  if (!sameOrInside(realBase, realTarget)) return { status: 'outside' }
  const info = await stat(realTarget).catch(() => null)
  if (info === null || !info.isFile()) return { status: 'missing' }
  return { status: 'ok', realPath: realTarget, bytes: info.size }
}

export interface SideFileReport {
  files: Map<string, string>
  missing: string[]
  remote: string[]
  outside: string[]
  tooMuch: { what: 'count'; count: number } | { what: 'bytes'; bytes: number; name: string | null } | null
}

export async function inspectSideFiles(json: unknown, modelFile: string): Promise<SideFileReport> {
  const report: SideFileReport = { files: new Map(), missing: [], remote: [], outside: [], tooMuch: null }
  const uris = sideUris(json)
  if (uris.length > SIDE_FILE_MAX_COUNT) {
    report.tooMuch = { what: 'count', count: uris.length }
    return report
  }
  const baseDir = path.dirname(modelFile)
  let total = 0
  for (const uri of uris) {
    const ref = classifySideUri(uri)
    if (ref.kind === 'embedded') {
      total += ref.bytes
    } else if (ref.kind === 'remote') {
      report.remote.push(ref.shown)
    } else if (ref.kind === 'outside') {
      report.outside.push(ref.shown)
    } else {
      const found = await lookUpSideFile(baseDir, ref.relative)
      if (found.status === 'missing') report.missing.push(ref.shown)
      else if (found.status === 'outside') report.outside.push(ref.shown)
      else {
        if (found.bytes > SIDE_FILE_MAX_BYTES && report.tooMuch === null) report.tooMuch = { what: 'bytes', bytes: found.bytes, name: ref.shown }
        total += found.bytes
        report.files.set(uri, found.realPath)
      }
    }
  }
  if (total > SIDE_FILES_MAX_TOTAL_BYTES && report.tooMuch === null) report.tooMuch = { what: 'bytes', bytes: total, name: null }
  return report
}

/** `uri` → bytes, the "resources" shape of glTF readers. Size limits are checked again. */
export async function readSideFiles(report: SideFileReport): Promise<Record<string, Uint8Array<ArrayBuffer>>> {
  const resources: Record<string, Uint8Array<ArrayBuffer>> = {}
  let total = 0
  for (const [uri, realPath] of report.files) {
    const data = await readFile(realPath)
    total += data.byteLength
    if (data.byteLength > SIDE_FILE_MAX_BYTES || total > SIDE_FILES_MAX_TOTAL_BYTES) {
      throw new Error(`a side file grew past the size that is read (${uri})`)
    }
    resources[uri] = new Uint8Array(data.buffer as ArrayBuffer, data.byteOffset, data.byteLength)
  }
  return resources
}

const NAMES_SHOWN = 3

export function outsideFilesText(outside: readonly string[]): { en: string; zh: string; ja: string } {
  const one = outside.length === 1
  const more = outside.length - NAMES_SHOWN
  const named = outside.slice(0, NAMES_SHOWN)
  return {
    en: `The model refers to ${one ? 'a file' : `${outside.length} files`} outside its own folder, which cannot be read: ${named.join(', ')}${more > 0 ? ` and ${more} more` : ''}. Export the model as a single GLB and try again`,
    zh: `模型引用了所在文件夹之外的文件，无法读取：${named.join('、')}${more > 0 ? ` 等 ${outside.length} 个` : ''}。请将模型导出为单个 GLB 后重试`,
    ja: `モデルが、モデルのフォルダーの外にあるファイルを参照しているため、読み込めません：${named.join('、')}${more > 0 ? ` ほか ${more} 件` : ''}。モデルを 1 つの GLB として書き出してから、もう一度お試しください`
  }
}

export function tooMuchText(tooMuch: NonNullable<SideFileReport['tooMuch']>): { en: string; zh: string; ja: string } {
  if (tooMuch.what === 'count') {
    return {
      en: `The model refers to ${tooMuch.count} separate files, over the limit of ${SIDE_FILE_MAX_COUNT}. Export it as a single GLB and try again`,
      zh: `模型引用了 ${tooMuch.count} 个外部文件，超过上限（${SIDE_FILE_MAX_COUNT} 个），请导出为单个 GLB 后重试`,
      ja: `モデルが ${tooMuch.count} 個の外部ファイルを参照しており、上限（${SIDE_FILE_MAX_COUNT} 個）を超えています。1 つの GLB として書き出してから、もう一度お試しください`
    }
  }
  const gib = (bytes: number): string => (bytes / (1024 * 1024 * 1024)).toFixed(1)
  const which = tooMuch.name === null ? '' : `: ${tooMuch.name}`
  return {
    en: `The files the model refers to are over the size limit (${gib(tooMuch.bytes)} GB${which}). Reduce the textures or the geometry and try again`,
    zh: `模型引用的文件超过大小上限（${gib(tooMuch.bytes)} GB${tooMuch.name === null ? '' : `：${tooMuch.name}`}），请缩小贴图或减面后重试`,
    ja: `モデルが参照するファイルが、サイズの上限を超えています（${gib(tooMuch.bytes)} GB${tooMuch.name === null ? '' : `：${tooMuch.name}`}）。テクスチャを小さくするか、ポリゴン数を減らしてからお試しください`
  }
}
