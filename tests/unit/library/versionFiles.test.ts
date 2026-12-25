import { readFile, readdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AssetVersion } from '@shared/domain/asset'
import { versionDir } from '@shared/domain/asset'
import { MOTIONS_FILE_NAME, emptyMotions } from '@shared/motion/recipe'
import type { MotionsFile } from '@shared/motion/recipe'
import { createTextureEditService } from '@main/core/textureEdit'
import type { TextureEditDeps } from '@main/core/textureEdit'
import type { Harness } from './helpers'
import { addVersion, createHarness, failureKind } from './helpers'

let h: Harness
let language: 'zh-CN' | 'en' | 'ja'
beforeEach(async () => {
  language = 'zh-CN'
  h = await createHarness(() => language)
})
afterEach(() => h.dispose())

const folderOf = (version: AssetVersion): string => h.library.abs(versionDir(version.assetId, version.id))

const facing = (z: number): MotionsFile => ({ ...emptyMotions(), mapping: { joints: {}, forward: [0, 0, z] } })

async function clip(name: string): Promise<string> {
  const file = path.join(h.base, name)
  await writeFile(file, `clip ${name}`)
  return file
}

const animation = (sourcePath: string): { sourcePath: string; role: 'animation'; label: null } => ({ sourcePath, role: 'animation', label: null })

describe('attached files', () => {
  it('attaches all files or none', async () => {
    const version = await addVersion(h)
    const [walk, run] = [await clip('walk.fbx'), await clip('run.fbx')]
    h.changes.length = 0

    expect(await failureKind(() => h.library.attachFiles(version.id, [animation(walk), animation(path.join(h.base, 'gone.fbx'))]))).toBe('validation')
    h.db.exec("CREATE TRIGGER full BEFORE INSERT ON files WHEN NEW.path LIKE '%run.fbx' BEGIN SELECT RAISE(ABORT, 'disk full'); END")
    await expect(h.library.attachFiles(version.id, [animation(walk), animation(run)])).rejects.toThrow('disk full')
    h.db.exec('DROP TRIGGER full')
    expect(h.library.getVersion(version.id)!.files).toEqual(version.files)
    expect(await readdir(folderOf(version))).toEqual(['model.glb'])
    expect(h.changes).toEqual([])

    await h.library.attachFiles(version.id, [animation(walk), animation(run)])
    expect(h.library.getVersion(version.id)!.files.map((file) => path.basename(file.path))).toEqual(['model.glb', 'walk.fbx', 'run.fbx'])
    expect(h.changes).toHaveLength(1)
  })
})

describe('motions file', () => {
  it('starts anew after the file was deleted or damaged', async () => {
    const version = await addVersion(h)
    const file = path.join(folderOf(version), MOTIONS_FILE_NAME)
    for (const [spoil, reason] of [[() => rm(file), 'motions_missing'], [() => writeFile(file, '{'), 'motions_damaged']] as const) {
      await h.library.setMotions(version.id, facing(1))
      await spoil()
      await expect(h.library.readMotionsSnapshot(version.id)).rejects.toMatchObject({ error: { details: { reason } } })

      await h.library.setMotions(version.id, emptyMotions(), { backup: true })
      expect(await h.library.readMotionsSnapshot(version.id)).toEqual({ file: null, sha256: null })
      expect(await readdir(folderOf(version))).not.toContain(MOTIONS_FILE_NAME)
    }
  })
})

describe('texture edit', () => {
  it('saves when the files on disk differ from the library records', async () => {
    const glb = await readFile('tests/fixtures/models/textured-plane.glb')
    const version = await addVersion(h, { files: [{ name: 'model.glb', role: 'model', content: glb }] })
    await h.library.attachFiles(version.id, [animation(await clip('walk.fbx'))])
    await h.library.setMotions(version.id, facing(1))
    await writeFile(path.join(folderOf(version), MOTIONS_FILE_NAME), JSON.stringify(facing(-1)))
    await writeFile(path.join(folderOf(version), 'walk.fbx'), 'another clip')
    h.db.run("UPDATE files SET sha256 = ? WHERE version_id = ? AND role = 'model'", '0'.repeat(64), version.id)

    const service = createTextureEditService({
      library: h.library,
      mesh: { inspect: () => Promise.reject(new Error('no worker')) },
      preflight: { acceptance: () => ({}) } as unknown as TextureEditDeps['preflight'],
      log: h.log,
      clock: h.clock
    })
    const { sessionId } = await service.open(version.id)
    const saved = await service.save({ sessionId, revision: 1, images: [{ index: 0, runs: new Uint32Array([0, 1]), rgb: new Uint8Array([1, 2, 3]) }] })
    expect(saved.version.op).toBe('texture_edit')
    const again = await service.open(saved.version.id)
    expect((await service.pixels(again.sessionId, 0)).rgba.subarray(0, 3)).toEqual(new Uint8Array([1, 2, 3]))
    expect((await h.library.readMotions(saved.version.id))?.mapping.forward).toEqual([0, 0, -1])
  })
})

describe('texture flag', () => {
  it('follows the textures the renderer counted', async () => {
    const version = await addVersion(h, { files: [{ name: 'model.fbx', role: 'model' }] })
    expect((await h.library.setAnalysis(version.id, { texturesSeen: 1 })).flags.textured).toBe(true)
    expect((await h.library.setAnalysis(version.id, { texturesSeen: 0 })).flags.textured).toBe(false)
  })
})

describe('new assets', () => {
  it('go to the inbox when their folder was deleted', async () => {
    const folder = await h.library.createFolder({ name: 'Props' })
    await h.library.deleteFolder(folder.id)
    const version = await addVersion(h, { folderId: folder.id })
    expect(h.library.getAsset(version.assetId)!.folderId).toBeNull()
  })

  it('carry the sample tag in the app language', async () => {
    const provenance = { provider: 'demo', op: 'generate', model: null, handle: null, creditsUsed: null, rigType: null, partNames: null } as unknown as NonNullable<AssetVersion['provenance']>
    const tags: string[][] = []
    for (language of ['zh-CN', 'en', 'ja'] as const) tags.push(h.library.getAsset((await addVersion(h, { provenance })).assetId)!.tags)
    expect(tags).toEqual([['示例'], ['sample'], ['サンプル']])
  })
})
