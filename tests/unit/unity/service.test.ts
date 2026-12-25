import fs from 'node:fs'
import path from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import type { AssetId, DeliveryId, VersionId } from '@shared/common'
import { ackRequestSchema } from '@shared/bridge/protocol'
import type { AckRequest } from '@shared/bridge/protocol'
import type { ModelwrightManifest } from '@shared/bridge/sidecar'
import type { ConnectedEditor, Delivery, DeliveryOptions } from '@shared/domain/engine'
import type { UnityPackRequest } from '@main/core/mesh/types'
import { buildUnityImport } from '@main/core/presets/unity'
import { unityGuid } from '@main/core/unity/guid'
import { createUnityService } from '@main/core/unity/service'
import type { UnityServiceDeps } from '@main/core/unity/service'
import { createDeliveryStore } from '@main/core/unity/store'
import { openDb } from '@main/db'
import type { Db } from '@main/db/types'
import { defaultSettings } from '@main/settings/defaults'
import { testLogger } from '../infra/helpers'
import { cleanupTempDirs, createBundledPlugin, createProject, tempDir, write } from './fixtures'

const PLUGIN = '0.1.39'
const ASSET = 'ast_01jb2y4m0k3f9a2cwxyz' as AssetId
const VERSION = 'ver_01jb2y4m0k3f9a2cwxyz' as VersionId
const FIRST = 'dlv_01jb2y4m0kaaaaaaaaaa' as DeliveryId
const SECOND = 'dlv_01jb2y4m0kbbbbbbbbbb' as DeliveryId
const FOLDER = 'Assets/Modelwright/WoodenChair_2cwxyz'
const SIDECAR = `${FOLDER}/WoodenChair.modelwright.json`

const OPTIONS: DeliveryOptions = {
  format: 'auto',
  placeInScene: false,
  select: false,
  ping: false,
  frame: false,
  collider: 'auto',
  lodGroup: true,
  createPrefab: true,
  staticFlags: false,
  asNewCopy: false,
  focusEditor: false,
  textureMaxSize: null
}

const databases: Db[] = []

afterAll(() => {
  for (const db of databases) db.close()
  cleanupTempDirs()
})

