// Files with byte ranges. `net.fetch('file://…')` does not answer 206, which media need to seek.

import { createReadStream } from 'node:fs'
import { realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'
import { isInside } from '../pathInside'

const MIME: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.bin': 'application/octet-stream',
  '.fbx': 'application/octet-stream',
  '.obj': 'text/plain; charset=utf-8',
  '.mtl': 'text/plain; charset=utf-8',
  '.stl': 'model/stl',
  '.ply': 'application/octet-stream',
  '.usdz': 'model/vnd.usdz+zip',
  '.ktx2': 'image/ktx2',
  '.hdr': 'application/octet-stream',
  '.exr': 'application/octet-stream',
  '.onnx': 'application/octet-stream',
  '.zip': 'application/zip',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm'
}

export function mimeOf(file: string): string {
  return MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream'
}

/** Inclusive on both ends. */
export interface ByteRange {
  start: number
  end: number
}

/** null = the whole file (200), 'unsatisfiable' = 416. Multi-range requests are served whole, as RFC 9110 allows. */
export function parseRange(header: string | null, size: number): ByteRange | 'unsatisfiable' | null {
  if (header === null) return null
  const value = header.trim()
  if (!/^bytes=/i.test(value) || value.includes(',')) return null
  const m = /^bytes=(\d*)-(\d*)$/i.exec(value)
  if (!m) return 'unsatisfiable'
  const first = m[1] ?? ''
  const last = m[2] ?? ''
  if (first === '' && last === '') return 'unsatisfiable'
  if (first === '') {
    const n = Number(last)
    if (!Number.isSafeInteger(n) || n === 0 || size === 0) return 'unsatisfiable'
    return { start: Math.max(0, size - n), end: size - 1 }
  }
  const start = Number(first)
  if (!Number.isSafeInteger(start) || start >= size) return 'unsatisfiable'
  let end = size - 1
  if (last !== '') {
    const requested = Number(last)
    if (!Number.isSafeInteger(requested) || requested < start) return 'unsatisfiable'
    end = Math.min(requested, size - 1)
  }
  return { start, end }
}

/** Root-relative path, null for a drive letter, NTFS stream (`:`), backslash, `.` / `..`, NUL or bad encoding. */
export function relativePathOf(urlPathname: string): string | null {
  const segments: string[] = []
  for (const raw of urlPathname.split('/')) {
    if (raw === '') continue
    let segment: string
    try {
      segment = decodeURIComponent(raw)
    } catch {
      return null
    }
    if (segment === '.' || segment === '..') return null
    if (/[\0:\\/]/.test(segment)) return null
    // Windows drops trailing dots and spaces: "secret.txt." opens "secret.txt"
    if (/[. ]$/.test(segment)) return null
    segments.push(segment)
  }
  return segments.length > 0 ? segments.join('/') : null
}

/** Real path after junctions and symlinks, null when it is outside `root` or missing. */
export async function resolveInside(root: string, rel: string): Promise<string | null> {
  if (rel.length === 0 || rel.includes('\0')) return null
  const base = path.resolve(root)
  const target = path.resolve(base, rel)
  if (!isInside(base, target)) return null
  let realTarget: string
  let realBase: string
  try {
    realTarget = await realpath(target)
    realBase = await realpath(base)
  } catch {
    return null
  }
  return isInside(realBase, realTarget) ? realTarget : null
}

function plain(status: number, text: string, headers: Record<string, string> = {}): Response {
  return new Response(text, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...headers } })
}

export const notFound = (headers: Record<string, string> = {}): Response => plain(404, 'not found', headers)
export const forbidden = (headers: Record<string, string> = {}): Response => plain(403, 'forbidden', headers)
export const methodNotAllowed = (headers: Record<string, string> = {}): Response =>
  plain(405, 'method not allowed', { Allow: 'GET, HEAD', ...headers })

export async function serveFile(request: Request, absPath: string, extraHeaders: Record<string, string> = {}): Promise<Response> {
  const info = await stat(absPath).catch(() => null)
  if (!info?.isFile()) return notFound(extraHeaders)
  const size = info.size
  const headers = new Headers({
    'Content-Type': mimeOf(absPath),
    'Accept-Ranges': 'bytes',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-cache',
    'Last-Modified': info.mtime.toUTCString(),
    ...extraHeaders
  })

  const range = parseRange(request.headers.get('range'), size)
  if (range === 'unsatisfiable') {
    headers.set('Content-Range', `bytes */${size}`)
    headers.delete('Content-Type')
    return new Response(null, { status: 416, headers })
  }
  const start = range?.start ?? 0
  const end = range?.end ?? size - 1
  const length = size === 0 ? 0 : end - start + 1
  headers.set('Content-Length', String(length))
  if (range) headers.set('Content-Range', `bytes ${start}-${end}/${size}`)
  const status = range ? 206 : 200
  if (request.method === 'HEAD' || length === 0) return new Response(null, { status, headers })

  const stream = createReadStream(absPath, { start, end })
  return new Response(Readable.toWeb(stream) as ReadableStream<Uint8Array>, { status, headers })
}
