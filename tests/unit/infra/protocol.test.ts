import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildCsp } from '@main/protocol/csp'
import { createAppHandler, createAssetHandler } from '@main/protocol/handlers'
import { mimeOf, parseRange, relativePathOf, resolveInside, serveFile } from '@main/protocol/serveFile'
import { tempDirs } from './helpers'

const dirs = tempDirs('m3d-protocol-')
let root = ''
let outside = ''
let rendererDir = ''
const MODEL = Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 251))

beforeAll(() => {
  const base = dirs.make()
  root = path.join(base, 'Library')
  outside = path.join(base, 'outside')
  rendererDir = path.join(base, 'renderer')
  mkdirSync(path.join(root, 'assets', 'ast_1', 'ver_1'), { recursive: true })
  mkdirSync(path.join(root, 'inputs'), { recursive: true })
  mkdirSync(outside, { recursive: true })
  mkdirSync(path.join(rendererDir, 'assets'), { recursive: true })
  writeFileSync(path.join(root, 'assets', 'ast_1', 'ver_1', 'model.glb'), MODEL)
  writeFileSync(path.join(root, 'assets', 'ast_1', 'ver_1', '带 空格 的贴图.png'), 'png')
  writeFileSync(path.join(root, 'empty.bin'), '')
  writeFileSync(path.join(outside, 'secret.txt'), 'top secret')
  // junctions need no privilege on Windows
  symlinkSync(outside, path.join(root, 'escape'), 'junction')
  writeFileSync(path.join(rendererDir, 'index.html'), '<!doctype html><title>Modelwright</title>')
  writeFileSync(path.join(rendererDir, 'assets', 'index-abc.js'), 'export {}')
  writeFileSync(path.join(rendererDir, 'assets', 'ort.wasm'), Buffer.from([0, 97, 115, 109]))
})
afterAll(() => dirs.cleanup())

describe('parseRange', () => {
  it('returns null without a usable Range header', () => {
    expect(parseRange(null, 100)).toBeNull()
    expect(parseRange('items=0-5', 100)).toBeNull()
    expect(parseRange('bytes=0-5,10-15', 100)).toBeNull()
  })

  it('parses closed, open and suffix ranges', () => {
    expect(parseRange('bytes=0-99', 1000)).toEqual({ start: 0, end: 99 })
    expect(parseRange('bytes=500-', 1000)).toEqual({ start: 500, end: 999 })
    expect(parseRange('bytes=-100', 1000)).toEqual({ start: 900, end: 999 })
    expect(parseRange('bytes=-5000', 1000)).toEqual({ start: 0, end: 999 })
    expect(parseRange(' bytes=10-20 ', 1000)).toEqual({ start: 10, end: 20 })
    expect(parseRange('bytes=990-5000', 1000)).toEqual({ start: 990, end: 999 })
    expect(parseRange('bytes=0-0', 1000)).toEqual({ start: 0, end: 0 })
  })

  it('marks invalid ranges as unsatisfiable', () => {
    expect(parseRange('bytes=1000-', 1000)).toBe('unsatisfiable')
    expect(parseRange('bytes=5-2', 1000)).toBe('unsatisfiable')
    expect(parseRange('bytes=-', 1000)).toBe('unsatisfiable')
    expect(parseRange('bytes=-0', 1000)).toBe('unsatisfiable')
    expect(parseRange('bytes=abc', 1000)).toBe('unsatisfiable')
    expect(parseRange('bytes=0-', 0)).toBe('unsatisfiable')
    expect(parseRange('bytes=99999999999999999999-', 1000)).toBe('unsatisfiable')
  })
})

