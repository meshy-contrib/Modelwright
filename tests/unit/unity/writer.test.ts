import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { AppFailure } from '@shared/common'
import { SIDECAR_KEY_ORDER } from '@shared/bridge/sidecar'
import type { ModelwrightManifest, SidecarTextureRole } from '@shared/bridge/sidecar'
import { readMetaGuid, unityGuid } from '@main/core/unity/guid'
import { metaFolder, metaGuidOnly, metaTextureV12 } from '@main/core/unity/meta'
import { findExistingDeliveries, parseExistingSidecar, recoverCopyKey, serializeSidecar } from '@main/core/unity/sidecar'
import type { DeliveryFileSpec, DeliveryWritePlan } from '@main/core/unity/types'
import { createDeliveryWriter, recoverInterruptedWrites, stillHolds, undoKeyOf, writeStateOf } from '@main/core/unity/writer'
import { removeTreeSync } from '@main/fsRemove'
import { writeFileAtomic } from '@main/settings/atomicFile'
import { TUANJIE_OPAQUE_GUID, cleanupTempDirs, createProject, listFiles, tempDir, write, holdOpen } from './fixtures'

const ASSET = 'ast_01jb2y4m0k3f9a2cwxyz'
const DELIVERY = 'dlv_01jb2y4m0kabcdefghjk'
const writer = createDeliveryWriter({ attempts: 3, delayMs: 20 })
/** `OwnedFile.notAfterMs` of entries without a digest: any modification time. */
const ANY_TIME = Number.POSITIVE_INFINITY

let root: string
let sources: string

beforeAll(() => {
  root = tempDir('writer')
  sources = path.join(root, 'src')
  for (const [name, body] of [
    ['WoodenChair.glb', 'glTF-binary'],
    ['WoodenChair_BaseColor.png', 'png-basecolor'],
    ['WoodenChair_Normal.png', 'png-normal'],
    ['WoodenChair_Mask.png', 'png-mask'],
    ['WoodenChair_Emission.png', 'png-emission']
  ] as const) {
    write(path.join(sources, name), body)
  }
})
afterAll(() => cleanupTempDirs())

function manifest(revision: number, copyKey: string, withEmission: boolean): ModelwrightManifest {
  const tex = (file: string, role: 'baseColor' | 'normal' | 'mask' | 'emission', hasAlpha: boolean): ModelwrightManifest['textures'][number] => ({
    file,
    guid: unityGuid(ASSET, `${role}:${file}`, copyKey),
    role,
    sRGB: role === 'baseColor' || role === 'emission',
    hasAlpha,
    flipGreen: false,
    maxSize: 1024
  })
  return {
    schema: 1,
    assetId: ASSET,
    deliveryId: DELIVERY,
    revision,
    name: '木椅子',
    slug: 'WoodenChair',
    kind: 'static',
    provider: 'tripo',
    prompt: 'a wooden chair',
    model: {
      file: 'WoodenChair.glb',
      format: 'glb',
      guid: unityGuid(ASSET, 'model:WoodenChair.glb', copyKey),
      boundsCenter: [0, 0.45, 0],
      boundsSize: [0.6, 0.9, 0.6],
      triangles: 24000,
      vertices: 13100
    },
    materials: [
      {
        name: 'WoodenChair_Mat',
        sourceName: 'WoodenChair_Mat',
        baseColor: 'WoodenChair_BaseColor.png',
        normal: 'WoodenChair_Normal.png',
        mask: 'WoodenChair_Mask.png',
        emission: withEmission ? 'WoodenChair_Emission.png' : '',
        baseColorFactor: [1, 1, 1, 1],
        metallicFactor: 1,
        roughnessFactor: 1,
        emissiveFactor: withEmission ? [1, 0.5, 0.25] : [0, 0, 0],
        normalScale: 1,
        occlusionStrength: 1,
        maskHasOcclusion: true,
        alphaMode: 'OPAQUE',
        alphaCutoff: 0.5,
        doubleSided: false,
        keepImported: false
      }
    ],
    textures: [
      tex('WoodenChair_BaseColor.png', 'baseColor', false),
      tex('WoodenChair_Normal.png', 'normal', false),
      tex('WoodenChair_Mask.png', 'mask', true),
      ...(withEmission ? [tex('WoodenChair_Emission.png', 'emission', false)] : [])
    ],
    animations: [],
    import: {
      scale: 1,
      fitToBounds: false,
      meshCompression: 'off',
      readWrite: false,
      generateLightmapUVs: false,
      importBlendShapes: true,
      keepQuads: false,
      bakeAxisConversion: true,
      generateMeshLods: false,
      animationType: 'none',
      collider: 'project',
      lodGroup: true,
      lodScreenHeights: [0.6, 0.3, 0.12],
      staticFlags: false,
      createPrefab: true,
      cloth: 'off',
      face: 'off', playground: false
    },
    files: []
  }
}

function plan(projectDir: string, overrides: Partial<DeliveryWritePlan> & { revision?: number; withEmission?: boolean } = {}): DeliveryWritePlan {
  const copyKey = overrides.copyKey ?? ''
  const withEmission = overrides.withEmission ?? true
  const file = (name: string, role: DeliveryFileSpec['role'], hasAlpha = false): DeliveryFileSpec => ({ name, source: path.join(sources, name), role, hasAlpha })
  const files: DeliveryFileSpec[] = [
    file('WoodenChair.glb', 'model'),
    file('WoodenChair_BaseColor.png', 'baseColor'),
    file('WoodenChair_Normal.png', 'normal'),
    file('WoodenChair_Mask.png', 'mask', true),
    ...(withEmission ? [file('WoodenChair_Emission.png', 'emission')] : []),
    { name: 'WoodenChair.modelwright.json', source: null, role: 'sidecar', hasAlpha: false }
  ]
  return {
    deliveryId: DELIVERY,
    assetId: ASSET,
    projectDir,
    slug: 'WoodenChair',
    targetDir: 'Assets/Modelwright/WoodenChair_2cwxyz',
    copyKey,
    files,
    sidecar: manifest(overrides.revision ?? 1, copyKey, withEmission),
    removeFiles: [],
    // everything a plan of this fixture writes, without digests (folder of an earlier app version)
    owned: ['WoodenChair.modelwright.json', 'WoodenChair.glb', 'WoodenChair_BaseColor.png', 'WoodenChair_Normal.png', 'WoodenChair_Mask.png', 'WoodenChair_Emission.png'].map((name) => ({ name, sha256: null, bytes: null, notAfterMs: ANY_TIME })),
    ...Object.fromEntries(Object.entries(overrides).filter(([k]) => k !== 'revision' && k !== 'withEmission'))
  }
}

const read = (...parts: string[]): string => fs.readFileSync(path.join(...parts), 'utf8')
const guidOf = (...parts: string[]): string => {
  const g = readMetaGuid(read(...parts))
  return g === null ? '' : g.kind === 'hex' ? g.guid : g.token
}

