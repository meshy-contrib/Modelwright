import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import http from 'node:http'
import type { AddressInfo, Socket } from 'node:net'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { AppFailure } from '@shared/common'
import { downloadFile } from '@main/net/download'
import type { DownloadOptions, DownloadResult, TransferProgress } from '@main/net/types'
import { tempDirs, testLogger } from './helpers'

// A local server that serves a file with Range and If-Range, and can cut a connection part way.

interface Seen {
  range: string | null
  ifRange: string | null
  authorization: string | null
  cookie: string | null
}

type Handler = (req: http.IncomingMessage, res: http.ServerResponse, n: number) => void

let server: http.Server
let base = ''
const routes = new Map<string, Handler>()
const seen: Seen[] = []
const counts = new Map<string, number>()
const sockets = new Set<Socket>()

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const pathname = new URL(req.url ?? '/', 'http://x').pathname
    const header = (name: string): string | null => {
      const value = req.headers[name]
      return typeof value === 'string' ? value : null
    }
    seen.push({ range: header('range'), ifRange: header('if-range'), authorization: header('authorization'), cookie: header('cookie') })
    const n = (counts.get(pathname) ?? 0) + 1
    counts.set(pathname, n)
    const handler = routes.get(pathname)
    if (handler === undefined) res.writeHead(404).end('no route')
    else handler(req, res, n)
  })
  server.on('connection', (socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(async () => {
  for (const socket of sockets) socket.destroy()
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

const dirs = tempDirs('m3d-download-')
afterEach(() => {
  routes.clear()
  seen.length = 0
  counts.clear()
  dirs.cleanup()
})

/** Bytes without a period, so a wrong offset shows as another hash. */
function payload(size: number, seed = 7): Buffer {
  const out = Buffer.alloc(size)
  let x = seed
  for (let i = 0; i < size; i++) {
    x = (x * 1103515245 + 12345) & 0x7fffffff
    out[i] = x & 0xff
  }
  return out
}

const sha = (data: Buffer): string => createHash('sha256').update(data).digest('hex')

interface FileRoute {
  etag?: string | null
  ranges?: boolean
  /** By request number, from 1: the connection is cut after this many body bytes. */
  dropAfter?: Record<number, number>
}

function fileRoute(data: Buffer | (() => Buffer), route: FileRoute = {}, etagOf: () => string | null = () => (route.etag === undefined ? '"v1"' : route.etag)): Handler {
  return (req, res, n) => {
    const body = typeof data === 'function' ? data() : data
    const etag = etagOf()
    const headers: Record<string, string> = { 'Content-Type': 'model/gltf-binary' }
    if (etag !== null) headers['ETag'] = etag
    let start = 0
    let status = 200
    const range = /^bytes=(\d+)-$/.exec(String(req.headers.range ?? ''))
    const ifRange = req.headers['if-range']
    if (range !== null && (route.ranges ?? true) && (ifRange === undefined || ifRange === etag)) {
      start = Number(range[1])
      if (start >= body.length) {
        res.writeHead(416, { 'Content-Range': `bytes */${body.length}` }).end()
        return
      }
      status = 206
      headers['Content-Range'] = `bytes ${start}-${body.length - 1}/${body.length}`
    }
    const slice = body.subarray(start)
    headers['Content-Length'] = String(slice.length)
    res.writeHead(status, headers)
    const drop = route.dropAfter?.[n]
    if (drop === undefined) res.end(slice)
    else res.write(slice.subarray(0, drop), () => setTimeout(() => res.destroy(), 30))
  }
}

const noWait = { sleep: (): Promise<void> => Promise.resolve() }

function run(pathname: string, options: Partial<DownloadOptions> = {}): Promise<DownloadResult> & { dest: string } {
  const dest = options.dest ?? path.join(dirs.make(), 'out', 'model.bin')
  const promise = downloadFile({ fetch: (input, init) => fetch(input, init), clock: noWait, log: testLogger() }, { url: `${base}${pathname}`, dest, ...options })
  return Object.assign(promise, { dest })
}

async function failure(promise: Promise<unknown>): Promise<AppFailure> {
  const thrown = await promise.then(
    () => null,
    (error: unknown) => error
  )
  expect(thrown).toBeInstanceOf(AppFailure)
  return thrown as AppFailure
}

describe('a download', () => {
  it('writes the file and reports its size, hash and the extension in the address', async () => {
    const data = payload(300_000)
    routes.set('/files/Model.GLB', fileRoute(data))
    const progress: TransferProgress[] = []
    const job = run('/files/Model.GLB?X-Signature=abc&Expires=1', { onProgress: (p) => progress.push({ ...p }) })
    expect(await job).toEqual({ path: job.dest, bytes: data.length, sha256: sha(data), urlExtension: 'glb' })
    expect(readFileSync(job.dest).equals(data)).toBe(true)
    expect(existsSync(`${job.dest}.part`)).toBe(false)
    expect(existsSync(`${job.dest}.part.json`)).toBe(false)
    expect(progress.at(-1)).toEqual({ done: data.length, total: data.length })
    expect(progress.every((p, i) => i === 0 || p.done >= (progress[i - 1]?.done ?? 0))).toBe(true)
  })

  it('sends no key, no cookie and no Range on the first request', async () => {
    routes.set('/a.fbx', fileRoute(payload(1000)))
    await run('/a.fbx')
    expect(seen).toEqual([{ authorization: null, cookie: null, range: null, ifRange: null }])
  })

  it('refuses a plain http address on another machine before any request', async () => {
    const dest = path.join(dirs.make(), 'model.bin')
    const refused = await failure(downloadFile({ fetch: () => Promise.reject(new Error('requested')), clock: noWait, log: testLogger() }, { url: 'http://files.example.com/model.glb', dest }))
    expect(refused.error.kind).toBe('validation')
    expect(existsSync(dest)).toBe(false)
  })
})

describe('a download that is cut off', () => {
  it('goes on from where it stopped and ends with the exact file', async () => {
    const data = payload(400_000)
    routes.set('/big.glb', fileRoute(data, { etag: '"abc123"', dropAfter: { 1: 150_000 } }))
    const job = run('/big.glb')
    const result = await job
    expect(result).toMatchObject({ bytes: data.length, sha256: sha(data) })
    expect(readFileSync(job.dest).equals(data)).toBe(true)
    expect(seen).toHaveLength(2)
    expect(seen[1]?.ifRange).toBe('"abc123"')
    const offset = Number(/^bytes=(\d+)-$/.exec(seen[1]?.range ?? '')?.[1])
    expect(offset).toBeGreaterThan(0)
    expect(offset).toBeLessThanOrEqual(150_000)
  })

  it('starts over when the server names no version of the file', async () => {
    const data = payload(200_000)
    routes.set('/plain.glb', fileRoute(data, { etag: null, dropAfter: { 1: 80_000 } }))
    const job = run('/plain.glb')
    expect((await job).sha256).toBe(sha(data))
    expect(seen[1]).toMatchObject({ range: null, ifRange: null })
  })

  it('takes the new file when it was replaced meanwhile', async () => {
    const first = payload(300_000, 1)
    const second = payload(260_000, 2)
    let current = first
    routes.set(
      '/changing.glb',
      fileRoute(
        () => current,
        { dropAfter: { 1: 100_000 } },
        () => (current === first ? '"v1"' : '"v2"')
      )
    )
    const job = run('/changing.glb', {
      onProgress: (p) => {
        if (p.done > 0) current = second
      }
    })
    const result = await job
    expect(result).toMatchObject({ bytes: second.length, sha256: sha(second) })
    expect(readFileSync(job.dest).equals(second)).toBe(true)
  })

  it('starts over when the server answers the whole file to a Range request', async () => {
    const data = payload(200_000)
    routes.set('/noranges.glb', fileRoute(data, { ranges: false, dropAfter: { 1: 90_000 } }))
    const job = run('/noranges.glb')
    expect((await job).sha256).toBe(sha(data))
    expect(readFileSync(job.dest).equals(data)).toBe(true)
  })

  it('stops with `cancelled` and leaves no file', async () => {
    const data = payload(500_000)
    routes.set('/slow.glb', (_req, res) => {
      res.writeHead(200, { 'Content-Length': String(data.length), ETag: '"v1"' })
      res.write(data.subarray(0, 100_000))
    })
    const controller = new AbortController()
    const job = run('/slow.glb', {
      signal: controller.signal,
      onProgress: (p) => {
        if (p.done > 0) controller.abort()
      }
    })
    expect((await failure(job)).error.kind).toBe('cancelled')
    expect(existsSync(job.dest)).toBe(false)
  })
})

describe('a link that has run out', () => {
  it('asks once for a fresh one and goes on with it', async () => {
    const data = payload(120_000)
    routes.set('/old.glb', (_req, res) => res.writeHead(403).end('expired'))
    routes.set('/new.glb', fileRoute(data))
    let asked = 0
    const job = run('/old.glb', {
      refreshUrl: async () => {
        asked += 1
        return `${base}/new.glb`
      }
    })
    expect((await job).sha256).toBe(sha(data))
    expect(asked).toBe(1)
  })

  it('fails as `expired` when the fresh one is dead too, or none can be asked for', async () => {
    routes.set('/old.glb', (_req, res) => res.writeHead(403).end('expired'))
    routes.set('/dead.glb', (_req, res) => res.writeHead(404).end('gone'))
    expect((await failure(run('/old.glb', { refreshUrl: async () => `${base}/dead.glb` }))).error.kind).toBe('expired')
    expect((await failure(run('/old.glb'))).error.kind).toBe('expired')
  })

  it('does not follow a fresh link to a plain http address on another machine', async () => {
    routes.set('/old.glb', (_req, res) => res.writeHead(403).end('expired'))
    const refused = await failure(run('/old.glb', { refreshUrl: async () => 'http://files.example.com/model.glb' }))
    expect(refused.error.kind).toBe('validation')
  })
})

describe('the size limit of a download', () => {
  it('takes a file of exactly the limit and refuses one byte more', async () => {
    routes.set('/fits.glb', fileRoute(payload(50_000)))
    routes.set('/over.glb', fileRoute(payload(50_001)))
    expect((await run('/fits.glb', { maxBytes: 50_000 })).bytes).toBe(50_000)
    const job = run('/over.glb', { maxBytes: 50_000 })
    expect((await failure(job)).error.details).toMatchObject({ reason: 'too_large', limitBytes: 50_000 })
    expect(existsSync(job.dest)).toBe(false)
    // an announced size ends it at once
    expect(counts.get('/over.glb')).toBe(1)
  })

  it('cuts off a sender that announces no size, and removes what arrived', async () => {
    const data = payload(200_000)
    routes.set('/endless.glb', (_req, res) => {
      res.writeHead(200, { 'Content-Type': 'model/gltf-binary' })
      res.end(data)
    })
    const job = run('/endless.glb', { maxBytes: 60_000 })
    expect((await failure(job)).error.details).toMatchObject({ reason: 'too_large' })
    expect(existsSync(job.dest)).toBe(false)
    expect(existsSync(`${job.dest}.part`)).toBe(false)
  })
})
