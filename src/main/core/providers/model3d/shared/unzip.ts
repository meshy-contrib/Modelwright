// Streams archive members to disk and counts the bytes that come out, since declared sizes can be wrong.
// Offsets come from the central directory: streamed members have no size in the local header, and their
// compressed data can contain `PK\x03\x04`.

import { createHash } from 'node:crypto'
import type { Hash } from 'node:crypto'
import { mkdir, open, rm, stat } from 'node:fs/promises'
import type { FileHandle } from 'node:fs/promises'
import path from 'node:path'
import { Inflate } from 'fflate'
import { AppFailure, appError, detailsOf } from '@shared/common'
import { isInside } from '@main/pathInside'

export interface ZipBudget {
  /** Folders and skipped members count too. */
  maxEntries: number
  maxMemberBytes: number
  maxTotalBytes: number
}

/** A 2M-face OBJ with 8K maps is a few hundred MB in a few dozen files. */
export const PROVIDER_ZIP_BUDGET: ZipBudget = {
  maxEntries: 5000,
  maxMemberBytes: 2 * 1024 ** 3,
  maxTotalBytes: 3 * 1024 ** 3
}

/** DEFLATE inflates up to about 1032 times, so one slice gives at most 33 MiB. */
const INPUT_SLICE_BYTES = 32 * 1024

/** Full slices in a row without output before the member counts as damaged; a real stored block spans three. */
const SILENT_SLICES_MAX = 8

export interface UnzippedMember {
  rel: string
  bytes: number
  sha256: string
}

export interface UnzipTotals {
  entries: number
  decodedBytes: number
}

export interface UnzipOptions {
  /** Relative target path, null = skip the member. The first member with a name wins. */
  place(name: string): string | null
  budget?: ZipBudget
  signal?: AbortSignal
  report?: (totals: UnzipTotals) => void
}

type BudgetPart = 'entries' | 'member' | 'total'

function archiveTooLarge(part: BudgetPart, limit: number): AppFailure {
  const what = part === 'entries' ? `more than ${limit} members` : part === 'member' ? `a member larger than ${limit} bytes` : `more than ${limit} bytes in all`
  return new AppFailure(
    appError('invalid_input', `The downloaded archive unpacks to more than is accepted (${what}); unpacking was stopped`, {
      messageZh: '下载的压缩包过大，已停止解压',
      messageJa: 'ダウンロードした圧縮ファイルが大きすぎるため、展開を中止しました',
      retryable: false,
      details: { reason: 'archive_too_large', part, limit }
    })
  )
}

export function isArchiveTooLarge(thrown: unknown): boolean {
  return thrown instanceof AppFailure && detailsOf(thrown.error)['reason'] === 'archive_too_large'
}

interface Writer {
  rel: string
  file: string
  handle: FileHandle | null
  opened: boolean
  queue: Buffer[]
  bytes: number
  hash: Hash
  ended: boolean
  closed: boolean
}

function damaged(what: string): Error {
  return new Error(`the archive is damaged: ${what}`)
}

const END_OF_DIRECTORY = 0x06054b50
const ZIP64_LOCATOR = 0x07064b50
const ZIP64_END_OF_DIRECTORY = 0x06064b50
const DIRECTORY_ENTRY = 0x02014b50
const LOCAL_HEADER = 0x04034b50
/** The end record is 22 bytes plus a comment of up to 65,535. */
const END_RECORD_SEARCH = 22 + 0xffff
const DIRECTORY_MAX_BYTES = 32 * 1024 * 1024

interface DirectoryEntry {
  name: string
  flags: number
  method: number
  compressedSize: number
  localHeaderOffset: number
}

async function readAt(handle: FileHandle, position: number, length: number): Promise<Buffer> {
  const buffer = Buffer.alloc(length)
  let read = 0
  while (read < length) {
    const { bytesRead } = await handle.read(buffer, read, length - read, position + read)
    if (bytesRead === 0) throw damaged('it ends before a record it names')
    read += bytesRead
  }
  return buffer
}

/** UTF-8 with flag bit 11, else Latin-1 as in fflate. */
function decodeName(bytes: Buffer, utf8: boolean): string {
  return utf8 ? bytes.toString('utf8') : bytes.toString('latin1')
}