/** A project open in a connected editor without a glTF importer. `answer` replies to every command. */
function setup(answer: () => Promise<AckRequest>, seed?: Partial<Delivery>, format: 'glb' | 'fbx' | 'obj' = 'glb') {
  const root = tempDir('service')
  const project = createProject(root, 'Game', { version: '2022.3.62f3', pluginVersion: PLUGIN })
  const model = path.join(root, `WoodenChair.${format}`)
  write(model, 'model')
  const attach = (role: string, name: string, label: string | null = null): object => {
    write(path.join(root, name), name)
    return { role, format: name.split('.').pop(), path: path.join(root, name), label }
  }
  const version = { id: VERSION, assetId: ASSET, parentId: null, provenance: null, op: 'import', kind: 'static', files: [{ role: 'model', format, path: model }], pipeline: null, preset: null, stats: null }
  const db = openDb(':memory:')
  databases.push(db)
  const store = createDeliveryStore(db)
  const now = new Date().toISOString()
  if (seed !== undefined) {
    const record = { assetId: ASSET, versionId: VERSION, assetName: 'Chair', engine: 'unity', projectPath: project, projectName: 'Game', options: OPTIONS, format: 'glb', decision: null, kind: 'static', slug: 'WoodenChair', targetDir: FOLDER, manifestPath: SIDECAR, revision: 1, files: [], ack: null, warnings: [], error: null, jobId: null, createdAt: now, updatedAt: now, ...seed }
    store.save(record as Delivery, '')
  }
  const editor = { editorId: 'ed_1', sessionId: 's1', projectPath: project, projectName: 'Game', unityVersion: '2022.3.62f3', renderPipeline: 'builtin', pluginVersion: PLUGIN, pid: 1, gltfImporter: 'none', gltfImporterVersion: '', importRoot: '', state: 'ready', needsUpgrade: false } as unknown as ConnectedEditor
  const editors = [editor]
  const listeners = new Map<string, Array<(...args: unknown[]) => void>>()
  const sendCommand = vi.fn(answer)
  const bridge = {
    editors: () => editors,
    findEditorForProject: () => editors[0] ?? null,
    pendingImports: () => [],
    useImportLedger: () => undefined,
    waitForEditor: () => new Promise(() => undefined),
    sendCommand,
    on: (event: string, listener: (...args: unknown[]) => void) => {
      listeners.set(event, [...(listeners.get(event) ?? []), listener])
      return () => undefined
    }
  }
  const settings = defaultSettings(root)
  const service = createUnityService({
    db,
    paths: { unityPlugin: createBundledPlugin(root, PLUGIN), temp: path.join(root, 'temp') },
    log: testLogger(),
    clock: { now: () => Date.now() },
    settings: { get: () => settings, patchWith: async (change: (current: typeof settings) => { unity?: object } | null) => void Object.assign(settings.unity, change(settings)?.unity) },
    presets: { unityImport: buildUnityImport },
    mesh: {
      packForUnity: async ({ outputDir, slug, keepTextures }: UnityPackRequest) => {
        write(path.join(outputDir, `${slug}.glb`), keepTextures === true ? 'textures inside' : 'textures beside')
        return { modelFile: `${slug}.glb`, triangles: 1, vertices: 3, boundsMin: [0, 0, 0], boundsMax: [1, 1, 1], materials: [], textures: [], lodNodes: [] }
      }
    },
    library: {
      getVersion: () => version,
      getAsset: () => ({ id: ASSET, name: 'Chair', slug: 'WoodenChair', category: 'Props', folderId: null }),
      abs: (file: string) => file
    },
    providers: { status: async () => null, model3d: () => null },
    bridge,
    hubConfigDirs: [],
    processes: { list: async () => [], activate: async () => false }
  } as unknown as UnityServiceDeps)
  return {
    project,
    service,
    store,
    settings,
    editors,
    sendCommand,
    version,
    attach,
    send: async (deliveryId: DeliveryId) => {
      await service.deliver({ deliveryId, versionId: VERSION, projectPath: project, options: OPTIONS, formatChoice: null, jobId: null }, () => undefined, new AbortController().signal)
      return JSON.parse(fs.readFileSync(path.join(project, SIDECAR), 'utf8')) as ModelwrightManifest
    },
    connect: () => listeners.get('editorConnected')?.forEach((listener) => listener(editor)),
    answer: (reply: AckRequest) => listeners.get('ack')?.forEach((listener) => listener(editor, reply)),
    installGltfast: (deliveryId: DeliveryId, signal = new AbortController().signal) =>
      service.deliver({ deliveryId, versionId: VERSION, projectPath: project, options: OPTIONS, formatChoice: 'install-gltfast', jobId: null }, () => undefined, signal)
  }
}

const ack = (reply: Partial<AckRequest>): AckRequest => ackRequestSchema.parse({ commandId: 'cmd_1', deliveryId: '', ...reply })

describe('sending with a glTFast install', () => {
  it('cancels while Unity is still installing', async () => {
    const { service, sendCommand, installGltfast } = setup(() => new Promise(() => undefined))
    const abort = new AbortController()
    const send = installGltfast(FIRST, abort.signal)
    await vi.waitFor(() => expect(sendCommand).toHaveBeenCalled())
    abort.abort()
    await expect(send).rejects.toMatchObject({ error: { kind: 'cancelled' } })
    expect(service.getDelivery(FIRST)).toMatchObject({ status: 'cancelled', decision: null })
  })

  it('keeps the folder and files of the delivery during the install and after a cancel', async () => {
    const files: Delivery['files'] = [{ name: 'WoodenChair.glb', role: 'model', bytes: 11 }]
    const { service, sendCommand, installGltfast } = setup(() => new Promise(() => undefined), { id: SECOND, status: 'needs_choice', files })
    const abort = new AbortController()
    const send = installGltfast(SECOND, abort.signal)
    await vi.waitFor(() => expect(sendCommand).toHaveBeenCalled())
    expect(service.getDelivery(SECOND)).toMatchObject({ status: 'preparing', targetDir: FOLDER, revision: 1, files })
    abort.abort()
    await expect(send).rejects.toMatchObject({ error: { kind: 'cancelled' } })
    expect(service.getDelivery(SECOND)).toMatchObject({ status: 'cancelled', targetDir: FOLDER, revision: 1, files })
  })

  it('keeps the link to the replaced delivery when the install fails', async () => {
    const { installGltfast } = setup(async () => ack({ status: 'failed', error: 'no such package' }), { id: SECOND, status: 'needs_choice', replaced: FIRST })
    expect(await installGltfast(SECOND)).toMatchObject({ status: 'needs_choice', targetDir: FOLDER, replaced: FIRST })
  })

  it('offers the install again after Unity could not reach its package server', async () => {
    const { installGltfast } = setup(async () => ack({ status: 'failed', error: 'Cannot connect to packages.unity.com' }))
    expect(await installGltfast(FIRST)).toMatchObject({ status: 'needs_choice', decision: { options: expect.arrayContaining(['install-gltfast']) } })
  })
})

