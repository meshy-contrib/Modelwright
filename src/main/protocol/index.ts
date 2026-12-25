// `registerSchemes()` runs before `ready`, `registerProtocolHandlers()` after it.

import { protocol, session } from 'electron'
import type { Session } from 'electron'
import type { Logger } from '@shared/common'
import { buildCsp, ISOLATION_HEADERS } from './csp'
import { createAppHandler, createAssetHandler } from './handlers'
import { APP_ORIGIN, APP_SCHEME, ASSET_SCHEME, DEMO_HOST } from './schemes'

export { APP_ENTRY_URL, APP_ORIGIN, registerSchemes } from './schemes'

export interface ProtocolDeps {
  rendererDir: string
  libraryRoot: () => string
  demoModelsDir: string
  devServerUrl: string | null
  log: Logger
}

export function originOf(url: string | null): string | null {
  return url === null ? null : new URL(url).origin
}

/** Electron's non-standard `request.initiatorOrigin`. */
function initiatorOriginOf(request: Request): string | null | undefined {
  const value: unknown = Reflect.get(request, 'initiatorOrigin')
  if (value === undefined) return undefined
  if (typeof value !== 'string' || value === 'null') return null
  return value
}

export function registerProtocolHandlers(deps: ProtocolDeps): void {
  const log = deps.log.child('protocol')
  const devOrigin = originOf(deps.devServerUrl)
  const allowedOrigins = new Set<string>([APP_ORIGIN])
  if (devOrigin) allowedOrigins.add(devOrigin)

  const serveApp = createAppHandler({ rendererDir: deps.rendererDir, host: 'app' })
  const serveAsset = createAssetHandler({
    libraryRoot: deps.libraryRoot,
    host: 'lib',
    extraRoots: { [DEMO_HOST]: deps.demoModelsDir },
    allowedOrigins,
    defaultOrigin: APP_ORIGIN
  })

  const guarded =
    (name: string, handler: (request: Request) => Promise<Response>) =>
    async (request: Request): Promise<Response> => {
      try {
        return await handler(request)
      } catch (error) {
        log.error(`${name} handler failed`, { error: error instanceof Error ? error.message : String(error) })
        return new Response('internal error', { status: 500, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
      }
    }

  protocol.handle(APP_SCHEME, guarded(APP_SCHEME, serveApp))
  protocol.handle(
    ASSET_SCHEME,
    guarded(ASSET_SCHEME, async (request) => {
      const initiator = initiatorOriginOf(request)
      const response = await serveAsset(request, initiator)
      if (response.status === 403) log.warn('library file request refused', { initiator: initiator ?? 'opaque origin' })
      return response
    })
  )

  if (devOrigin) installDevServerHeaders(session.defaultSession, devOrigin)
}

function installDevServerHeaders(target: Session, devOrigin: string): void {
  const csp = buildCsp({ devServerOrigin: devOrigin })
  target.webRequest.onHeadersReceived({ urls: [`${devOrigin}/*`] }, (details, callback) => {
    const responseHeaders: Record<string, string[]> = {}
    for (const [name, value] of Object.entries(details.responseHeaders ?? {})) {
      const lower = name.toLowerCase()
      if (lower === 'content-security-policy' || lower === 'cross-origin-opener-policy' || lower === 'cross-origin-embedder-policy') continue
      responseHeaders[name] = value
    }
    responseHeaders['Content-Security-Policy'] = [csp]
    for (const [name, value] of Object.entries(ISOLATION_HEADERS)) responseHeaders[name] = [value]
    callback({ responseHeaders })
  })
}