async function readDirectory(handle: FileHandle, size: number, maxEntries: number): Promise<DirectoryEntry[]> {
  if (size < 22) throw damaged('it has no end record (cut off?)')
  const tailLength = Math.min(size, END_RECORD_SEARCH)
  const tailStart = size - tailLength
  const tail = await readAt(handle, tailStart, tailLength)
  let at = -1
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tail.readUInt32LE(i) === END_OF_DIRECTORY) {
      at = i
      break
    }
  }
  if (at < 0) throw damaged('it has no end record (cut off?)')
  let count = tail.readUInt16LE(at + 10)
  let directorySize = tail.readUInt32LE(at + 12)
  let directoryOffset = tail.readUInt32LE(at + 16)
  if (count === 0xffff || directorySize === 0xffffffff || directoryOffset === 0xffffffff) {
    const locatorAt = tailStart + at - 20
    if (locatorAt < 0) throw damaged('its ZIP64 end record is missing')
    const locator = await readAt(handle, locatorAt, 20)
    if (locator.readUInt32LE(0) !== ZIP64_LOCATOR) throw damaged('its ZIP64 end record is missing')
    const recordAt = Number(locator.readBigUInt64LE(8))
    if (!Number.isSafeInteger(recordAt) || recordAt + 56 > size) throw damaged('its ZIP64 end record lies outside the file')
    const record = await readAt(handle, recordAt, 56)
    if (record.readUInt32LE(0) !== ZIP64_END_OF_DIRECTORY) throw damaged('its ZIP64 end record is missing')
    count = Number(record.readBigUInt64LE(32))
    directorySize = Number(record.readBigUInt64LE(40))
    directoryOffset = Number(record.readBigUInt64LE(48))
  }
  if (count > maxEntries) throw archiveTooLarge('entries', maxEntries)
  if (directorySize > DIRECTORY_MAX_BYTES) throw archiveTooLarge('entries', maxEntries)
  if (!Number.isSafeInteger(directoryOffset) || directoryOffset + directorySize > size) throw damaged('its directory lies outside the file')
  const directory = await readAt(handle, directoryOffset, directorySize)
  const entries: DirectoryEntry[] = []
  let p = 0
  for (let n = 0; n < count; n++) {
    if (p + 46 > directory.length || directory.readUInt32LE(p) !== DIRECTORY_ENTRY) throw damaged('its directory is broken')
    const flags = directory.readUInt16LE(p + 8)
    const method = directory.readUInt16LE(p + 10)
    let compressedSize = directory.readUInt32LE(p + 20)
    const uncompressed32 = directory.readUInt32LE(p + 24)
    const nameLength = directory.readUInt16LE(p + 28)
    const extraLength = directory.readUInt16LE(p + 30)
    const commentLength = directory.readUInt16LE(p + 32)
    let localHeaderOffset = directory.readUInt32LE(p + 42)
    const nameEnd = p + 46 + nameLength
    const extraEnd = nameEnd + extraLength
    if (extraEnd + commentLength > directory.length) throw damaged('its directory is broken')
    const name = decodeName(directory.subarray(p + 46, nameEnd), (flags & 0x800) !== 0)
    if (compressedSize === 0xffffffff || localHeaderOffset === 0xffffffff || uncompressed32 === 0xffffffff) {
      // ZIP64 extra field (0x0001): 8-byte values for the fields at 0xFFFFFFFF, in this order
      let q = nameEnd
      let found = false
      while (q + 4 <= extraEnd) {
        const id = directory.readUInt16LE(q)
        const length = directory.readUInt16LE(q + 2)
        if (id === 0x0001) {
          let r = q + 4
          const next = (): number => {
            if (r + 8 > q + 4 + length) throw damaged('its ZIP64 sizes are missing')
            const value = Number(directory.readBigUInt64LE(r))
            r += 8
            return value
          }
          if (uncompressed32 === 0xffffffff) next()
          if (compressedSize === 0xffffffff) compressedSize = next()
          if (localHeaderOffset === 0xffffffff) localHeaderOffset = next()
          found = true
          break
        }
        q += 4 + length
      }
      if (!found) throw damaged('its ZIP64 sizes are missing')
    }
    entries.push({ name, flags, method, compressedSize, localHeaderOffset })
    p = extraEnd + commentLength
  }
  return entries
}

