// Archives with little output that take long to read: directory entries sharing the same bytes, deflate streams of
// empty blocks, bytes after the final block.

import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { deflateSync, strToU8 } from 'fflate'
import { afterEach, describe, expect, it } from 'vitest'
import { unzipToFolder } from '@main/core/providers/model3d/shared/unzip'
import type { UnzipTotals } from '@main/core/providers/model3d/shared/unzip'
import { cleanupTempDirs, tempDir } from './helpers'

afterEach(() => cleanupTempDirs())

const STORED = 0
const DEFLATED = 8
const SLICE = 32 * 1024

interface Local {
  name: string
  method: number
  data: Uint8Array
}

/** Directory entry: the local header it points at and the size it claims. */
interface Entry {
  name: string
  method: number
  compressedSize: number
  local: number
}

function archive(locals: Local[], entries: Entry[] = locals.map((local, index) => ({ name: local.name, method: local.method, compressedSize: local.data.length, local: index }))): Buffer {
  const parts: Buffer[] = []
  const offsets: number[] = []
  let at = 0
  for (const local of locals) {
    const name = Buffer.from(local.name, 'utf8')
    const header = Buffer.alloc(30)
    header.writeUInt32LE(0x04034b50, 0)
    header.writeUInt16LE(20, 4)
    header.writeUInt16LE(local.method, 8)
    header.writeUInt32LE(local.data.length, 18)
    header.writeUInt32LE(local.data.length, 22)
    header.writeUInt16LE(name.length, 26)
    offsets.push(at)
    parts.push(header, name, Buffer.from(local.data))
    at += header.length + name.length + local.data.length
  }
  const directoryAt = at
  let directorySize = 0
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8')
    const record = Buffer.alloc(46)
    record.writeUInt32LE(0x02014b50, 0)
    record.writeUInt16LE(20, 4)
    record.writeUInt16LE(20, 6)
    record.writeUInt16LE(entry.method, 10)
    record.writeUInt32LE(entry.compressedSize, 20)
    record.writeUInt32LE(entry.compressedSize, 24)
    record.writeUInt16LE(name.length, 28)
    record.writeUInt32LE(offsets[entry.local] ?? 0, 42)
    parts.push(record, name)
    directorySize += record.length + name.length
  }
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(directorySize, 12)
  end.writeUInt32LE(directoryAt, 16)
  parts.push(end)
  return Buffer.concat(parts)
}

/** DEFLATE stream of empty stored blocks, 5 bytes each. */
function emptyBlocks(count: number): Uint8Array {
  const out = new Uint8Array(count * 5)
  for (let i = 0; i < count; i++) out.set([i === count - 1 ? 1 : 0, 0, 0, 0xff, 0xff], i * 5)
  return out
}

function noise(size: number, seed = 11): Uint8Array {
  const out = new Uint8Array(size)
  let x = seed
  for (let i = 0; i < size; i++) {
    x = (x * 1103515245 + 12345) & 0x7fffffff
    out[i] = x & 0xff
  }
  return out
}

function onDisk(bytes: Uint8Array): { zip: string; dest: string } {
  const root = tempDir('m3d-unzip-input-')
  const zip = path.join(root, 'result.zip')
  writeFileSync(zip, bytes)
  const dest = path.join(root, 'out')
  mkdirSync(dest)
  return { zip, dest }
}

const asIs = (name: string): string | null => name

async function messageOf(promise: Promise<unknown>): Promise<string> {
  return promise.then(
    () => {
      throw new Error('expected a failure')
    },
    (thrown: unknown) => (thrown instanceof Error ? thrown.message : String(thrown))
  )
}