describe('relativePathOf', () => {
  it('decodes plain relative paths', () => {
    expect(relativePathOf('/assets/ast_1/ver_1/model.glb')).toBe('assets/ast_1/ver_1/model.glb')
    expect(relativePathOf('/a/%E8%B4%B4%E5%9B%BE%20x.png')).toBe('a/贴图 x.png')
    expect(relativePathOf('//a///b')).toBe('a/b')
  })

  it('rejects traversal, drive letters and malformed escapes', () => {
    expect(relativePathOf('/')).toBeNull()
    expect(relativePathOf('')).toBeNull()
    expect(relativePathOf('/a/../b')).toBeNull()
    expect(relativePathOf('/a/%2e%2e/b')).toBeNull()
    expect(relativePathOf('/a/./b')).toBeNull()
    expect(relativePathOf('/..%2f..%2fsecret.txt')).toBeNull()
    expect(relativePathOf('/a%5Cb')).toBeNull()
    expect(relativePathOf('/C:/Windows/win.ini')).toBeNull()
    expect(relativePathOf('/model.glb:stream')).toBeNull()
    expect(relativePathOf('/a/%00')).toBeNull()
    expect(relativePathOf('/a/%E0%A4%A')).toBeNull()
    expect(relativePathOf('/secret.txt.')).toBeNull()
    expect(relativePathOf('/secret.txt%20')).toBeNull()
  })
})

describe('resolveInside', () => {
  it('resolves an existing file below the root', async () => {
    const abs = await resolveInside(root, 'assets/ast_1/ver_1/model.glb')
    expect(abs).not.toBeNull()
    expect(path.basename(abs ?? '')).toBe('model.glb')
  })

  it('returns null for missing files and paths outside the root', async () => {
    expect(await resolveInside(root, 'assets/nope.glb')).toBeNull()
    expect(await resolveInside(root, '')).toBeNull()
    expect(await resolveInside(root, '.')).toBeNull()
    expect(await resolveInside(root, '../outside/secret.txt')).toBeNull()
    expect(await resolveInside(root, path.join(outside, 'secret.txt'))).toBeNull()
  })

  it('refuses a junction that leads out of the root', async () => {
    expect(await resolveInside(root, 'escape/secret.txt')).toBeNull()
  })
})

describe('serveFile', () => {
  const file = (): string => path.join(root, 'assets', 'ast_1', 'ver_1', 'model.glb')
  const get = (headers: Record<string, string> = {}, method = 'GET'): Request => new Request('m3d-asset://lib/x', { method, headers })

  it('serves the whole file with its headers', async () => {
    const res = await serveFile(get(), file(), { 'X-Extra': '1' })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('model/gltf-binary')
    expect(res.headers.get('content-length')).toBe('1000')
    expect(res.headers.get('accept-ranges')).toBe('bytes')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(res.headers.get('x-extra')).toBe('1')
    expect(Buffer.from(await res.arrayBuffer()).equals(MODEL)).toBe(true)
  })

  it('answers a range request with 206 and the requested bytes', async () => {
    const res = await serveFile(get({ Range: 'bytes=100-199' }), file())
    expect(res.status).toBe(206)
    expect(res.headers.get('content-range')).toBe('bytes 100-199/1000')
    expect(res.headers.get('content-length')).toBe('100')
    expect(Buffer.from(await res.arrayBuffer()).equals(MODEL.subarray(100, 200))).toBe(true)

    const suffix = await serveFile(get({ Range: 'bytes=-10' }), file())
    expect(suffix.headers.get('content-range')).toBe('bytes 990-999/1000')
    expect(Buffer.from(await suffix.arrayBuffer()).equals(MODEL.subarray(990))).toBe(true)
  })

  it('answers an unsatisfiable range with 416 and the file size', async () => {
    const res = await serveFile(get({ Range: 'bytes=1000-' }), file(), { 'Access-Control-Allow-Origin': 'm3d-app://app' })
    expect(res.status).toBe(416)
    expect(res.headers.get('content-range')).toBe('bytes */1000')
    expect(res.headers.get('access-control-allow-origin')).toBe('m3d-app://app')
    expect(await res.text()).toBe('')
  })

  it('answers HEAD without a body', async () => {
    const res = await serveFile(get({}, 'HEAD'), file())
    expect(res.status).toBe(200)
    expect(res.headers.get('content-length')).toBe('1000')
    expect(await res.text()).toBe('')
  })

  it('answers 404 for missing files', async () => {
    expect((await serveFile(get(), path.join(root, 'nope.glb'))).status).toBe(404)
    expect((await serveFile(get(), root)).status).toBe(404)
  })

  it('serves an empty file', async () => {
    const res = await serveFile(get(), path.join(root, 'empty.bin'))
    expect(res.status).toBe(200)
    expect(res.headers.get('content-length')).toBe('0')
    expect(await res.text()).toBe('')
  })

  it('maps file extensions to content types', () => {
    expect(mimeOf('a/index.HTML')).toBe('text/html; charset=utf-8')
    expect(mimeOf('x.js')).toBe('text/javascript; charset=utf-8')
    expect(mimeOf('x.mjs')).toBe('text/javascript; charset=utf-8')
    expect(mimeOf('x.wasm')).toBe('application/wasm')
    expect(mimeOf('x.css')).toBe('text/css; charset=utf-8')
    expect(mimeOf('x.glb')).toBe('model/gltf-binary')
    expect(mimeOf('x.webp')).toBe('image/webp')
    expect(mimeOf('x.unknown')).toBe('application/octet-stream')
  })
})

