import fs from 'node:fs'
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
