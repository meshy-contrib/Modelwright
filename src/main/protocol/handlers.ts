import path from 'node:path'
import { buildCsp, ISOLATION_HEADERS } from './csp'
import { forbidden, methodNotAllowed, notFound, relativePathOf, resolveInside, serveFile } from './serveFile'

// m3d-app

export interface AppHandlerOptions {
  rendererDir: string
  host: string
}

export function createAppHandler(options: AppHandlerOptions): (request: Request) => Promise<Response> {
  const headers: Record<string, string> = { 'Content-Security-Policy': buildCsp(), ...ISOLATION_HEADERS }
  return async (request) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') return methodNotAllowed(headers)
    const url = new URL(request.url)
    if (url.host !== options.host) return notFound(headers)
    const index = path.join(options.rendererDir, 'index.html')
    if (url.pathname === '/' || url.pathname === '') return serveFile(request, index, headers)
    const rel = relativePathOf(url.pathname)
    if (rel === null) return notFound(headers)
    const abs = await resolveInside(options.rendererDir, rel)
    if (abs !== null) return serveFile(request, abs, headers)
    return path.extname(rel) === '' ? serveFile(request, index, headers) : notFound(headers)
  }
}

// m3d-asset

export interface AssetHandlerOptions {
  libraryRoot: () => string
  host: string
  /** Read-only folders under other hosts, e.g. `{ demo: <resources>/demo/models }`. */
  extraRoots?: Readonly<Record<string, string>>
  allowedOrigins: ReadonlySet<string>
  defaultOrigin: string
}

/** `initiatorOrigin`: undefined = the browser process, null or "null" = an opaque origin. */
export function createAssetHandler(
  options: AssetHandlerOptions
): (request: Request, initiatorOrigin: string | null | undefined) => Promise<Response> {
  return async (request, initiatorOrigin) => {
    if (initiatorOrigin !== undefined && (initiatorOrigin === null || !options.allowedOrigins.has(initiatorOrigin))) {
      return forbidden()
    }
    const cors: Record<string, string> = {
      'Access-Control-Allow-Origin': initiatorOrigin ?? options.defaultOrigin,
      'Access-Control-Expose-Headers': 'Accept-Ranges, Content-Length, Content-Range, Content-Type, Last-Modified',
      Vary: 'Origin',
      // no-cors loads (<img>) need this under COEP require-corp
      'Cross-Origin-Resource-Policy': 'cross-origin'
    }
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: { ...cors, 'Access-Control-Allow-Methods': 'GET, HEAD', 'Access-Control-Allow-Headers': 'Range', 'Access-Control-Max-Age': '600' }
      })
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') return methodNotAllowed(cors)
    const url = new URL(request.url)
    const root = url.host === options.host ? options.libraryRoot() : options.extraRoots?.[url.host]
    if (root === undefined) return notFound(cors)
    const rel = relativePathOf(url.pathname)
    if (rel === null) return notFound(cors)
    const abs = await resolveInside(root, rel)
    // `?ifPresent` asks for an optional side file (OBJ materials). A 404 would show up in the console
    if (abs === null) return url.searchParams.has('ifPresent') ? new Response(null, { status: 204, headers: { ...cors, 'Cache-Control': 'no-store' } }) : notFound(cors)
    return serveFile(request, abs, cors)
  }
}
