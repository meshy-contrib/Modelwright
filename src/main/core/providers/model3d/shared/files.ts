import { open, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { AppFailure, failure, messageOf } from '@shared/common'
import type { IsoDateTime, JsonObject, JsonValue, Logger } from '@shared/common'
import { VERSION_FILES } from '@shared/domain/asset'
import type { CollectedFile, ProviderOutput, TaskSnapshot } from '@shared/domain/provider'
import { ioFailure } from '@main/core/library/errors'
import { sha256Hex } from '@main/core/library/fsx'
import { extensionOf } from '@main/core/library/paths'
import { isArchiveTooLarge, unzipToFolder } from './unzip'
import type { UnzipOptions, UnzippedMember } from './unzip'

export function urlWithoutQuery(url: string): string {
  try {
    const u = new URL(url)
    return `${u.protocol}//${u.host}${u.pathname}`
  } catch {
    return '<invalid url>'
  }
}

/** null for a missing or empty link. Plain http passes, the downloader refuses it (net/limits.ts). */
export function httpUrl(value: unknown): string | null {
  return typeof value === 'string' && /^https?:\/\//i.test(value) ? value : null
}

/** Copy of a JSON value with `change` applied to every string in it. */
export function mapStrings(value: JsonValue, change: (text: string) => string): JsonValue {
  if (typeof value === 'string') return change(value)
  if (Array.isArray(value)) return value.map((item) => mapStrings(item, change))
  if (value !== null && typeof value === 'object') {
    const out: JsonObject = {}
    for (const [key, child] of Object.entries(value)) out[key] = mapStrings(child, change)
    return out
  }
  return value
}

export function withoutUrlQueries(value: JsonValue): JsonValue {
  return mapStrings(value, (text) => (httpUrl(text) === null ? text : urlWithoutQuery(text)))
}

// formats

/** Tested on the first 32 bytes. OBJ, MTL, ASCII FBX / STL and glTF JSON are text and have no signature. */
const SIGNATURES: ReadonlyArray<readonly [format: string, signature: RegExp]> = [
  ['glb', /^glTF/],
  ['fbx', /^Kaydara FBX Binary/],
  ['zip', /^PK(\x03\x04|\x05\x06)/],
  ['png', /^\x89PNG/],
  ['jpg', /^\xff\xd8\xff/],
  ['webp', /^RIFF[^]{4}WEBP/],
  ['gif', /^GIF8/],
  ['mp4', /^[^]{4}ftyp/],
  ['blend', /^BLENDER/],
  ['ply', /^ply[\r\n]/]
]
const ZIP_BASED_FORMATS: readonly string[] = ['usdz', '3mf']

/** Format by extension, `bin` without one. */
export function namedFormat(name: string): string {
  const ext = extensionOf(name)
  return ext === 'jpeg' ? 'jpg' : ext || 'bin'
}

/** Format by content, else by extension. `linkExtension`: for a file whose name has none. */
export async function formatOf(file: string, linkExtension: string | null): Promise<string> {
  const handle = await open(file, 'r')
  let head: string
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(32), 0, 32, 0)
    head = buffer.toString('latin1', 0, bytesRead)
  } finally {
    await handle.close()
  }
  const own = namedFormat(file)
  const named = own === 'bin' && linkExtension !== null ? linkExtension : own
  const found = SIGNATURES.find(([, signature]) => signature.test(head))?.[0]
  return found === undefined || (found === 'zip' && ZIP_BASED_FORMATS.includes(named)) ? named : found
}

// archives

const RESERVED_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i
/** NTFS allows 255; leaves room for a `_2` suffix. */
const MAX_NAME_LENGTH = 180

/** Replaces only what Win32 cannot store: OBJ, MTL and textures refer to each other by file name. */
export function storableName(raw: string): string {
  let name = raw.replace(/[<>:"|?*\\/\u0000-\u001f]/g, '_').replace(/[. ]+$/, '')
  if (RESERVED_NAME.test(name)) name = `_${name}`
  if (name.length > MAX_NAME_LENGTH) {
    const dot = name.lastIndexOf('.')
    const ext = dot > 0 && name.length - dot <= 16 ? name.slice(dot) : ''
    name = name.slice(0, MAX_NAME_LENGTH - ext.length) + ext
  }
  return name
}

/** Names without the UTF-8 flag arrive as Latin-1; Linux archives often hold UTF-8 without setting it. */
function memberName(name: string): string {
  if (/[^\u0000-\u00ff]/.test(name) || !/[\u0080-\u00ff]/.test(name)) return name
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(name, 'latin1'))
  } catch {
    return name
  }
}

/** Zip-slip check; changed segments are added to `renamed` (original -> stored). */
function safeMemberPath(name: string, renamed: Map<string, string>): string | null {
  const segments = name.replace(/\\/g, '/').split('/').filter((segment) => segment !== '' && segment !== '.')
  if (segments.length === 0 || segments.some((segment) => segment === '..' || segment.includes(':'))) return null
  // added by macOS
  if (segments.some((segment) => segment === '__MACOSX' || segment === '.DS_Store' || segment.startsWith('._'))) return null
  return segments
    .map((segment) => {
      const stored = storableName(segment) || '_'
      if (stored !== segment) renamed.set(segment, stored)
      return stored
    })
    .join('/')
}