describe('delivery writer', () => {
  it('writes the files and their metas', async () => {
    const project = createProject(root, 'WriteA1', { version: '2022.3.62f3', pluginVersion: '0.1.0' })
    await writer(plan(project))
    const target = path.join(project, 'Assets', 'Modelwright', 'WoodenChair_2cwxyz')

    // no meta for the model, Unity assigns its GUID
    expect(listFiles(path.join(project, 'Assets'))).toEqual(
      [
        'Modelwright.meta',
        'Modelwright/WoodenChair_2cwxyz.meta',
        'Modelwright/WoodenChair_2cwxyz/WoodenChair.glb',
        'Modelwright/WoodenChair_2cwxyz/WoodenChair.modelwright.json',
        'Modelwright/WoodenChair_2cwxyz/WoodenChair.modelwright.json.meta',
        'Modelwright/WoodenChair_2cwxyz/WoodenChair_BaseColor.png',
        'Modelwright/WoodenChair_2cwxyz/WoodenChair_BaseColor.png.meta',
        'Modelwright/WoodenChair_2cwxyz/WoodenChair_Emission.png',
        'Modelwright/WoodenChair_2cwxyz/WoodenChair_Emission.png.meta',
        'Modelwright/WoodenChair_2cwxyz/WoodenChair_Mask.png',
        'Modelwright/WoodenChair_2cwxyz/WoodenChair_Mask.png.meta',
        'Modelwright/WoodenChair_2cwxyz/WoodenChair_Normal.png',
        'Modelwright/WoodenChair_2cwxyz/WoodenChair_Normal.png.meta'
      ].sort()
    )
    expect(read(target, 'WoodenChair.glb')).toBe('glTF-binary')
    expect(read(target, 'WoodenChair_Mask.png')).toBe('png-mask')

    // texture metas are full TextureImporter v12 blocks, the GUID comes from "<role>:<file name>"
    const expectTexture = (name: string, role: SidecarTextureRole, hasAlpha: boolean): void =>
      expect(read(target, name + '.meta'), name).toBe(metaTextureV12(unityGuid(ASSET, `${role}:${name}`), role, 1024, hasAlpha))
    expectTexture('WoodenChair_BaseColor.png', 'baseColor', false)
    expectTexture('WoodenChair_Normal.png', 'normal', false)
    expectTexture('WoodenChair_Mask.png', 'mask', true)
    expectTexture('WoodenChair_Emission.png', 'emission', false)
    expect(read(target, 'WoodenChair.modelwright.json.meta')).toBe(metaGuidOnly(unityGuid(ASSET, 'sidecar:WoodenChair.modelwright.json')))
    expect(fs.existsSync(path.join(target, 'WoodenChair.glb.meta'))).toBe(false)
    // unityGuid("folder", <project-relative path>)
    expect(read(project, 'Assets', 'Modelwright.meta')).toBe(metaFolder(unityGuid('folder', 'Assets/Modelwright')))
    expect(read(project, 'Assets', 'Modelwright', 'WoodenChair_2cwxyz.meta')).toBe(metaFolder(unityGuid('folder', 'Assets/Modelwright/WoodenChair_2cwxyz')))
    const guids = listFiles(path.join(project, 'Assets')).filter((f) => f.endsWith('.meta')).map((f) => guidOf(project, 'Assets', f))
    expect(new Set(guids).size).toBe(guids.length)

    expect(fs.readdirSync(path.join(project, 'Assets', 'Modelwright')).filter((n) => n.startsWith('.modelwright-staging'))).toEqual([])
  })

  it('places every meta before its file and the sidecar last', async () => {
    const project = createProject(root, 'WriteOrder', { version: '2022.3.62f3', pluginVersion: '0.1.0' })
    const placed: string[] = []
    const note = (file: unknown): void => {
      const rel = path.relative(path.join(project, 'Assets'), String(file)).split(path.sep).join('/')
      if (!rel.includes('~')) placed.push(rel)
    }
    const { rename, writeFile } = fs.promises
    vi.spyOn(fs.promises, 'rename').mockImplementation((from, to) => {
      note(to)
      return rename(from, to)
    })
    vi.spyOn(fs.promises, 'writeFile').mockImplementation((file, ...rest) => {
      note(file)
      return writeFile(file, ...rest)
    })
    await writer(plan(project)).finally(() => vi.restoreAllMocks())
    expect(placed).toEqual([
      'Modelwright.meta',
      'Modelwright/WoodenChair_2cwxyz.meta',
      'Modelwright/WoodenChair_2cwxyz/WoodenChair.glb',
      ...['BaseColor', 'Normal', 'Mask', 'Emission'].flatMap((t) => [`Modelwright/WoodenChair_2cwxyz/WoodenChair_${t}.png.meta`, `Modelwright/WoodenChair_2cwxyz/WoodenChair_${t}.png`]),
      'Modelwright/WoodenChair_2cwxyz/WoodenChair.modelwright.json.meta',
      'Modelwright/WoodenChair_2cwxyz/WoodenChair.modelwright.json'
    ])
  })

  it('writes the sidecar in the contract key order', async () => {
    const project = createProject(root, 'Sidecar', { version: '2022.3.62f3', pluginVersion: '0.1.0' })
    await writer(plan(project))
    const text = read(project, 'Assets', 'Modelwright', 'WoodenChair_2cwxyz', 'WoodenChair.modelwright.json')
    expect(text.endsWith('}\n')).toBe(true)
    expect(text).not.toContain('\r')
    const json = JSON.parse(text) as Record<string, unknown>

    const keys = (value: unknown): string[] => Object.keys(value as object)
    expect(keys(json)).toEqual([...SIDECAR_KEY_ORDER.root])
    expect(keys(json['model'])).toEqual([...SIDECAR_KEY_ORDER.model])
    expect(keys(json['import'])).toEqual([...SIDECAR_KEY_ORDER.import])
    for (const m of json['materials'] as unknown[]) expect(keys(m)).toEqual([...SIDECAR_KEY_ORDER.material])
    for (const t of json['textures'] as unknown[]) expect(keys(t)).toEqual([...SIDECAR_KEY_ORDER.texture])

    expect({ ...json, files: [] }).toEqual(JSON.parse(JSON.stringify(manifest(1, '', true))))
    for (const t of SIDECAR_KEY_ORDER.file) expect(Object.keys((json['files'] as object[])[0]!)).toContain(t)
    expect(json['schema']).toBe(1)
    expect(json['name']).toBe('木椅子')
    expect(text).toContain('"name": "木椅子"')
    expect(json['animations']).toEqual([])
    const textures = json['textures'] as Array<{ role: string; sRGB: boolean; maxSize: number; guid: string; file: string }>
    expect(textures.map((t) => `${t.role}:${t.sRGB}`)).toEqual(['baseColor:true', 'normal:false', 'mask:false', 'emission:true'])
    for (const t of textures) {
      expect(Number.isInteger(t.maxSize) && t.maxSize > 0).toBe(true)
      expect(t.guid).toBe(guidOf(project, 'Assets', 'Modelwright', 'WoodenChair_2cwxyz', t.file + '.meta'))
    }
    // informational: Unity assigns the model's real GUID
    expect((json['model'] as { guid: string }).guid).toBe(unityGuid(ASSET, 'model:WoodenChair.glb'))
    expect(fs.existsSync(path.join(project, 'Assets', 'Modelwright', 'WoodenChair_2cwxyz', 'WoodenChair.glb.meta'))).toBe(false)
  })

  it('orders the sidecar keys and cleans up its numbers', () => {
    const m = manifest(3, '', false)
    const shuffled = {
      files: [{ sha256: 'a'.repeat(64), name: 'WoodenChair.glb' }],
      import: Object.fromEntries(Object.entries(m.import).reverse()),
      animations: m.animations,
      textures: m.textures.map((t) => Object.fromEntries(Object.entries(t).reverse())),
      materials: m.materials.map((x) => Object.fromEntries(Object.entries(x).reverse())),
      model: { ...Object.fromEntries(Object.entries(m.model).reverse()), triangles: 23999.6, boundsSize: [0.1 + 0.2, Number.NaN, -0] },
      prompt: m.prompt,
      provider: m.provider,
      kind: m.kind,
      slug: m.slug,
      name: m.name,
      revision: 3.0000001,
      deliveryId: m.deliveryId,
      assetId: m.assetId,
      schema: 1
    } as unknown as ModelwrightManifest
    const text = serializeSidecar(shuffled)
    const json = JSON.parse(text) as { revision: number; model: { triangles: number; boundsSize: number[] } }
    expect(Object.keys(json)).toEqual([...SIDECAR_KEY_ORDER.root])
    expect(Object.keys(json.model)).toEqual([...SIDECAR_KEY_ORDER.model])
    expect(json.revision).toBe(3)
    expect(json.model.triangles).toBe(24000)
    expect(json.model.boundsSize).toEqual([0.3, 0, 0])
    expect(text).not.toMatch(/NaN|null|Infinity/)
    expect(serializeSidecar(m)).toBe(serializeSidecar(JSON.parse(JSON.stringify(m)) as ModelwrightManifest))
  })

  it('keeps metas and removes stale files on re-delivery', async () => {
    const project = createProject(root, 'Redeliver', { version: '2022.3.62f3', pluginVersion: '0.1.0' })
    const target = path.join(project, 'Assets', 'Modelwright', 'WoodenChair_2cwxyz')
    await writer(plan(project))
    const before = Object.fromEntries(listFiles(target).filter((f) => f.endsWith('.meta')).map((f) => [f, guidOf(target, f)]))
    expect(Object.keys(before).sort()).toEqual(['WoodenChair.modelwright.json.meta', 'WoodenChair_BaseColor.png.meta', 'WoodenChair_Emission.png.meta', 'WoodenChair_Mask.png.meta', 'WoodenChair_Normal.png.meta'])

    const unityRewritten = `fileFormatVersion: 2\nguid: 9c1f3b7d5e2a4c6b8d0f1a3c5e7b9d2f\nScriptedImporter:\n  userData: modelwright:${ASSET}:1\n  maxTextureSize: 512\n`
    fs.writeFileSync(path.join(target, 'WoodenChair.glb.meta'), unityRewritten)
    write(path.join(target, 'WoodenChair.prefab'), 'prefab')
    write(path.join(target, 'Materials', 'WoodenChair_Mat.mat'), 'mat')

    fs.writeFileSync(path.join(sources, 'WoodenChair.glb'), 'glTF-binary-v2')
    await writer(
      plan(project, { revision: 2, withEmission: false, removeFiles: ['WoodenChair_Emission.png'] })
    )
    fs.writeFileSync(path.join(sources, 'WoodenChair.glb'), 'glTF-binary')

    expect(read(target, 'WoodenChair.glb')).toBe('glTF-binary-v2')
    expect(read(target, 'WoodenChair.glb.meta')).toBe(unityRewritten)
    for (const [file, guid] of Object.entries(before)) {
      if (file === 'WoodenChair_Emission.png.meta') continue
      expect(guidOf(target, file), file).toBe(guid)
    }
    expect(fs.existsSync(path.join(target, 'WoodenChair_Emission.png'))).toBe(false)
    expect(fs.existsSync(path.join(target, 'WoodenChair_Emission.png.meta'))).toBe(false)
    expect(fs.existsSync(path.join(target, 'WoodenChair.prefab'))).toBe(true)
    expect(fs.existsSync(path.join(target, 'Materials', 'WoodenChair_Mat.mat'))).toBe(true)
    expect((JSON.parse(read(target, 'WoodenChair.modelwright.json')) as { revision: number }).revision).toBe(2)
    expect(fs.readdirSync(path.dirname(target)).filter((n) => n.startsWith('.modelwright-'))).toEqual([])
  })

  it('recovers the copy key from the sidecar meta', async () => {
    const project = createProject(root, 'RecoverKey', { version: '2022.3.62f3' })
    await writer(plan(project, { copyKey: 'c2', targetDir: 'Assets/Modelwright/WoodenChair_2cwxyz_c2' }))
    const target = path.join(project, 'Assets', 'Modelwright', 'WoodenChair_2cwxyz_c2')
    const sidecarFile = path.join(target, 'WoodenChair.modelwright.json')
    const edited = JSON.parse(read(sidecarFile)) as { model: { guid: string } }
    edited.model.guid = '0123456789abcdef0123456789abcdef'
    fs.writeFileSync(sidecarFile, JSON.stringify(edited, null, 2))
    const key = async (): Promise<string | null | undefined> => (await findExistingDeliveries(project, ASSET, 'Assets/Modelwright', 3))[0]?.copyKey
    expect(await key()).toBe('c2')
    // rewritten by Tuanjie with its opaque token
    const metaFile = sidecarFile + '.meta'
    const original = read(metaFile)
    fs.writeFileSync(metaFile, `fileFormatVersion: 2\nguid: ${TUANJIE_OPAQUE_GUID}\n`)
    expect(await key()).toBeNull()
    fs.writeFileSync(metaFile, 'fileFormatVersion: 2\nguid: ffffffffffffffffffffffffffffffff\n')
    expect(await key()).toBeNull()
    fs.rmSync(metaFile)
    expect(await key()).toBeNull()
    fs.writeFileSync(path.join(target, 'WoodenChair.glb.meta'), `fileFormatVersion: 2\nguid: ${unityGuid(ASSET, 'model:WoodenChair.glb', 'c2')}\n`)
    expect(await key()).toBeNull()
    fs.writeFileSync(metaFile, original)
    edited.model.guid = unityGuid(ASSET, 'model:WoodenChair.glb', 'c2')
    fs.writeFileSync(sidecarFile, JSON.stringify(edited, null, 2))
    fs.writeFileSync(metaFile, 'fileFormatVersion: 2\nguid: ffffffffffffffffffffffffffffffff\n')
    expect(await key()).toBe('c2')
    // a sidecar GUID counts for its own file name only
    const existing = parseExistingSidecar(read(sidecarFile))!
    const unattributed = { ...existing, model: { ...existing.model, guid: '' } }
    const sidecarGuid = unityGuid(ASSET, 'sidecar:WoodenChair.modelwright.json', 'c2')
    expect(recoverCopyKey(unattributed)).toBeNull()
    expect(recoverCopyKey(unattributed, { file: 'WoodenChair.modelwright.json', guid: sidecarGuid })).toBe('c2')
    expect(recoverCopyKey(unattributed, { file: 'Other.modelwright.json', guid: sidecarGuid })).toBeNull()
  })

  it('keeps a meta with an opaque Tuanjie GUID', async () => {
    const project = createProject(root, 'TuanjieMeta', { version: '2022.3.61t8', tuanjieVersion: '1.6.7', pluginVersion: '0.1.0' })
    const target = path.join(project, 'Assets', 'Modelwright', 'WoodenChair_2cwxyz')
    const tuanjieMeta = `fileFormatVersion: 2\nguid: ${TUANJIE_OPAQUE_GUID}\nTextureImporter:\n  serializedVersion: 13\n  webStreaming: 0\n  userData: modelwright:${ASSET}:1\n`
    write(path.join(target, 'WoodenChair_BaseColor.png.meta'), tuanjieMeta)
    await writer(plan(project))
    expect(read(target, 'WoodenChair_BaseColor.png.meta')).toBe(tuanjieMeta)
    expect(readMetaGuid(read(target, 'WoodenChair_BaseColor.png.meta'))).toEqual({ kind: 'opaque', token: TUANJIE_OPAQUE_GUID })
    const json = JSON.parse(read(target, 'WoodenChair.modelwright.json')) as { textures: Array<{ file: string; guid: string }> }
    expect(json.textures.find((t) => t.file === 'WoodenChair_BaseColor.png')!.guid).toBe(unityGuid(ASSET, 'baseColor:WoodenChair_BaseColor.png'))
  })

  it('derives GUIDs from the asset and the copy key', async () => {
    const a = createProject(root, 'CopyA', { version: '2022.3.62f3' })
    const b = createProject(root, 'CopyB', { version: '6000.0.84f1' })
    await writer(plan(a))
    await writer(plan(a, { copyKey: 'c2', targetDir: 'Assets/Modelwright/WoodenChair_2cwxyz_c2' }))
    await writer(plan(b))
    const first = guidOf(a, 'Assets/Modelwright/WoodenChair_2cwxyz/WoodenChair.modelwright.json.meta')
    const copy = guidOf(a, 'Assets/Modelwright/WoodenChair_2cwxyz_c2/WoodenChair.modelwright.json.meta')
    const other = guidOf(b, 'Assets/Modelwright/WoodenChair_2cwxyz/WoodenChair.modelwright.json.meta')
    expect(copy).not.toBe(first)
    expect(copy).toBe(unityGuid(ASSET, 'sidecar:WoodenChair.modelwright.json', 'c2'))
    expect(other).toBe(first)
    expect(guidOf(a, 'Assets/Modelwright/WoodenChair_2cwxyz_c2/WoodenChair_Normal.png.meta')).toBe(unityGuid(ASSET, 'normal:WoodenChair_Normal.png', 'c2'))
    expect(fs.existsSync(path.join(a, 'Assets/Modelwright/WoodenChair_2cwxyz_c2/WoodenChair.glb.meta'))).toBe(false)
    const all = listFiles(path.join(a, 'Assets')).filter((f) => f.endsWith('.meta')).map((f) => guidOf(a, 'Assets', f))
    expect(new Set(all).size).toBe(all.length)

    const found = await findExistingDeliveries(a, ASSET, 'Assets/Modelwright', 3)
    expect(found.map((f) => `${f.dir}|${f.copyKey}|${f.sidecar.revision}|${f.hasPrefab}`).sort()).toEqual([
      'Assets/Modelwright/WoodenChair_2cwxyz_c2|c2|1|false',
      'Assets/Modelwright/WoodenChair_2cwxyz||1|false'
    ])
    expect(await findExistingDeliveries(a, 'ast_someoneelse0000000000', 'Assets', 6)).toEqual([])
    const foreign = parseExistingSidecar(JSON.stringify({ schema: 1, assetId: ASSET, model: { file: 'X.glb', guid: 'ffffffffffffffffffffffffffffffff' } }))
    expect(foreign).not.toBeNull()
    expect(recoverCopyKey(foreign!)).toBeNull()
    expect(parseExistingSidecar('{"schema":2,"assetId":"a","model":{"file":"x"}}')).toBeNull()
    expect(parseExistingSidecar('not json')).toBeNull()
  })

  it('finds a moved delivery folder', async () => {
    const project = createProject(root, 'Moved', { version: '2022.3.62f3' })
    await writer(plan(project))
    fs.mkdirSync(path.join(project, 'Assets', 'Art', 'Props'), { recursive: true })
    fs.renameSync(path.join(project, 'Assets', 'Modelwright', 'WoodenChair_2cwxyz'), path.join(project, 'Assets', 'Art', 'Props', 'Chair'))
    expect(await findExistingDeliveries(project, ASSET, 'Assets/Modelwright', 3)).toEqual([])
    const found = await findExistingDeliveries(project, ASSET, 'Assets', 8)
    expect(found.map((f) => f.dir)).toEqual(['Assets/Art/Props/Chair'])
    fs.renameSync(path.join(project, 'Assets', 'Art', 'Props', 'Chair'), path.join(project, 'Assets', 'Art', 'Props', 'Chair~'))
    expect(await findExistingDeliveries(project, ASSET, 'Assets', 8)).toEqual([])
  })

  it('leaves no files behind when a source is missing', async () => {
    const project = createProject(root, 'MissingSource', { version: '2022.3.62f3' })
    const bad = plan(project)
    bad.files = bad.files.map((f) => (f.role === 'normal' ? { ...f, source: path.join(sources, 'does-not-exist.png') } : f))
    await expect(writer(bad)).rejects.toMatchObject({ error: { kind: 'io' } })
    expect(fs.existsSync(path.join(project, 'Assets', 'Modelwright', 'WoodenChair_2cwxyz'))).toBe(false)
    expect(listFiles(path.join(project, 'Assets')).filter((f) => f.endsWith('.modelwright.json') || f.includes('staging'))).toEqual([])
  })

  it('removes old staging folders and keeps fresh ones', async () => {
    const project = createProject(root, 'StaleStaging', { version: '2022.3.62f3' })
    const modelwright = path.join(project, 'Assets', 'Modelwright')
    write(path.join(modelwright, '.modelwright-staging-deadbeef~', 'x.glb'), 'x')
    write(path.join(modelwright, '.modelwright-staging-cafebabe~', 'x.glb'), 'x')
    const old = new Date(Date.now() - 3_600_000)
    fs.utimesSync(path.join(modelwright, '.modelwright-staging-deadbeef~'), old, old)
    await writer(plan(project))
    expect(fs.existsSync(path.join(modelwright, '.modelwright-staging-deadbeef~'))).toBe(false)
    expect(fs.existsSync(path.join(modelwright, '.modelwright-staging-cafebabe~'))).toBe(true)
  })

  it('rejects targets outside Assets/ and unsafe names', async () => {
    const project = createProject(root, 'Unsafe', { version: '2022.3.62f3' })
    await expect(writer(plan(project, { targetDir: 'Packages/evil' }))).rejects.toMatchObject({ error: { kind: 'validation' } })
    await expect(writer(plan(project, { targetDir: 'Assets/../../evil' }))).rejects.toMatchObject({ error: { kind: 'validation' } })
    await expect(writer(plan(project, { targetDir: 'Assets' }))).rejects.toMatchObject({ error: { kind: 'validation' } })
    const traversal = plan(project)
    traversal.files = traversal.files.map((f) => (f.role === 'model' ? { ...f, name: '../escape.glb' } : f))
    await expect(writer(traversal)).rejects.toMatchObject({ error: { kind: 'validation' } })
    await expect(writer(plan(project, { removeFiles: ['../Other_abcdef/Other.glb'] }))).rejects.toMatchObject({ error: { kind: 'validation' } })
    expect(listFiles(path.join(project, 'Assets'))).toEqual([])
    expect(fs.existsSync(path.join(project, 'Packages', 'evil'))).toBe(false)
  })

  it('rejects a path that is too long for Windows', async () => {
    const project = createProject(root, 'LongPath', { version: '2022.3.62f3' })
    const deep = 'Assets/Modelwright/' + Array.from({ length: 9 }, (_, i) => `VeryLongFolderNameNumber${i}_abcdefghij`).join('/')
    let error: unknown = null
    try {
      await writer(plan(project, { targetDir: deep }))
    } catch (e) {
      error = e
    }
    expect(error).toMatchObject({ error: { kind: 'io' } })
    expect(writeStateOf(error)).toBe('untouched')
    expect((error as { error: { message: string; messageZh: string } }).error.message).toContain('Path too long')
    expect((error as { error: { message: string; messageZh: string } }).error.messageZh).toContain('路径过长')
    expect(listFiles(path.join(project, 'Assets'))).toEqual([])
  })

  it.runIf(process.platform === 'win32')('waits for a locked file and fails when it stays locked', async () => {
    const project = createProject(root, 'Busy', { version: '2022.3.62f3', pluginVersion: '0.1.0' })
    const target = path.join(project, 'Assets', 'Modelwright', 'WoodenChair_2cwxyz')
    const revision = (): number => (JSON.parse(read(target, 'WoodenChair.modelwright.json')) as { revision: number }).revision
    await writer(plan(project))
    const release = await holdOpen(path.join(target, 'WoodenChair.glb'))
    let waiting: Promise<unknown>
    try {
      await expect(writer(plan(project, { revision: 2 }))).rejects.toMatchObject({ error: { kind: 'io', retryable: true } })
      expect(revision()).toBe(1)
      expect(fs.readdirSync(path.dirname(target)).filter((n) => n.startsWith('.modelwright-staging'))).toEqual([])
      waiting = createDeliveryWriter({ attempts: 400, delayMs: 25 })(plan(project, { revision: 2 }))
      expect(await Promise.race([waiting, new Promise((resolve) => setTimeout(() => resolve('waiting'), 300))])).toBe('waiting')
    } finally {
      await release()
    }
    await waiting
    expect(revision()).toBe(2)
  }, 40_000)
})