export async function unzipToFolder(zipFile: string, destDir: string, options: UnzipOptions): Promise<UnzippedMember[]> {
  const budget = options.budget ?? PROVIDER_ZIP_BUDGET
  const writers: Writer[] = []
  const taken = new Set<string>()
  let entries = 0
  let total = 0
  let failure: unknown = null
  const fail = (reason: unknown): void => {
    failure ??= reason
  }

  /** Counts and queues one chunk; `writer` null = count only. */
  const sinkFor = (writer: Writer | null) => (chunk: Uint8Array, final: boolean): void => {
    if (failure !== null) return
    const size = chunk.length
    if (writer === null) {
      if (total + size > budget.maxTotalBytes) return fail(archiveTooLarge('total', budget.maxTotalBytes))
      total += size
      return
    }
    if (writer.bytes + size > budget.maxMemberBytes || total + size > budget.maxTotalBytes) {
      return fail(writer.bytes + size > budget.maxMemberBytes ? archiveTooLarge('member', budget.maxMemberBytes) : archiveTooLarge('total', budget.maxTotalBytes))
    }
    if (size > 0) {
      writer.bytes += size
      total += size
      // fflate reuses the buffer
      const data = Buffer.from(chunk)
      writer.hash.update(data)
      writer.queue.push(data)
    }
    if (final) writer.ended = true
  }

  const flush = async (): Promise<void> => {
    for (const writer of writers) {
      if (writer.closed || (writer.queue.length === 0 && !writer.ended)) continue
      if (writer.handle === null) {
        await mkdir(path.dirname(writer.file), { recursive: true })
        writer.handle = await open(writer.file, 'w')
        writer.opened = true
      }
      const queued = writer.queue
      writer.queue = []
      for (const data of queued) await writer.handle.write(data)
      if (writer.ended) {
        await writer.handle.close()
        writer.handle = null
        writer.closed = true
      }
    }
  }

  let archive: FileHandle | null = null
  try {
    const size = (await stat(zipFile)).size
    archive = await open(zipFile, 'r')
    const directory = await readDirectory(archive, size, budget.maxEntries)
    // entries can overlap and share the same bytes: their sum is limited to the file size
    let declared = 0
    for (const entry of directory) declared += entry.compressedSize
    if (declared > size) throw damaged('its members take more room than the file has')
    for (const entry of directory) {
      options.signal?.throwIfAborted()
      if (failure !== null) break
      entries += 1
      if ((entry.flags & 0x1) !== 0) throw damaged(`member ${entry.name} is encrypted`)
      if (entry.method !== 0 && entry.method !== 8) throw damaged(`member ${entry.name} uses compression method ${entry.method}`)

      let writer: Writer | null = null
      if (!entry.name.endsWith('/')) {
        let rel: string | null
        try {
          rel = options.place(entry.name)
        } catch (thrown) {
          fail(thrown)
          break
        }
        const target = path.resolve(destDir, ...(rel ?? '').split('/'))
        if (rel !== null && isInside(destDir, target) && !taken.has(target.toLowerCase())) {
          taken.add(target.toLowerCase())
          writer = { rel, file: target, handle: null, opened: false, queue: [], bytes: 0, hash: createHash('sha256'), ended: false, closed: false }
          writers.push(writer)
        }
      }

      // name and extra field of the local header can differ from the directory's
      const local = await readAt(archive, entry.localHeaderOffset, 30)
      if (local.readUInt32LE(0) !== LOCAL_HEADER) throw damaged(`member ${entry.name} has no header where the directory says`)
      const start = entry.localHeaderOffset + 30 + local.readUInt16LE(26) + local.readUInt16LE(28)
      const end = start + entry.compressedSize
      if (!Number.isSafeInteger(end) || end > size) throw damaged(`member ${entry.name} runs past the end of the file`)

      const sink = sinkFor(writer)
      let ended = false
      let produced = 0
      let silent = 0
      const inflater = entry.method === 8 ? new Inflate() : null
      if (inflater !== null) {
        inflater.ondata = (chunk, final) => {
          produced += chunk.length
          sink(chunk, final)
          if (final) ended = true
        }
      }
      if (start === end) {
        // empty member: a DEFLATE stream has at least one byte
        if (inflater !== null) throw damaged(`member ${entry.name} has no data`)
        sink(new Uint8Array(0), true)
        ended = true
      }
      for (let at = start; at < end && failure === null; at += INPUT_SLICE_BYTES) {
        options.signal?.throwIfAborted()
        const length = Math.min(INPUT_SLICE_BYTES, end - at)
        const slice = await readAt(archive, at, length)
        const last = at + length >= end
        produced = 0
        try {
          if (inflater !== null) inflater.push(slice, last)
          else {
            sink(slice, last)
            if (last) ended = true
          }
        } catch (thrown) {
          fail(thrown)
          break
        }
        if (failure !== null) break
        if (inflater !== null && length === INPUT_SLICE_BYTES) {
          silent = produced === 0 ? silent + 1 : 0
          if (silent >= SILENT_SLICES_MAX) throw damaged(`member ${entry.name} has data that unpacks to nothing`)
        }
        // back-pressure
        await flush()
      }
      if (failure !== null) break
      if (!ended) throw damaged(`member ${entry.name} ends in the middle of its data`)
      await flush()
    }
  } catch (thrown) {
    fail(thrown)
  } finally {
    await archive?.close().catch(() => undefined)
  }

  options.report?.({ entries, decodedBytes: total })
  if (failure !== null) {
    for (const writer of writers) {
      await writer.handle?.close().catch(() => undefined)
      writer.queue = []
      if (writer.opened) await rm(writer.file, { force: true }).catch(() => undefined)
    }
    throw failure
  }
  return writers.map((writer) => ({ rel: writer.rel, bytes: writer.bytes, sha256: writer.hash.digest('hex') }))
}