const NAME_REFERENCE: Record<string, RegExp> = {
  obj: /^[ \t]*mtllib[ \t]/i,
  mtl: /^[ \t]*(map_\w+|bump|disp|decal|refl|norm)[ \t]/i
}

/** Points `mtllib` / `map_*` lines at renamed members. Latin-1 round trip keeps the other bytes. */
function followRenames(data: Buffer, reference: RegExp, renamed: ReadonlyMap<string, string>): Buffer {
  const pairs = [...renamed].map(([from, to]) => [Buffer.from(from, 'utf8').toString('latin1'), Buffer.from(to, 'utf8').toString('latin1')] as const)
  const chunks: Buffer[] = []
  let copied = 0
  let start = 0
  while (start < data.length) {
    const newline = data.indexOf(0x0a, start)
    const end = newline === -1 ? data.length : newline
    // most lines of a large OBJ are `v` and `f`, only possible first letters are decoded
    if ('mMbBdDrRnN \t'.includes(String.fromCharCode(data[start] ?? 0))) {
      const line = data.toString('latin1', start, end)
      if (reference.test(line)) {
        const next = pairs.reduce((text, [from, to]) => text.split(from).join(to), line)
        if (next !== line) {
          chunks.push(data.subarray(copied, start), Buffer.from(next, 'latin1'))
          copied = end
        }
      }
    }
    start = end + 1
  }
  return chunks.length === 0 ? data : Buffer.concat([...chunks, data.subarray(copied)])
}

/**
 * Unpacks into `destDir`, keeping sub-folders (OBJ / MTL use relative paths).
 * `taken`: lower-case paths that are occupied, members landing there are skipped.
 */
export async function extractZip(
  zipFile: string,
  destDir: string,
  { taken, log, ...options }: Omit<UnzipOptions, 'place'> & { taken?: ReadonlySet<string>; log: Logger }
): Promise<UnzippedMember[]> {
  const renamed = new Map<string, string>()
  let skipped = 0
  let members: UnzippedMember[]
  try {
    members = await unzipToFolder(zipFile, destDir, {
      ...options,
      place: (name) => {
        const rel = safeMemberPath(memberName(name), renamed)
        if (rel !== null && taken?.has(rel.toLowerCase()) !== true) return rel
        skipped += 1
        return null
      }
    })
  } catch (thrown) {
    if (options.signal?.aborted === true || isArchiveTooLarge(thrown)) throw thrown
    const known = ioFailure(thrown, 'Unpacking the result')
    if (known instanceof AppFailure) throw known
    const reason = messageOf(thrown)
    throw failure('io', "Could not unpack the provider's archive", '无法解压服务商返回的压缩包', 'プロバイダーから返された圧縮ファイルを展開できませんでした', { details: { reason } })
  }
  if (skipped > 0) log.warn(`skipped ${skipped} archive member(s)`)
  if (renamed.size > 0) {
    log.warn(`renamed ${renamed.size} archive member(s) for Windows`)
    for (const member of members) {
      const reference = NAME_REFERENCE[extensionOf(member.rel)]
      if (reference === undefined) continue
      const file = path.join(destDir, ...member.rel.split('/'))
      const before = await readFile(file)
      const after = followRenames(before, reference, renamed)
      if (after === before) continue
      await writeFile(file, after)
      member.bytes = after.byteLength
      member.sha256 = sha256Hex(after)
    }
  }
  return members
}

// task.json

/** An output that could not be fetched and was left out. */
export type SkippedOutput = Pick<ProviderOutput, 'role' | 'label' | 'format'> & { reason: string }

export interface Collected {
  files: CollectedFile[]
  skipped: SkippedOutput[]
}

/** What each service knows about a task. */
export interface TaskFacts {
  taskType: string | null
  stage?: string | null
  creditsUsed: number | null
  createdAt: IsoDateTime | null
  completedAt: IsoDateTime | null
  expiresAt?: IsoDateTime | null
  input: JsonObject | null
}

export async function writeTaskRecord(destDir: string, snapshot: TaskSnapshot, { files, skipped }: Collected, facts: TaskFacts, nowMs: number): Promise<void> {
  const { handle } = snapshot
  const record = {
    provider: handle.provider,
    op: handle.op,
    taskId: handle.taskId,
    region: handle.region,
    taskType: facts.taskType,
    status: snapshot.status,
    stage: facts.stage,
    creditsUsed: facts.creditsUsed,
    createdAt: facts.createdAt,
    completedAt: facts.completedAt,
    collectedAt: new Date(nowMs).toISOString(),
    expiresAt: facts.expiresAt,
    input: facts.input,
    info: snapshot.info,
    files: files.map(({ role, primary, path: file, format, bytes, sha256, label }) => ({ role, primary, file: path.relative(destDir, file).replace(/\\/g, '/'), format, bytes, sha256, label })),
    skipped: skipped.length > 0 ? skipped : undefined
  }
  await writeFile(path.join(destDir, VERSION_FILES.taskRecord), JSON.stringify(record, null, 2) + '\n', 'utf8')
}