describe('m3d-asset handler', () => {
  const APP = 'm3d-app://app'
  const handler = (): ReturnType<typeof createAssetHandler> =>
    createAssetHandler({ libraryRoot: () => root, host: 'lib', allowedOrigins: new Set([APP, 'http://localhost:5173']), defaultOrigin: APP })
  const req = (url: string, init: RequestInit = {}): Request => new Request(url, init)

  it('serves a library file to the app origin with CORS headers', async () => {
    const res = await handler()(req('m3d-asset://lib/assets/ast_1/ver_1/model.glb?v=3'), APP)
    expect(res.status).toBe(200)
    expect(res.headers.get('access-control-allow-origin')).toBe(APP)
    expect(res.headers.get('cross-origin-resource-policy')).toBe('cross-origin')
    expect(res.headers.get('access-control-expose-headers')).toContain('Content-Range')
    expect(Buffer.from(await res.arrayBuffer()).equals(MODEL)).toBe(true)
  })

  it('serves file names with spaces and Chinese characters', async () => {
    const url = `m3d-asset://lib/assets/ast_1/ver_1/${encodeURIComponent('带 空格 的贴图.png')}`
    const res = await handler()(req(url), APP)
    expect(res.status).toBe(200)
    expect(await res.text()).toBe('png')
  })

  it('echoes the dev server origin and defaults to the app origin', async () => {
    const dev = await handler()(req('m3d-asset://lib/empty.bin'), 'http://localhost:5173')
    expect(dev.headers.get('access-control-allow-origin')).toBe('http://localhost:5173')
    const own = await handler()(req('m3d-asset://lib/empty.bin'), undefined)
    expect(own.status).toBe(200)
    expect(own.headers.get('access-control-allow-origin')).toBe(APP)
  })

  it('refuses other and opaque origins', async () => {
    expect((await handler()(req('m3d-asset://lib/empty.bin'), 'https://evil.example')).status).toBe(403)
    expect((await handler()(req('m3d-asset://lib/empty.bin'), null)).status).toBe(403)
    expect((await handler()(req('m3d-asset://lib/empty.bin'), 'm3d-asset://lib')).status).toBe(403)
  })

  it('answers range requests with 206 or 416', async () => {
    const part = await handler()(req('m3d-asset://lib/assets/ast_1/ver_1/model.glb', { headers: { Range: 'bytes=0-99' } }), APP)
    expect(part.status).toBe(206)
    expect(part.headers.get('content-range')).toBe('bytes 0-99/1000')
    expect((await part.arrayBuffer()).byteLength).toBe(100)
    const bad = await handler()(req('m3d-asset://lib/assets/ast_1/ver_1/model.glb', { headers: { Range: 'bytes=5000-' } }), APP)
    expect(bad.status).toBe(416)
    expect(bad.headers.get('access-control-allow-origin')).toBe(APP)
  })

  it('answers 404 for a missing file, another host and the root', async () => {
    const missing = await handler()(req('m3d-asset://lib/assets/nope.glb'), APP)
    expect(missing.status).toBe(404)
    expect(missing.headers.get('access-control-allow-origin')).toBe(APP)
    expect((await handler()(req('m3d-asset://grant/empty.bin'), APP)).status).toBe(404)
    expect((await handler()(req('m3d-asset://lib/'), APP)).status).toBe(404)
    expect((await handler()(req('m3d-asset://lib/assets'), APP)).status).toBe(404)
  })

  it('answers 204 for a missing file requested with ifPresent', async () => {
    const none = await handler()(req('m3d-asset://lib/assets/ast_1/ver_1/model.mtl?ifPresent'), APP)
    expect(none.status).toBe(204)
    expect(none.headers.get('access-control-allow-origin')).toBe(APP)
    expect(await none.text()).toBe('')
    const there = await handler()(req('m3d-asset://lib/assets/ast_1/ver_1/model.glb?ifPresent'), APP)
    expect(there.status).toBe(200)
    expect(Buffer.from(await there.arrayBuffer()).equals(MODEL)).toBe(true)
    expect((await handler()(req('m3d-asset://lib/assets/nope.mtl?ifPresent'), 'https://evil.example')).status).toBe(403)
    const outsideFile = await handler()(req('m3d-asset://lib/escape/secret.txt?ifPresent'), APP)
    expect(await outsideFile.text()).not.toContain('top secret')
  })

  it('refuses paths outside the library root', async () => {
    const attempts = [
      'm3d-asset://lib/../outside/secret.txt',
      'm3d-asset://lib/%2e%2e/outside/secret.txt',
      'm3d-asset://lib/..%2Foutside%2Fsecret.txt',
      'm3d-asset://lib/assets/..%5C..%5C..%5Coutside%5Csecret.txt',
      'm3d-asset://lib/escape/secret.txt',
      `m3d-asset://lib/${encodeURIComponent(path.join(outside, 'secret.txt'))}`,
      `m3d-asset://lib/${path.join(outside, 'secret.txt').replace(/\\/g, '/')}`,
      'm3d-asset://lib/C:/Windows/win.ini',
      'm3d-asset://lib//C:/Windows/win.ini',
      'm3d-asset://lib/%5C%5Clocalhost%5Cc$%5CWindows%5Cwin.ini'
    ]
    for (const url of attempts) {
      const res = await handler()(req(url), APP)
      expect([403, 404], url).toContain(res.status)
      expect(await res.text(), url).not.toContain('top secret')
    }
  })

  it('follows a change of the library root', async () => {
    let current = root
    const h = createAssetHandler({ libraryRoot: () => current, host: 'lib', allowedOrigins: new Set([APP]), defaultOrigin: APP })
    expect((await h(req('m3d-asset://lib/secret.txt'), APP)).status).toBe(404)
    current = outside
    expect(await (await h(req('m3d-asset://lib/secret.txt'), APP)).text()).toBe('top secret')
    expect((await h(req('m3d-asset://lib/empty.bin'), APP)).status).toBe(404)
  })

  it('serves extra folders under their own host', async () => {
    const h = createAssetHandler({ libraryRoot: () => root, host: 'lib', extraRoots: { demo: outside }, allowedOrigins: new Set([APP]), defaultOrigin: APP })
    const res = await h(req('m3d-asset://demo/secret.txt'), APP)
    expect(res.status).toBe(200)
    expect(res.headers.get('access-control-allow-origin')).toBe(APP)
    expect(await res.text()).toBe('top secret')
    expect((await h(req('m3d-asset://lib/secret.txt'), APP)).status).toBe(404)
    expect((await h(req('m3d-asset://demo/empty.bin'), APP)).status).toBe(404)
    expect((await h(req('m3d-asset://other/secret.txt'), APP)).status).toBe(404)
    expect((await h(req('m3d-asset://demo/secret.txt'), 'https://evil.example')).status).toBe(403)
    for (const url of ['m3d-asset://demo/../library/empty.bin', 'm3d-asset://demo/%2e%2e/library/empty.bin', 'm3d-asset://demo/C:/Windows/win.ini']) {
      expect([403, 404], url).toContain((await h(req(url), APP)).status)
    }
    expect((await handler()(req('m3d-asset://demo/secret.txt'), APP)).status).toBe(404)
  })

  it('answers a preflight and refuses writes', async () => {
    const preflight = await handler()(req('m3d-asset://lib/empty.bin', { method: 'OPTIONS' }), APP)
    expect(preflight.status).toBe(204)
    expect(preflight.headers.get('access-control-allow-headers')).toBe('Range')
    expect((await handler()(req('m3d-asset://lib/empty.bin', { method: 'DELETE' }), APP)).status).toBe(405)
  })
})

