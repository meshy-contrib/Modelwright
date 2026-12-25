// m3d-app://app/…     renderer bundle
// m3d-asset://lib/…   library files, relative to the library root
// m3d-asset://demo/…  bundled demo models

import { protocol } from 'electron'

export const APP_SCHEME = 'm3d-app'
export const ASSET_SCHEME = 'm3d-asset'
export const APP_ORIGIN = `${APP_SCHEME}://app`
export const APP_ENTRY_URL = `${APP_ORIGIN}/index.html`
export const DEMO_HOST = 'demo'
export const DEMO_BASE_URL = `${ASSET_SCHEME}://${DEMO_HOST}/`

/** Call once, before `ready`. */
export function registerSchemes(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true } },
    { scheme: ASSET_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }
  ])
}