describe('delivery rollback', () => {
  const snapshot = (dir: string): Record<string, string> => Object.fromEntries(listFiles(dir).map((f) => [f, fs.readFileSync(path.join(dir, f), 'latin1')]))
  const leftovers = (parent: string): string[] => fs.readdirSync(parent).filter((n) => n.startsWith('.modelwright-'))

  it('restores the folder when the sidecar cannot be written', async () => {
    const project = createProject(root, 'AtomicFail', { version: '2022.3.62f3', pluginVersion: '0.1.0' })
    const target = path.join(project, 'Assets', 'Modelwright', 'WoodenChair_2cwxyz')
    await writer(plan(project))
    fs.writeFileSync(path.join(target, 'WoodenChair.glb.meta'), 'fileFormatVersion: 2\nguid: 9c1f3b7d5e2a4c6b8d0f1a3c5e7b9d2f\n')
    write(path.join(target, 'WoodenChair.prefab'), 'prefab')
    const before = snapshot(target)
    const sidecar = path.join(target, 'WoodenChair.modelwright.json')
    fs.chmodSync(sidecar, 0o444)
    fs.writeFileSync(path.join(sources, 'WoodenChair.glb'), 'glTF-binary-4m')
    try {
      await expect(writer(plan(project, { revision: 2, withEmission: false, removeFiles: ['WoodenChair_Emission.png'] }))).rejects.toBeInstanceOf(AppFailure)
    } finally {
      fs.chmodSync(sidecar, 0o644)
      fs.writeFileSync(path.join(sources, 'WoodenChair.glb'), 'glTF-binary')
    }
    expect(snapshot(target)).toEqual(before)
    expect(leftovers(path.dirname(target))).toEqual([])
  })

  it('removes the files and the folder of a failed first delivery', async () => {
    const project = createProject(root, 'AtomicFirst', { version: '2022.3.62f3', pluginVersion: '0.1.0' })
    const parent = path.join(project, 'Assets', 'Modelwright')
    const failing = createDeliveryWriter({ attempts: 3, delayMs: 20 }, {
      writeJournal: (file, text) => {
        const { state, placing } = JSON.parse(text) as { state: string; placing: string[] }
        return state === 'committing' && placing.includes('WoodenChair.modelwright.json') ? Promise.reject(new Error('disk error')) : writeFileAtomic(file, text)
      }
    })
    await expect(failing(plan(project))).rejects.toBeInstanceOf(AppFailure)
    expect(fs.readdirSync(parent)).toEqual([])
  })

  it('keeps an existing folder when a first delivery fails', async () => {
    const project = createProject(root, 'AtomicFirstInFolder', { version: '2022.3.62f3', pluginVersion: '0.1.0' })
    const target = path.join(project, 'Assets', 'Modelwright', 'WoodenChair_2cwxyz')
    // a folder with the sidecar's name makes the last rename fail
    fs.mkdirSync(path.join(target, 'WoodenChair.modelwright.json'), { recursive: true })
    await expect(writer(plan(project))).rejects.toBeInstanceOf(AppFailure)
    expect(listFiles(target)).toEqual([])
    expect(fs.readdirSync(target)).toEqual(['WoodenChair.modelwright.json'])
    expect(leftovers(path.dirname(target))).toEqual([])
  })

  const TARGET = 'Assets/Modelwright/WoodenChair_2cwxyz'
  const sha = (file: string): string => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
  const undoFolder = (parent: string, target = TARGET): string => path.join(parent, `.modelwright-undo-${undoKeyOf(target)}-0badc0de~`)
  const journal = (patch: Record<string, unknown>): string =>
    JSON.stringify({ version: 1, target: TARGET, state: 'committing', backups: [], placing: [], createdMetas: [], movedStale: [], createdTarget: false, createdTargetMeta: null, ...patch })
  /** State after a kill right behind the rename of the new model. */
  const cutOff = (target: string, parent: string): string => {
    const undo = undoFolder(parent)
    const model = path.join(target, 'WoodenChair.glb')
    fs.mkdirSync(undo)
    fs.copyFileSync(model, path.join(undo, 'WoodenChair.glb'))
    fs.writeFileSync(path.join(undo, 'journal.json'), journal({ backups: [{ name: 'WoodenChair.glb', sha256: sha(model) }], placing: ['WoodenChair.glb'] }))
    fs.writeFileSync(model, 'glTF-binary-HALF-WRITTEN')
    return undo
  }
  afterEach(() => vi.restoreAllMocks())

  it('restores an interrupted write from its journal', async () => {
    const project = createProject(root, 'AtomicCut', { version: '2022.3.62f3', pluginVersion: '0.1.0' })
    const parent = path.join(project, 'Assets', 'Modelwright')
    const target = path.join(parent, 'WoodenChair_2cwxyz')
    await writer(plan(project))
    const before = snapshot(target)
    const undo = cutOff(target, parent)
    expect(await recoverInterruptedWrites(project, parent)).toEqual(new Set())
    expect(snapshot(target)).toEqual(before)
    expect(leftovers(parent)).toEqual([])
    fs.mkdirSync(undo)
    fs.writeFileSync(path.join(undo, 'journal.json'), journal({ state: 'done', placing: ['WoodenChair.glb'] }))
    expect(await recoverInterruptedWrites(project, parent)).toEqual(new Set())
    expect(snapshot(target)).toEqual(before)
    expect(leftovers(parent)).toEqual([])
  })

  it('keeps a file that was changed after the write was cut off', async () => {
    const project = createProject(root, 'AtomicCutEdited', { version: '2022.3.62f3', pluginVersion: '0.1.0' })
    const parent = path.join(project, 'Assets', 'Modelwright')
    const target = path.join(parent, 'WoodenChair_2cwxyz')
    await writer(plan(project))
    const model = path.join(target, 'WoodenChair.glb')
    const emission = path.join(target, 'WoodenChair_Emission.png')
    const added = path.join(target, 'WoodenChair_Notes.txt')
    const old = fs.readFileSync(model, 'latin1')
    const digest = (text: string): string => createHash('sha256').update(text).digest('hex')
    // cut off behind three steps: the model replaced, a new file placed, a stale texture moved away
    const undo = undoFolder(parent)
    fs.mkdirSync(undo)
    fs.copyFileSync(model, path.join(undo, 'WoodenChair.glb'))
    fs.renameSync(emission, path.join(undo, 'WoodenChair_Emission.png'))
    fs.writeFileSync(
      path.join(undo, 'journal.json'),
      journal({
        backups: [{ name: 'WoodenChair.glb', sha256: digest(old) }],
        placing: ['WoodenChair.glb', 'WoodenChair_Notes.txt'],
        placed: [
          { name: 'WoodenChair.glb', sha256: digest('glTF-binary-NEW') },
          { name: 'WoodenChair_Notes.txt', sha256: digest('notes') }
        ],
        movedStale: [{ name: 'WoodenChair_Emission.png', sha256: sha(path.join(undo, 'WoodenChair_Emission.png')) }]
      })
    )
    // all three were edited or put back by hand before the next send
    fs.writeFileSync(model, 'glTF-binary-EDITED-IN-BLENDER')
    fs.writeFileSync(added, 'my own notes')
    fs.writeFileSync(emission, 'my own emission map')
    expect(await recoverInterruptedWrites(project, parent)).toEqual(new Set())
    expect(fs.readFileSync(model, 'latin1')).toBe('glTF-binary-EDITED-IN-BLENDER')
    expect(fs.readFileSync(added, 'latin1')).toBe('my own notes')
    expect(fs.readFileSync(emission, 'latin1')).toBe('my own emission map')
    expect(leftovers(parent)).toEqual([])
  })

  it('takes back what the cut-off write placed when nothing touched it since', async () => {
    const project = createProject(root, 'AtomicCutPlaced', { version: '2022.3.62f3', pluginVersion: '0.1.0' })
    const parent = path.join(project, 'Assets', 'Modelwright')
    const target = path.join(parent, 'WoodenChair_2cwxyz')
    await writer(plan(project))
    const before = snapshot(target)
    const model = path.join(target, 'WoodenChair.glb')
    const digest = (text: string): string => createHash('sha256').update(text).digest('hex')
    const undo = undoFolder(parent)
    fs.mkdirSync(undo)
    fs.copyFileSync(model, path.join(undo, 'WoodenChair.glb'))
    fs.writeFileSync(
      path.join(undo, 'journal.json'),
      journal({
        backups: [{ name: 'WoodenChair.glb', sha256: sha(model) }],
        placing: ['WoodenChair.glb', 'WoodenChair_Notes.txt'],
        placed: [
          { name: 'WoodenChair.glb', sha256: digest('glTF-binary-NEW') },
          { name: 'WoodenChair_Notes.txt', sha256: digest('notes') }
        ]
      })
    )
    fs.writeFileSync(model, 'glTF-binary-NEW')
    fs.writeFileSync(path.join(target, 'WoodenChair_Notes.txt'), 'notes')
    expect(await recoverInterruptedWrites(project, parent)).toEqual(new Set())
    expect(snapshot(target)).toEqual(before)
    expect(leftovers(parent)).toEqual([])
  })

  it('ignores a journal whose folder is a link or a file', async () => {
    const project = createProject(root, 'AtomicLinked', { version: '2022.3.62f3', pluginVersion: '0.1.0' })
    const parent = path.join(project, 'Assets', 'Modelwright')
    const target = path.join(parent, 'WoodenChair_2cwxyz')
    const elsewhere = path.join(root, 'AtomicLinkedElsewhere')
    write(path.join(elsewhere, 'victim.txt'), 'kept')
    const undo = undoFolder(parent)
    write(path.join(undo, 'payload.bat'), 'planted')
    fs.writeFileSync(path.join(undo, 'journal.json'), journal({ placing: ['victim.txt'], movedStale: [{ name: 'payload.bat', sha256: sha(path.join(undo, 'payload.bat')) }] }))
    const blocked = new Set([undoKeyOf(TARGET)])
    const untouched = (): void => {
      expect(fs.readdirSync(undo).sort()).toEqual(['journal.json', 'payload.bat'])
      expect(snapshot(elsewhere)).toEqual({ 'victim.txt': 'kept' })
    }
    fs.symlinkSync(elsewhere, target, 'junction')
    expect(await recoverInterruptedWrites(project, parent)).toEqual(blocked)
    untouched()
    await expect(writer(plan(project))).rejects.toMatchObject({ error: { details: { code: 'folder_recovery_pending' } } })
    untouched()
    removeTreeSync(target)
    fs.writeFileSync(target, 'not a folder')
    expect(await recoverInterruptedWrites(project, parent)).toEqual(blocked)
    untouched()
    fs.rmSync(target)
    write(path.join(target, 'victim.txt'), 'placed by the commit')
    expect(await recoverInterruptedWrites(project, parent)).toEqual(new Set())
    expect(fs.readdirSync(target)).toEqual(['payload.bat'])
    expect(leftovers(parent)).toEqual([])
    expect(snapshot(elsewhere)).toEqual({ 'victim.txt': 'kept' })
  })

  it('blocks only the folder of an unreadable journal', async () => {
    const project = createProject(root, 'AtomicBadJournal', { version: '2022.3.62f3', pluginVersion: '0.1.0' })
    const parent = path.join(project, 'Assets', 'Modelwright')
    const target = path.join(parent, 'WoodenChair_2cwxyz')
    await writer(plan(project))
    const undo = cutOff(target, parent)
    fs.writeFileSync(path.join(undo, 'journal.json'), '')
    const held = snapshot(target)
    await expect(writer(plan(project, { revision: 2 }))).rejects.toMatchObject({ error: { details: { code: 'folder_recovery_pending' } } })
    expect(snapshot(target)).toEqual(held)
    expect(fs.existsSync(path.join(undo, 'WoodenChair.glb'))).toBe(true)
    await writer(plan(project, { targetDir: 'Assets/Modelwright/Other_abc123' }))
    expect(fs.existsSync(path.join(parent, 'Other_abc123', 'WoodenChair.glb'))).toBe(true)
  })

  it('removes an undo folder with an unfinished first journal', async () => {
    const project = createProject(root, 'AtomicNoJournal', { version: '2022.3.62f3', pluginVersion: '0.1.0' })
    const parent = path.join(project, 'Assets', 'Modelwright')
    await writer(plan(project))
    write(path.join(undoFolder(parent), 'journal.json.4242.mb1x2y3z.tmp'), '{"version":1')
    expect(await recoverInterruptedWrites(project, parent)).toEqual(new Set())
    expect(leftovers(parent)).toEqual([])
  })

  it('keeps the backup until the old model can be restored', async () => {
    const project = createProject(root, 'AtomicDoneMark', { version: '2022.3.62f3', pluginVersion: '0.1.0' })
    const parent = path.join(project, 'Assets', 'Modelwright')
    const target = path.join(parent, 'WoodenChair_2cwxyz')
    await writer(plan(project))
    const before = snapshot(target)
    const model = path.join(target, 'WoodenChair.glb')
    const realRename = fs.promises.rename
    let held = false
    vi.spyOn(fs.promises, 'rename').mockImplementation(async (from, to) => {
      if (held && path.resolve(String(to)) === path.resolve(model)) throw Object.assign(new Error('held'), { code: 'EPERM' })
      return realRename(from, to)
    })
    const faulty = createDeliveryWriter({ attempts: 2, delayMs: 5 }, {
      writeJournal: async (file, text) => {
        if ((JSON.parse(text) as { state: string }).state === 'done') {
          held = true
          throw new Error('the disk refused the done mark')
        }
        await writeFileAtomic(file, text)
      }
    })
    fs.writeFileSync(path.join(sources, 'WoodenChair.glb'), 'glTF-binary-4m')
    try {
      await expect(faulty(plan(project, { revision: 2 }))).rejects.toBeInstanceOf(AppFailure)
    } finally {
      fs.writeFileSync(path.join(sources, 'WoodenChair.glb'), 'glTF-binary')
    }
    expect(fs.readFileSync(model, 'utf8')).toBe('glTF-binary-4m')
    expect(leftovers(parent).filter((n) => n.startsWith('.modelwright-undo-'))).toHaveLength(1)
    expect((await recoverInterruptedWrites(project, parent, { attempts: 2, delayMs: 5 })).has(undoKeyOf(TARGET))).toBe(true)
    held = false
    expect(await recoverInterruptedWrites(project, parent)).toEqual(new Set())
    expect(snapshot(target)).toEqual(before)
    expect(leftovers(parent)).toEqual([])
  })

  it('keeps a backup it cannot read and restores it later', async () => {
    const project = createProject(root, 'AtomicNoAccess', { version: '2022.3.62f3', pluginVersion: '0.1.0' })
    const parent = path.join(project, 'Assets', 'Modelwright')
    const target = path.join(parent, 'WoodenChair_2cwxyz')
    await writer(plan(project))
    const before = snapshot(target)
    const undo = cutOff(target, parent)
    const saved = path.join(undo, 'WoodenChair.glb')
    const realLstat = fs.promises.lstat
    const denied = vi.spyOn(fs.promises, 'lstat').mockImplementation(((p: fs.PathLike, ...rest: []) => {
      if (path.resolve(String(p)) === path.resolve(saved)) return Promise.reject(Object.assign(new Error('denied'), { code: 'EACCES' }))
      return realLstat(p, ...rest)
    }) as typeof fs.promises.lstat)
    expect(await recoverInterruptedWrites(project, parent)).toEqual(new Set([undoKeyOf(TARGET)]))
    expect(fs.existsSync(saved)).toBe(true)
    denied.mockRestore()
    expect(await recoverInterruptedWrites(project, parent)).toEqual(new Set())
    expect(snapshot(target)).toEqual(before)
  })

  it.runIf(process.platform === 'win32')('blocks a folder while its journal is locked', async () => {
    const project = createProject(root, 'AtomicHeldJournal', { version: '2022.3.62f3', pluginVersion: '0.1.0' })
    const parent = path.join(project, 'Assets', 'Modelwright')
    const target = path.join(parent, 'WoodenChair_2cwxyz')
    await writer(plan(project))
    const before = snapshot(target)
    const undo = cutOff(target, parent)
    const release = await holdOpen(path.join(undo, 'journal.json'))
    try {
      const quick = { attempts: 2, delayMs: 5 }
      expect(await recoverInterruptedWrites(project, parent, quick)).toEqual(new Set([undoKeyOf(TARGET)]))
      expect(snapshot(target)).toEqual(before)
      await expect(createDeliveryWriter(quick)(plan(project, { revision: 2 }))).rejects.toMatchObject({ error: { details: { code: 'folder_recovery_pending' } } })
      expect(snapshot(target)).toEqual(before)
      await createDeliveryWriter(quick)(plan(project, { targetDir: 'Assets/Modelwright/Other_abc123' }))
    } finally {
      await release()
    }
    fs.writeFileSync(path.join(sources, 'WoodenChair.glb'), 'glTF-binary-B')
    try {
      await writer(plan(project, { revision: 2 }))
    } finally {
      fs.writeFileSync(path.join(sources, 'WoodenChair.glb'), 'glTF-binary')
    }
    const delivered = snapshot(target)
    expect(fs.readFileSync(path.join(target, 'WoodenChair.glb'), 'utf8')).toBe('glTF-binary-B')
    for (let i = 0; i < 2; i++) {
      await recoverInterruptedWrites(project, parent)
      expect(snapshot(target)).toEqual(delivered)
    }
    expect(leftovers(parent)).toEqual([])
  })

  it('does not replay a finished rollback', async () => {
    const project = createProject(root, 'AtomicUndone', { version: '2022.3.62f3', pluginVersion: '0.1.0' })
    const parent = path.join(project, 'Assets', 'Modelwright')
    const target = path.join(parent, 'WoodenChair_2cwxyz')
    await writer(plan(project))
    const undo = undoFolder(parent)
    fs.mkdirSync(undo)
    fs.writeFileSync(path.join(undo, 'journal.json'), journal({ state: 'undone', placing: ['WoodenChair.glb'] }))
    const now = snapshot(target)
    expect(await recoverInterruptedWrites(project, parent)).toEqual(new Set())
    expect(snapshot(target)).toEqual(now)
    expect(leftovers(parent)).toEqual([])
  })

  it('does not restore a damaged backup', async () => {
    const project = createProject(root, 'AtomicDamaged', { version: '2022.3.62f3', pluginVersion: '0.1.0' })
    const parent = path.join(project, 'Assets', 'Modelwright')
    const target = path.join(parent, 'WoodenChair_2cwxyz')
    await writer(plan(project))
    const undo = cutOff(target, parent)
    fs.writeFileSync(path.join(undo, 'WoodenChair.glb'), 'damaged after it was saved')
    const held = snapshot(target)
    expect((await recoverInterruptedWrites(project, parent, { attempts: 2, delayMs: 5 })).has(undoKeyOf(TARGET))).toBe(true)
    expect(snapshot(target)).toEqual(held)
    expect(fs.readFileSync(path.join(undo, 'WoodenChair.glb'), 'utf8')).toBe('damaged after it was saved')
  })

  it('reports whether a failed write was rolled back', async () => {
    const project = createProject(root, 'AtomicState', { version: '2022.3.62f3', pluginVersion: '0.1.0' })
    const parent = path.join(project, 'Assets', 'Modelwright')
    const target = path.join(parent, 'WoodenChair_2cwxyz')
    await writer(plan(project))
    const model = path.join(target, 'WoodenChair.glb')
    const sidecar = fs.readdirSync(target).find((n) => n.endsWith('.modelwright.json')) as string
    const realRename = fs.promises.rename
    let holdModel = false
    vi.spyOn(fs.promises, 'rename').mockImplementation(async (from, to) => {
      const dest = path.resolve(String(to))
      if (dest === path.resolve(target, sidecar)) throw Object.assign(new Error('held'), { code: 'EPERM' })
      if (holdModel && dest === path.resolve(model) && String(from).includes('.modelwright-undo-')) throw Object.assign(new Error('held'), { code: 'EPERM' })
      return realRename(from, to)
    })
    const quick = createDeliveryWriter({ attempts: 2, delayMs: 5 })
    fs.writeFileSync(path.join(sources, 'WoodenChair.glb'), 'glTF-binary-4m')
    try {
      const restored = await quick(plan(project, { revision: 2 })).catch((e: unknown) => e)
      expect(writeStateOf(restored)).toBe('restored')
      holdModel = true
      const unrestored = await quick(plan(project, { revision: 2 })).catch((e: unknown) => e)
      expect(writeStateOf(unrestored)).toBe('unrestored')
    } finally {
      fs.writeFileSync(path.join(sources, 'WoodenChair.glb'), 'glTF-binary')
    }
  })

  it('removes its new metas and keeps the ones Unity rewrote', async () => {
    for (const rewritten of [false, true]) {
      const project = createProject(root, `AtomicMeta${rewritten ? 'Kept' : 'Gone'}`, { version: '2022.3.62f3', pluginVersion: '0.1.0' })
      const parent = path.join(project, 'Assets', 'Modelwright')
      const target = path.join(parent, 'WoodenChair_2cwxyz')
      fs.mkdirSync(target, { recursive: true })
      fs.writeFileSync(target + '.meta', 'folder meta of this commit')
      const metaText = 'texture meta of this commit'
      const meta = path.join(target, 'WoodenChair_Normal.png.meta')
      fs.writeFileSync(meta, rewritten ? 'rewritten by Unity' : metaText)
      const undo = undoFolder(parent)
      fs.mkdirSync(undo)
      const digest = (text: string): string => createHash('sha256').update(text).digest('hex')
      fs.writeFileSync(path.join(undo, 'journal.json'), journal({ placing: ['WoodenChair_Normal.png'], createdMetas: [{ name: 'WoodenChair_Normal.png.meta', sha256: digest(metaText) }], createdTarget: true, createdTargetMeta: digest('folder meta of this commit') }))
      expect(await recoverInterruptedWrites(project, parent)).toEqual(new Set())
      expect(fs.existsSync(meta)).toBe(rewritten)
      expect(fs.existsSync(target)).toBe(rewritten)
      expect(fs.existsSync(target + '.meta')).toBe(rewritten)
    }
  })
})

