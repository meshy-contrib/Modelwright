import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { afterAll, afterEach, describe, expect, it } from 'vitest'
import { AppFailure, appError } from '@shared/common'
import { BRIDGE_HOST, BRIDGE_PROTOCOL } from '@shared/bridge/protocol'
import type { RegisterRequest } from '@shared/bridge/protocol'
import { createBridgeServer } from '@main/bridge'
import type { BridgeHost, BridgeServer } from '@main/bridge'
import { testLogger } from '../infra/helpers'
import { cleanupTempDirs, createProject, tempDir } from './fixtures'

let server: BridgeServer | null = null

afterEach(async () => {
  await server?.stop()
  server = null
})
afterAll(cleanupTempDirs)

/** Starts the server, registers one editor and returns a way to post as the plugin does. */
async function connect(requestDelivery: BridgeHost['requestDelivery']) {
  const root = tempDir('bridge')
  const host: BridgeHost = {
    appVersion: '0.1.37',
    bundledPluginVersion: '0.1.39',
    minPluginVersion: '0.1.0',
    listLibrary: async () => ({ items: [], total: 0 }),
    readThumbnailPng: async () => null,
    requestDelivery
  }
  const discoveryDir = path.join(root, 'discovery')
  server = createBridgeServer({ host, log: testLogger(), clock: { now: () => Date.now(), sleep: () => Promise.resolve() }, discoveryDir })
  const port = await server.start(0)
  const { token } = JSON.parse(fs.readFileSync(path.join(discoveryDir, 'bridge.json'), 'utf8')) as { token: string }
  const post = (route: string, body: unknown): Promise<Response> =>
    fetch(`http://${BRIDGE_HOST}:${port}${route}`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(body) })
  const editor: RegisterRequest = {
    sessionId: 's1',
    projectPath: createProject(root, 'Game', { version: '2022.3.62f3', pluginVersion: '0.1.39' }),
    projectName: 'Game',
    unityVersion: '2022.3.62f3',
    isTuanjie: false,
    renderPipeline: 'builtin',
    colorSpace: 'Linear',
    buildTarget: 'StandaloneWindows64',
    pluginVersion: '0.1.39',
    protocol: BRIDGE_PROTOCOL,
    pid: 1,
    gltfImporter: 'none',
    gltfImporterVersion: '',
    importRoot: 'Assets/Modelwright',
    state: 'ready',
    maxTextureSize: 0
  }
  const { editorId } = (await (await post('/v1/editors/register', editor)).json()) as { editorId: string }
  return () => post('/v1/deliveries', { editorId, assetId: 'ast_1', placeInScene: true })
}

describe('who may talk to the bridge', () => {
  async function listen(): Promise<{ port: number; token: string; file: string; ask(headers: Record<string, string>): Promise<number> }> {
    const discoveryDir = path.join(tempDir('bridge-access'), 'discovery')
    const host: BridgeHost = {
      appVersion: '0.1.37',
      bundledPluginVersion: '0.1.39',
      minPluginVersion: '0.1.0',
      listLibrary: async () => ({ items: [], total: 0 }),
      readThumbnailPng: async () => null,
      requestDelivery: async () => undefined
    }
    server = createBridgeServer({ host, log: testLogger(), clock: { now: () => Date.now(), sleep: () => Promise.resolve() }, discoveryDir })
    const port = await server.start(0)
    const file = path.join(discoveryDir, 'bridge.json')
    const { token } = JSON.parse(fs.readFileSync(file, 'utf8')) as { token: string }
    // `fetch` does not let a caller set Host
    const ask = (headers: Record<string, string>): Promise<number> =>
      new Promise((resolve, reject) => {
        http
          .get({ host: BRIDGE_HOST, port, path: '/v1/library', headers }, (response) => {
            response.resume()
            resolve(response.statusCode ?? 0)
          })
          .on('error', reject)
      })
    return { port, token, file, ask }
  }

  it('answers the plugin, which sends the token from the discovery file', async () => {
    const { token, ask, port } = await listen()
    expect(await ask({ Authorization: `Bearer ${token}` })).toBe(200)
    expect(await ask({ Authorization: `Bearer ${token}`, Host: `localhost:${port}` })).toBe(200)
  })

  it('refuses a request without the token or with another one', async () => {
    const { token, ask } = await listen()
    expect(await ask({})).toBe(401)
    expect(await ask({ Authorization: `Bearer ${token.slice(0, -1)}` })).toBe(401)
    expect(await ask({ Authorization: `Bearer ${'0'.repeat(token.length)}` })).toBe(401)
    expect(await ask({ Authorization: token })).toBe(401)
  })

  it('refuses a web page and another host name, with the right token too', async () => {
    const { token, ask, port } = await listen()
    const Authorization = `Bearer ${token}`
    expect(await ask({ Authorization, Origin: 'https://example.com' })).toBe(403)
    expect(await ask({ Authorization, Origin: `http://${BRIDGE_HOST}:${port}` })).toBe(403)
    expect(await ask({ Authorization, Host: `rebound.example.com:${port}` })).toBe(403)
    expect(await ask({ Authorization, Host: BRIDGE_HOST })).toBe(403)
  })

  it('removes its discovery file on stop, and leaves the one another running app wrote', async () => {
    const own = await listen()
    await server?.stop()
    expect(fs.existsSync(own.file)).toBe(false)

    const second = await listen()
    const other = JSON.stringify({ ...(JSON.parse(fs.readFileSync(second.file, 'utf8')) as object), token: 'f'.repeat(second.token.length), pid: 1 })
    fs.writeFileSync(second.file, other)
    await server?.stop()
    expect(fs.readFileSync(second.file, 'utf8')).toBe(other)
  })
})

describe('a delivery requested in the plugin window', () => {
  it('answers 202 once the task was created', async () => {
    const request = await connect(async () => undefined)
    expect((await request()).status).toBe(202)
  })

  it('answers 404 when the asset was deleted', async () => {
    const request = await connect(async () => {
      throw new AppFailure(appError('not_found', 'Asset ast_1 not found'))
    })
    const response = await request()
    expect(response.status).toBe(404)
    expect(await response.json()).toEqual({ error: 'Asset ast_1 not found' })
  })
})