describe('m3d-app handler', () => {
  const handler = (): ReturnType<typeof createAppHandler> => createAppHandler({ rendererDir, host: 'app' })

  it('serves index.html with the CSP and isolation headers', async () => {
    for (const url of ['m3d-app://app/', 'm3d-app://app/index.html']) {
      const res = await handler()(new Request(url))
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8')
      expect(res.headers.get('content-security-policy')).toBe(buildCsp())
      expect(res.headers.get('cross-origin-opener-policy')).toBe('same-origin')
      expect(res.headers.get('cross-origin-embedder-policy')).toBe('require-corp')
      expect(await res.text()).toContain('Modelwright')
    }
  })

  it('serves bundle files with their content types', async () => {
    const js = await handler()(new Request('m3d-app://app/assets/index-abc.js'))
    expect(js.status).toBe(200)
    expect(js.headers.get('content-type')).toBe('text/javascript; charset=utf-8')
    expect(js.headers.get('cross-origin-embedder-policy')).toBe('require-corp')
    const wasm = await handler()(new Request('m3d-app://app/assets/ort.wasm'))
    expect(wasm.headers.get('content-type')).toBe('application/wasm')
  })

  it('falls back to index.html for app routes only', async () => {
    const route = await handler()(new Request('m3d-app://app/workspace/generate'))
    expect(route.status).toBe(200)
    expect(route.headers.get('content-type')).toBe('text/html; charset=utf-8')
    const missing = await handler()(new Request('m3d-app://app/assets/missing.js'))
    expect(missing.status).toBe(404)
    expect(missing.headers.get('content-security-policy')).toBe(buildCsp())
  })

  it('refuses other hosts, other methods and traversal', async () => {
    expect((await handler()(new Request('m3d-app://evil/index.html'))).status).toBe(404)
    expect((await handler()(new Request('m3d-app://app/index.html', { method: 'POST', body: 'x' }))).status).toBe(405)
    const res = await handler()(new Request('m3d-app://app/..%2F..%2Foutside%2Fsecret.txt'))
    expect(res.status).toBe(404)
    expect(await res.text()).not.toContain('top secret')
  })
})