describe('delivery file ownership', () => {
  const sha = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex')
  const folderOf = (project: string): string => path.join(project, 'Assets', 'Modelwright', 'WoodenChair_2cwxyz')
  const snapshot = (dir: string): Record<string, string> => Object.fromEntries(listFiles(dir).map((f) => [f, read(dir, f)]))
  const leftovers = (parent: string): string[] => fs.readdirSync(parent).filter((n) => n.startsWith('.modelwright-'))

  it('refuses to replace a file the plan does not own', async () => {
    const project = createProject(root, 'OwnedOnlyNew', { version: '2022.3.62f3', pluginVersion: '0.1.0' })
    const target = folderOf(project)
    await writer(plan(project, { withEmission: false }))
    write(path.join(target, 'WoodenChair_Emission.png'), 'the user’s glow map')
    const before = snapshot(target)
    const owned = ['WoodenChair.glb', 'WoodenChair_BaseColor.png', 'WoodenChair_Normal.png', 'WoodenChair_Mask.png', 'WoodenChair.modelwright.json'].map((name) => ({ name, sha256: null, bytes: null, notAfterMs: ANY_TIME }))
    const thrown = await writer(plan(project, { revision: 2, owned })).catch((e: unknown) => e)
    expect(thrown).toBeInstanceOf(AppFailure)
    expect(writeStateOf(thrown)).toBe('untouched')
    expect((thrown as AppFailure).error.details).toMatchObject({ code: 'folder_changed', file: 'WoodenChair_Emission.png' })
    expect(snapshot(target)).toEqual(before)
    expect(leftovers(path.dirname(target))).toEqual([])
  })

  it('refuses to replace a file with changed content', async () => {
    const project = createProject(root, 'OwnedDigest', { version: '2022.3.62f3', pluginVersion: '0.1.0' })
    const target = folderOf(project)
    await writer(plan(project))
    write(path.join(target, 'WoodenChair_BaseColor.png'), 'painted over')
    const before = snapshot(target)
    const owned = plan(project).files.map((f) => ({ name: f.name, sha256: f.role === 'sidecar' ? null : sha(read(sources, f.name)), bytes: null, notAfterMs: f.role === 'sidecar' ? ANY_TIME : null }))
    const thrown = await writer(plan(project, { revision: 2, owned })).catch((e: unknown) => e)
    expect(writeStateOf(thrown)).toBe('untouched')
    expect(snapshot(target)).toEqual(before)
    write(path.join(target, 'WoodenChair_BaseColor.png'), read(sources, 'WoodenChair_BaseColor.png'))
    await writer(plan(project, { revision: 2, owned }))
    expect((JSON.parse(read(target, 'WoodenChair.modelwright.json')) as { revision: number }).revision).toBe(2)
  })

  it('keeps a stale file with changed content', async () => {
    const project = createProject(root, 'StaleOwned', { version: '2022.3.62f3', pluginVersion: '0.1.0' })
    const target = folderOf(project)
    await writer(plan(project))
    write(path.join(target, 'WoodenChair_Emission.png'), 'repainted glow')
    const owned = plan(project).files.map((f) => ({ name: f.name, sha256: f.role === 'sidecar' ? null : sha(read(sources, f.name)), bytes: null, notAfterMs: f.role === 'sidecar' ? ANY_TIME : null }))
    const result = await writer(
      plan(project, {
        revision: 2,
        withEmission: false,
        owned,
        removeFiles: ['WoodenChair_Emission.png']
      })
    )
    expect(result.keptStale).toEqual(['Assets/Modelwright/WoodenChair_2cwxyz/WoodenChair_Emission.png'])
    expect(read(target, 'WoodenChair_Emission.png')).toBe('repainted glow')
    expect(fs.existsSync(path.join(target, 'WoodenChair_Emission.png.meta'))).toBe(true)
  })

  it('checks size and time of a file without a digest', async () => {
    const file = path.join(tempDir('still-holds'), 'Chair_BaseColor.png')
    write(file, 'red red red')
    const at = Math.floor(Date.now() / 1000) - 3600
    await fs.promises.utimes(file, at, at)
    const legacy = { name: 'Chair_BaseColor.png', sha256: null, bytes: 'red red red'.length }
    expect(await stillHolds(file, { ...legacy, notAfterMs: at * 1000 })).toBe(true)
    expect(await stillHolds(file, { ...legacy, notAfterMs: at * 1000 + 60_000 })).toBe(true)
    expect(await stillHolds(file, { ...legacy, bytes: null, notAfterMs: at * 1000 })).toBe(true)
    expect(await stillHolds(file, { ...legacy, notAfterMs: at * 1000 - 1 })).toBe(false)
    expect(await stillHolds(file, { ...legacy, bytes: null, notAfterMs: at * 1000 - 1 })).toBe(false)
    expect(await stillHolds(file, { ...legacy, notAfterMs: null })).toBe(false)
    expect(await stillHolds(file, { ...legacy, bytes: null, notAfterMs: null })).toBe(false)
    expect(await stillHolds(file, { ...legacy, notAfterMs: Number.NaN })).toBe(false)
    expect(await stillHolds(file, { ...legacy, bytes: 3, notAfterMs: at * 1000 })).toBe(false)
    expect(await stillHolds(file, { name: legacy.name, sha256: sha('red red red'), bytes: null, notAfterMs: null })).toBe(true)
    expect(await stillHolds(file, { name: legacy.name, sha256: sha('green!'), bytes: null, notAfterMs: Number.POSITIVE_INFINITY })).toBe(false)
  })

  it('requires the sidecar time when there are no digests', async () => {
    const project = createProject(root, 'NoSidecarTime', { version: '2022.3.62f3', pluginVersion: '0.1.0' })
    const target = folderOf(project)
    await writer(plan(project))
    const before = snapshot(target)
    const legacyOwned = (notAfterMs: number | null): DeliveryWritePlan['owned'] => plan(project).owned.map((o) => ({ ...o, notAfterMs }))
    const thrown = await writer(plan(project, { revision: 2, owned: legacyOwned(null) })).catch((e: unknown) => e)
    expect(writeStateOf(thrown)).toBe('untouched')
    expect((thrown as AppFailure).error.details).toMatchObject({ code: 'folder_changed' })
    expect(snapshot(target)).toEqual(before)
    const sidecarMs = fs.statSync(path.join(target, 'WoodenChair.modelwright.json')).mtimeMs
    await writer(plan(project, { revision: 2, owned: legacyOwned(sidecarMs) }))
    expect((JSON.parse(read(target, 'WoodenChair.modelwright.json')) as { revision: number }).revision).toBe(2)
  })

  it('keeps a stale file saved after the sidecar', async () => {
    const project = createProject(root, 'StaleAfterSidecar', { version: '2022.3.62f3', pluginVersion: '0.1.0' })
    const target = folderOf(project)
    await writer(plan(project))
    const sidecarMs = fs.statSync(path.join(target, 'WoodenChair.modelwright.json')).mtimeMs
    const glow = path.join(target, 'WoodenChair_Emission.png')
    write(glow, 'g'.repeat(fs.statSync(glow).size))
    const later = Math.ceil(sidecarMs / 1000) + 60
    await fs.promises.utimes(glow, later, later)
    const owned = plan(project).owned.map((o) => ({ ...o, bytes: o.name === 'WoodenChair_Emission.png' ? 'png-emission'.length : null, notAfterMs: sidecarMs }))
    const result = await writer(
      plan(project, {
        revision: 2,
        withEmission: false,
        owned,
        removeFiles: ['WoodenChair_Emission.png']
      })
    )
    expect(result.keptStale).toEqual(['Assets/Modelwright/WoodenChair_2cwxyz/WoodenChair_Emission.png'])
    expect(read(target, 'WoodenChair_Emission.png')).toBe('g'.repeat('png-emission'.length))
    expect(fs.existsSync(path.join(target, 'WoodenChair_Emission.png.meta'))).toBe(true)
  })

  it('records the digest of every file in the sidecar', async () => {
    const project = createProject(root, 'Digests', { version: '2022.3.62f3', pluginVersion: '0.1.0' })
    await writer(plan(project))
    const json = JSON.parse(read(folderOf(project), 'WoodenChair.modelwright.json')) as { files: Array<{ name: string; sha256: string }> }
    expect(json.files).toEqual(
      ['WoodenChair.glb', 'WoodenChair_BaseColor.png', 'WoodenChair_Normal.png', 'WoodenChair_Mask.png', 'WoodenChair_Emission.png'].map((name) => ({ name, sha256: sha(read(sources, name)) }))
    )
  })
})