describe('deliveries written while Unity was closed', () => {
  it('drops the outstanding import warning once Unity confirms it', async () => {
    const { project, service, connect } = setup(async () => ack({ status: 'imported', deliveryId: FIRST }), {
      id: FIRST,
      status: 'written',
      serviceLevel: 'A1',
      warnings: [
        { code: 'editor_quit', zh: '', en: '', ja: '' },
        { code: 'user_file_kept', zh: '', en: '', ja: '' }
      ]
    })
    write(path.join(project, SIDECAR), JSON.stringify({ schema: 1, assetId: ASSET, deliveryId: FIRST, model: { file: 'WoodenChair.glb' } }))
    connect()
    await vi.waitFor(() => expect(service.getDelivery(FIRST)?.status).toBe('imported'))
    expect(service.getDelivery(FIRST)?.warnings.map((w) => w.code)).toEqual(['user_file_kept'])
  })

  it('puts one full stop after the reason Unity gave', async () => {
    const { project, service, connect } = setup(async () => ack({ status: 'failed', deliveryId: FIRST, error: '清单文件无效（slug），请在模匠中重新发送。' }), { id: FIRST, status: 'written', serviceLevel: 'A1' })
    write(path.join(project, SIDECAR), JSON.stringify({ schema: 1, assetId: ASSET, deliveryId: FIRST, model: { file: 'WoodenChair.glb' } }))
    connect()
    await vi.waitFor(() => expect(service.getDelivery(FIRST)?.warnings).toHaveLength(1))
    expect(service.getDelivery(FIRST)?.warnings[0]?.zh).toContain('重新发送。文件仍在项目中')
  })
})

describe('records of earlier sends', () => {
  it('marks the record whose files a later send replaced, also in a relocated project', async () => {
    const { project, service, store } = setup(async () => ack({ status: 'imported', deliveryId: SECOND }), { id: FIRST, status: 'written', serviceLevel: 'A0', projectPath: 'D:\\Old\\Game' }, 'fbx')
    store.moveIdentity('D:\\Old\\Game', project)
    await service.listProjects(true)
    const announced: Delivery[] = []
    service.onDelivery((delivery) => announced.push(delivery))
    const model = { file: 'WoodenChair.fbx', guid: unityGuid(ASSET, 'model:WoodenChair.fbx') }
    write(path.join(project, SIDECAR), JSON.stringify({ schema: 1, assetId: ASSET, deliveryId: FIRST, model }))
    const sent = await service.deliver({ deliveryId: SECOND, versionId: VERSION, projectPath: project, options: OPTIONS, formatChoice: null, jobId: null }, () => undefined, new AbortController().signal)
    expect(sent).toMatchObject({ targetDir: FOLDER, replaced: FIRST })
    expect(service.getDelivery(FIRST)).toMatchObject({ status: 'written', warnings: [{ code: 'superseded' }] })
    expect(announced.find((delivery) => delivery.id === FIRST)?.home?.path).toBe(project)
  })

  it('names the last folder of a project that was relocated and is missing again', async () => {
    const { project, service, store, settings } = setup(() => new Promise(() => undefined), { id: FIRST, status: 'imported' })
    const gone = path.join(path.dirname(project), 'Moved', 'Game')
    store.moveIdentity(project, gone)
    settings.unity.projects.push({ path: gone, manual: true, prefs: { pinned: false, format: 'auto', importRoot: null } })
    expect(await service.deliveryHome(FIRST)).toEqual({ home: null, movedAway: false, lostPath: gone })
  })
})

