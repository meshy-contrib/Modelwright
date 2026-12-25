import { copyFile, mkdir, stat } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@shared/common'
import type { AssetQuery } from '@shared/domain/asset'
import { newPartsPlan } from '@shared/domain/parts'
import type { Harness } from './helpers'
import { NO_FLAGS, addVersion, createHarness, failureKind, fakeWebp, listFiles } from './helpers'

const ALL: AssetQuery = {
  text: null,
  categories: null,
  textured: null,
  rigged: null,
  favourite: null,
  maxTriangles: null,
  provider: null,
  batchId: null,
  trash: 'exclude',
  sort: 'created_asc',
  offset: 0,
  limit: 100
}

describe('library trash', () => {
  let h: Harness
  beforeEach(async () => {
    h = await createHarness()
  })
  afterEach(() => h.dispose())

  it('moves an asset to the trash and restores it unchanged', async () => {
    const v1 = await addVersion(h, { name: 'Lamp', tags: ['灯'], files: [{ name: 'Lamp.glb', role: 'model' }, { name: 'tex/a.png', role: 'texture' }] })
    const v2 = await addVersion(h, { assetId: v1.assetId, parentId: v1.id })
    await h.library.setThumbnail(v2.id, fakeWebp('lamp'), null)
    const keep = await addVersion(h, { name: 'Keep' })
    const before = h.library.getDetail(v1.assetId)
    const filesBefore = await listFiles(h.libraryRoot())
    h.changes.length = 0

    await h.library.deleteAssets([v1.assetId, v1.assetId, newId('ast')], false)
    expect(h.changes).toEqual([{ assetIds: [v1.assetId], versionIds: [], reason: 'deleted' }])
    expect(h.library.query(ALL).items.map((a) => a.id)).toEqual([keep.assetId])
    const trash = h.library.query({ ...ALL, trash: 'only' })
    expect(trash.items.map((a) => a.id)).toEqual([v1.assetId])
    expect(trash.items[0]?.deletedAt).toMatch(/^2026-/)
    expect(h.library.facets()).toMatchObject({ total: 1, trashed: 1 })
    expect(h.library.getDetail(v1.assetId).versions).toHaveLength(2)
    expect(await listFiles(h.libraryRoot())).toEqual(filesBefore)
    await h.library.deleteAssets([v1.assetId], false)
    expect(h.changes).toHaveLength(1)

    await h.library.restoreAssets([v1.assetId, keep.assetId, newId('ast')])
    expect(h.changes[1]).toEqual({ assetIds: [v1.assetId], versionIds: [], reason: 'restored' })
    expect(h.library.getDetail(v1.assetId)).toEqual(before)
    expect(h.library.query(ALL).items.map((a) => a.id)).toEqual([v1.assetId, keep.assetId])
    expect(h.library.facets()).toMatchObject({ total: 2, trashed: 0 })
  })

  it('deletes rows and files permanently', async () => {
    const image = await h.library.adoptImageFile({
      kind: 'concept',
      path: await copyFixture(h, 'alpha.png'),
      mime: 'image/png',
      origin: { type: 'clipboard' },
      prep: null
    })
    const a1 = await addVersion(h, {
      name: 'Doomed',
      inputImageIds: [image.id],
      files: [
        { name: 'Doomed.glb', role: 'model' },
        { name: 'textures/Doomed_BaseColor.png', role: 'texture' },
        { name: 'task.json', role: 'task_record' }
      ]
    })
    const a2 = await addVersion(h, { assetId: a1.assetId, parentId: a1.id })
    await h.library.setThumbnail(a2.id, fakeWebp('x'), fakeWebp('y'))
    const trashed = await addVersion(h, { name: 'Trashed first' })
    await h.library.deleteAssets([trashed.assetId], false)
    const survivor = await addVersion(h, { name: 'Survivor' })
    const waiting = h.library.awaitThumbnail(a1.id, 60_000)
    h.changes.length = 0

    await h.library.deleteAssets([a1.assetId, trashed.assetId, newId('ast')], true)

    expect(h.changes).toEqual([{ assetIds: [a1.assetId, trashed.assetId], versionIds: [], reason: 'deleted' }])
    expect(h.library.getAsset(a1.assetId)).toBeNull()
    expect(h.library.getVersion(a1.id)).toBeNull()
    expect(h.library.getVersion(a2.id)).toBeNull()
    expect(await failureKind(() => h.library.getDetail(a1.assetId))).toBe('not_found')
    expect(h.library.query({ ...ALL, trash: 'only' }).total).toBe(0)
    expect(await listFiles(h.libraryRoot())).toEqual([`assets/${survivor.assetId}/${survivor.id}/model.glb`, image.path].sort())
    await expect(stat(path.join(h.libraryRoot(), 'assets', a1.assetId))).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(stat(path.join(h.libraryRoot(), 'assets', trashed.assetId))).rejects.toMatchObject({ code: 'ENOENT' })
    expect(h.db.all('SELECT id FROM assets').map((r) => r['id'])).toEqual([survivor.assetId])
    expect(h.db.all('SELECT id FROM versions').map((r) => r['id'])).toEqual([survivor.id])
    expect(h.db.all('SELECT DISTINCT version_id FROM files').map((r) => r['version_id'])).toEqual([survivor.id])
    expect(h.db.all('SELECT * FROM version_images')).toEqual([])
    expect(h.db.all('SELECT asset_id FROM assets_fts').map((r) => r['asset_id'])).toEqual([survivor.assetId])
    expect(h.library.facets()).toMatchObject({ total: 1, trashed: 0 })
    expect(await waiting).toBe('failed')
    expect(await h.library.deleteImages([image.id])).toEqual({ deleted: [image.id], kept: [] })
    await h.library.sweepOrphans()
    expect(await listFiles(h.libraryRoot())).toEqual([`assets/${survivor.assetId}/${survivor.id}/model.glb`])
  })

  it('keeps the pictures of a parts plan', async () => {
    const sheet = await h.library.adoptImageFile({ kind: 'concept', path: await copyFixture(h, 'alpha.png'), mime: 'image/png', origin: { type: 'clipboard' }, prep: null })
    const { assetId, id } = await addVersion(h)
    await h.library.setPartsPlan(
      newPartsPlan({
        id: newId('pln'),
        assetId,
        assetType: 'character_humanoid',
        style: 'anime_toon',
        source: { sheetImageId: sheet.id, views: {} },
        baseVersionId: id,
        verdict: { route: 'parts', reasons: [] },
        parts: [],
        now: '2026-11-01T00:00:00.000Z'
      })
    )
    expect(await h.library.deleteImages([sheet.id])).toEqual({ deleted: [], kept: [sheet.id] })
    await h.library.deletePartsPlan(assetId)
    expect(await h.library.deleteImages([sheet.id])).toEqual({ deleted: [sheet.id], kept: [] })
  })

  it('rejects a staged version after its asset is deleted', async () => {
    const v = await addVersion(h, { name: 'Racing' })
    const staged = await h.library.beginVersion(v.assetId)
    await h.library.deleteAssets([v.assetId], true)
    expect(await failureKind(() => addVersionInto(h, staged))).toBe('validation')
    expect(await listFiles(path.join(h.libraryRoot(), 'assets'))).toEqual([])
  })
})

async function copyFixture(h: Harness, name: string): Promise<string> {
  const dir = path.join(h.base, 'incoming')
  await mkdir(dir, { recursive: true })
  const target = path.join(dir, name)
  await copyFile(path.join('tests/fixtures/images', name), target)
  return target
}

async function addVersionInto(h: Harness, staged: Awaited<ReturnType<Harness['library']['beginVersion']>>): Promise<unknown> {
  return h.library.commitVersion({
    staged,
    asset: null,
    parentId: null,
    op: 'postprocess',
    jobId: null,
    provenance: null,
    recipe: { kind: 'import', fileName: 'x' },
    prompt: null,
    inputImageIds: [],
    preset: null,
    files: [{ role: 'model', name: 'model.glb', label: null }],
    kind: 'static',
    flags: NO_FLAGS,
    stats: null,
    quality: null,
    pipeline: null,
    makeCurrent: true
  })
}