describe('buildCsp', () => {
  const directives = (csp: string): Map<string, string[]> =>
    new Map(csp.split(';').map((d) => {
      const [name = '', ...values] = d.trim().split(/\s+/)
      return [name, values] as [string, string[]]
    }))

  it('allows no http or https source in production', () => {
    const csp = buildCsp()
    expect(csp).not.toMatch(/https?:/)
    expect(csp).not.toMatch(/\bws:|\bwss:/)
    expect(csp).not.toContain('*')
    expect(csp).not.toContain("'unsafe-eval'")
    const d = directives(csp)
    expect(d.get('default-src')).toEqual(["'none'"])
    expect(d.get('script-src')).toEqual(["'self'", "'wasm-unsafe-eval'"])
    expect(d.get('img-src')).toEqual(["'self'", 'data:', 'blob:', 'm3d-asset:'])
    expect(d.get('connect-src')).toEqual(["'self'", 'data:', 'blob:', 'm3d-asset:'])
    expect(d.get('worker-src')).toEqual(["'self'", 'blob:'])
    expect(d.get('object-src')).toEqual(["'none'"])
    expect(d.get('base-uri')).toEqual(["'none'"])
    expect(d.get('frame-ancestors')).toEqual(["'none'"])
    expect(d.get('form-action')).toEqual(["'none'"])
  })

  it('allows the dev server in development', () => {
    const d = directives(buildCsp({ devServerOrigin: 'http://localhost:5173' }))
    expect(d.get('script-src')).toEqual(["'self'", "'unsafe-inline'", "'wasm-unsafe-eval'"])
    expect(d.get('connect-src')).toEqual(["'self'", 'data:', 'blob:', 'm3d-asset:', 'ws://localhost:5173'])
    expect(d.get('img-src')).toEqual(["'self'", 'data:', 'blob:', 'm3d-asset:'])
  })
})