describe('the project list', () => {
  it('keeps a project that is added during a scan', async () => {
    const { project, service } = setup(() => new Promise(() => undefined))
    const added = createProject(path.dirname(project), 'New', { version: '2022.3.62f3' })
    let release = (): void => undefined
    const held = new Promise<void>((resolve) => (release = resolve))
    const read = fs.promises.readFile
    const reading = vi.spyOn(fs.promises, 'readFile').mockImplementation((async (...args: Parameters<typeof read>) => {
      if (String(args[0]).startsWith(project)) await held
      return read(...args)
    }) as typeof read)
    const scan = service.listProjects(true)
    await vi.waitFor(() => expect(reading).toHaveBeenCalled())
    await service.addProject(added)
    release()
    expect((await scan).map((p) => path.basename(p.path)).sort()).toEqual(['Game', 'New'])
    expect(service.missingProjects()).toEqual([])
    reading.mockRestore()
  })
})

describe('files without a GLB', () => {
  it('sends the side files of an OBJ and removes stale ones', async () => {
    const { project, version, attach, send } = setup(async () => ack({ status: 'imported' }), undefined, 'obj')
    const model = version.files[0]!
    version.files = [model, attach('texture', 'wood.png'), attach('other', 'chair.mtl')] as typeof version.files
    const names = async (deliveryId: DeliveryId): Promise<string[]> => (await send(deliveryId)).files.map((file) => file.name)
    expect(await names(FIRST)).toEqual(['wood.png', 'chair.mtl', 'WoodenChair.obj'])
    expect(fs.readFileSync(path.join(project, FOLDER, 'chair.mtl'), 'utf8')).toBe('chair.mtl')
    version.files = [model, attach('other', 'chair.mtl')] as typeof version.files
    expect(await names(SECOND)).toEqual(['chair.mtl', 'WoodenChair.obj'])
    expect(fs.existsSync(path.join(project, FOLDER, 'wood.png'))).toBe(false)
  })

  it('sends the loop flag of attached clip files', async () => {
    const { version, attach, send } = setup(async () => ack({ status: 'imported' }), undefined, 'fbx')
    version.kind = 'rigged'
    version.files.push(attach('animation', 'a.fbx', '待机') as (typeof version.files)[number], attach('animation', 'b.fbx', '挥手') as (typeof version.files)[number])
    const sidecar = await send(FIRST)
    expect(sidecar.import.animationType).toBe('generic')
    expect(sidecar.animations.map((clip) => [clip.name, clip.loop])).toEqual([['待机', true], ['挥手', false]])
  })

  it('names attached clips after their motion, also when another one is removed', async () => {
    const { version, attach, send } = setup(async () => ack({ status: 'imported' }), undefined, 'fbx')
    version.kind = 'rigged'
    const model = version.files[0]!
    const clips = ['待机', '走路', '走 路', 'Standing Idle', 'The Walk'].map((label, i) => attach('animation', `${i}.fbx`, label) as (typeof version.files)[number])
    version.files = [model, ...clips]
    expect((await send(FIRST)).animations.map((clip) => clip.file)).toEqual(['DaiJi', 'ZouLu', 'ZouLu01', 'StandingIdle', 'TheWalk'].map((name) => `WoodenChair@${name}.fbx`))
    version.files = [model, ...clips.slice(1)]
    expect((await send(SECOND)).animations.map((clip) => clip.file)).toEqual(['ZouLu', 'ZouLu01', 'StandingIdle', 'TheWalk'].map((name) => `WoodenChair@${name}.fbx`))
  })
})