describe('overlapping directory entries', () => {
  it('refuses forty entries over one member before reading them', async () => {
    // each entry fits the file, all forty together are larger
    const silent = emptyBlocks(2000)
    const entries: Entry[] = Array.from({ length: 40 }, (_, i) => ({ name: `m${i}.bin`, method: DEFLATED, compressedSize: silent.length, local: 0 }))
    const { zip, dest } = onDisk(archive([{ name: 'a.bin', method: DEFLATED, data: silent }], entries))
    let totals: UnzipTotals | null = null
    const message = await messageOf(unzipToFolder(zip, dest, { place: asIs, report: (t) => (totals = t) }))
    expect(message).toMatch(/damaged: its members take more room than the file has/)
    expect(totals).toEqual({ entries: 0, decodedBytes: 0 })
    expect(readdirSync(dest)).toEqual([])
  })

  it('refuses two entries over the same stored bytes', async () => {
    const data = noise(6000)
    const entries: Entry[] = ['one.bin', 'two.bin'].map((name) => ({ name, method: STORED, compressedSize: data.length, local: 0 }))
    const { zip, dest } = onDisk(archive([{ name: 'one.bin', method: STORED, data }], entries))
    expect(await messageOf(unzipToFolder(zip, dest, { place: asIs }))).toMatch(/take more room than the file has/)
    expect(readdirSync(dest)).toEqual([])
  })

  it('unpacks an archive without overlaps', async () => {
    const files: Local[] = [
      { name: 'a.bin', method: STORED, data: noise(70_000, 3) },
      { name: 'b.txt', method: DEFLATED, data: deflateSync(strToU8('v 0 0 0\n'.repeat(5000))) }
    ]
    const { zip, dest } = onDisk(archive(files))
    const members = await unzipToFolder(zip, dest, { place: asIs })
    expect(members.map((m) => [m.rel, m.bytes])).toEqual([
      ['a.bin', 70_000],
      ['b.txt', 40_000]
    ])
  })
})

describe('deflated members without output', () => {
  it('refuses a member made of empty blocks', async () => {
    const silent = emptyBlocks(Math.ceil((SLICE * 12) / 5))
    const { zip, dest } = onDisk(archive([{ name: 'silent.bin', method: DEFLATED, data: silent }]))
    let totals: UnzipTotals | null = null
    const message = await messageOf(unzipToFolder(zip, dest, { place: asIs, report: (t) => (totals = t) }))
    expect(message).toMatch(/member silent\.bin has data that unpacks to nothing/)
    expect(totals).toEqual({ entries: 1, decodedBytes: 0 })
    expect(readdirSync(dest)).toEqual([])
  })

  it('refuses a long tail after the final block', async () => {
    const stream = deflateSync(strToU8('hello'))
    const data = new Uint8Array(stream.length + SLICE * 12)
    data.set(stream)
    const { zip, dest } = onDisk(archive([{ name: 'hello.txt', method: DEFLATED, data }]))
    expect(await messageOf(unzipToFolder(zip, dest, { place: asIs }))).toMatch(/member hello\.txt has data that unpacks to nothing/)
    expect(readdirSync(dest)).toEqual([])
  })

  it('accepts a short tail after the final block', async () => {
    const stream = deflateSync(strToU8('hello'))
    const data = new Uint8Array(stream.length + SLICE * 3)
    data.set(stream)
    const { zip, dest } = onDisk(archive([{ name: 'hello.txt', method: DEFLATED, data }]))
    const members = await unzipToFolder(zip, dest, { place: asIs })
    expect(members.map((m) => [m.rel, m.bytes])).toEqual([['hello.txt', 5]])
    expect(readFileSync(path.join(dest, 'hello.txt'), 'utf8')).toBe('hello')
  })

  it('unpacks stored blocks of the largest size', async () => {
    const data = noise(600_000, 5)
    const stream = deflateSync(data, { level: 0 })
    // stored in 65,535-byte blocks with a five-byte header each
    expect(stream.length).toBeGreaterThan(data.length)
    const { zip, dest } = onDisk(archive([{ name: 'big.bin', method: DEFLATED, data: stream }]))
    const members = await unzipToFolder(zip, dest, { place: asIs })
    expect(members).toHaveLength(1)
    expect(members[0]).toMatchObject({ rel: 'big.bin', bytes: data.length, sha256: createHash('sha256').update(data).digest('hex') })
  })
})
