// What the sources are for (there is no http: or https: one):
//   'wasm-unsafe-eval'     onnxruntime-web, Draco / Basis / meshopt decoders
//   'unsafe-inline' style  React inline styles, Radix positioning
//   blob: / data:          textures embedded in a GLB, canvas previews, ImageBitmap hand-offs
//   worker-src blob:       DRACOLoader / KTX2Loader, inlined bundler workers

export interface CspOptions {
  devServerOrigin?: string | null
}

export function buildCsp(options: CspOptions = {}): string {
  const dev = options.devServerOrigin ?? null
  // Vite's React-refresh preamble is an inline script and HMR talks over a WebSocket
  const script = dev ? "'self' 'unsafe-inline' 'wasm-unsafe-eval'" : "'self' 'wasm-unsafe-eval'"
  const connect = dev ? `'self' data: blob: m3d-asset: ${dev.replace(/^http/, 'ws')}` : "'self' data: blob: m3d-asset:"
  return [
    "default-src 'none'",
    `script-src ${script}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: m3d-asset:",
    "media-src 'self' blob: m3d-asset:",
    "font-src 'self' data:",
    `connect-src ${connect}`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'"
  ].join('; ')
}

/** SharedArrayBuffer and the threaded WASM build of onnxruntime-web need cross-origin isolation. */
export const ISOLATION_HEADERS: Readonly<Record<string, string>> = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp'
}