describe('a project without the plugin', () => {
  it('updates a copy without digests and puts the textures into the GLB', async () => {
    const { project, editors, send } = setup(async () => ack({}), { id: FIRST, status: 'written' })
    editors.pop()
    fs.rmSync(path.join(project, 'Packages', 'com.modelwright.bridge'), { recursive: true })
    write(path.join(project, 'Packages', 'manifest.json'), JSON.stringify({ dependencies: { 'com.unity.cloud.gltfast': '6.13.0' } }))
    const model = { file: 'WoodenChair.glb', guid: unityGuid(ASSET, 'model:WoodenChair.glb') }
    write(path.join(project, FOLDER, model.file), 'textures beside')
    write(path.join(project, SIDECAR), JSON.stringify({ schema: 1, assetId: ASSET, deliveryId: FIRST, revision: 1, model }))
    expect(await send(SECOND)).toMatchObject({ deliveryId: SECOND, revision: 2 })
    expect(fs.readFileSync(path.join(project, FOLDER, model.file), 'utf8')).toBe('textures inside')
  })
})

describe('the plan of a send', () => {
  it('shows the folder of the chosen format while the format question is open', async () => {
    const { project, service } = setup(() => new Promise(() => undefined))
    const model = { file: 'WoodenChair.obj', guid: unityGuid(ASSET, 'model:WoodenChair.obj') }
    write(path.join(project, SIDECAR), JSON.stringify({ schema: 1, assetId: ASSET, deliveryId: FIRST, model }))
    const recommended = await service.planDelivery(VERSION, project, OPTIONS)
    expect(recommended).toMatchObject({ decision: { action: 'ask', recommended: 'install-gltfast' }, targetDir: `${FOLDER}_c2`, redelivery: false })
    expect(recommended.warnings.map((warning) => warning.code)).toEqual(['copy_name_differs'])
    expect(await service.planDelivery(VERSION, project, OPTIONS, null, 'local-obj')).toMatchObject({ targetDir: FOLDER, redelivery: true, warnings: [] })
  })

  it('reports an earlier send when the asset goes to a new folder', async () => {
    const { project, service } = setup(() => new Promise(() => undefined))
    const plan = () => service.planDelivery(VERSION, project, { ...OPTIONS, format: 'obj' })
    expect(await plan()).toMatchObject({ redelivery: false, sentBefore: false })
    const model = { file: 'WoodenChair.glb', guid: unityGuid(ASSET, 'model:WoodenChair.glb') }
    write(path.join(project, SIDECAR), JSON.stringify({ schema: 1, assetId: ASSET, deliveryId: FIRST, model }))
    expect(await plan()).toMatchObject({ redelivery: false, sentBefore: true })
  })

  it('names the copy that a renamed asset leaves in the project', async () => {
    const { project, service } = setup(() => new Promise(() => undefined))
    const model = { file: 'OldChair.obj', guid: unityGuid(ASSET, 'model:OldChair.obj') }
    write(path.join(project, SIDECAR), JSON.stringify({ schema: 1, assetId: ASSET, deliveryId: FIRST, model }))
    const plan = await service.planDelivery(VERSION, project, { ...OPTIONS, format: 'obj' })
    expect(plan.warnings).toContainEqual(expect.objectContaining({ code: 'copy_name_differs', zh: expect.stringContaining(FOLDER) }))
  })
})

describe('showing a prefab in Unity', () => {
  it('names Play Mode in all three languages when the editor is playing', async () => {
    const { service, sendCommand, answer } = setup(() => new Promise(() => undefined), { id: FIRST, status: 'imported', ack: { prefabPath: `${FOLDER}/WoodenChair.prefab` } as Delivery['ack'] })
    const shown = service.reveal(FIRST)
    await vi.waitFor(() => expect(sendCommand).toHaveBeenCalled())
    answer(ack({ status: 'deferred', deliveryId: FIRST, error: 'playing' }))
    await expect(shown).rejects.toMatchObject({
      error: { message: expect.stringContaining('Play Mode'), messageZh: expect.stringContaining('播放模式'), messageJa: expect.stringContaining('Play モード') }
    })
  })
})
