import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { isDerivedSlug, normaliseTags, uniqueSlug } from '@main/core/library/slug'
import type { Harness } from './helpers'
import { addVersion, createHarness, failureKind, recordDelivery } from './helpers'

const slugOf = (h: Harness, assetId: Parameters<Harness['library']['getAsset']>[0]): string | undefined => h.library.getAsset(assetId)?.slug

describe('slug helpers', () => {
  it('uniqueSlug numbers variants within 48 characters', () => {
    const taken = new Set(['rock', 'rock01', 'rock02'])
    const isTaken = (c: string): boolean => taken.has(c.toLowerCase())
    expect(uniqueSlug('Rock', isTaken)).toBe('Rock03')
    expect(uniqueSlug('Tree', isTaken)).toBe('Tree')
    expect(uniqueSlug('mossy rock', isTaken)).toBe('MossyRock')
    expect(uniqueSlug('石头', () => false)).toBe('ShiTou')
    expect(uniqueSlug('石头', (c) => c === 'ShiTou')).toBe('ShiTou01')
    expect(uniqueSlug('😀', () => false)).toBe('Asset')
    expect(uniqueSlug('9 lives', () => false)).toBe('A9Lives')

    const long = 'A'.repeat(48)
    const first = uniqueSlug(long, (c) => c === long)
    expect(first).toBe('A'.repeat(46) + '01')
    expect(first).toHaveLength(48)

    const many = new Set(['crate', ...Array.from({ length: 99 }, (_, i) => `crate${String(i + 1).padStart(2, '0')}`)])
    expect(uniqueSlug('Crate', (c) => many.has(c.toLowerCase()))).toBe('Crate100')
  })

  it('isDerivedSlug recognises the base and its variants', () => {
    expect(isDerivedSlug('Rock', 'Rock')).toBe(true)
    expect(isDerivedSlug('Rock07', 'rock')).toBe(true)
    expect(isDerivedSlug('Rock123', 'Rock')).toBe(true)
    expect(isDerivedSlug('Rock201', 'Rock 2')).toBe(true)
    expect(isDerivedSlug('Asset04', '石头')).toBe(true)
    expect(isDerivedSlug('ShiTou', '石头')).toBe(true)
    expect(isDerivedSlug('ShiTou01', '石头')).toBe(true)
    expect(isDerivedSlug('MediumProp', '石头')).toBe(false)
    expect(isDerivedSlug('MossyRock', '石头')).toBe(false)
    expect(isDerivedSlug('Rock7', 'Rock')).toBe(false)
    expect(isDerivedSlug('Rocks', 'Rock')).toBe(false)
    expect(isDerivedSlug('A'.repeat(46) + '01', 'A'.repeat(60))).toBe(true)
  })

  it('normalises tags', () => {
    expect(normaliseTags([' 木头 ', '木头', 'Wood', 'wood', '', '  ', 'x'.repeat(60)])).toEqual(['木头', 'Wood', 'x'.repeat(40)])
    expect(normaliseTags(Array.from({ length: 50 }, (_, i) => `t${i}`))).toHaveLength(32)
  })
})

describe('library slugs', () => {
  let h: Harness
  beforeEach(async () => {
    h = await createHarness()
  })
  afterEach(() => h.dispose())

  it('makes slugs PascalCase and unique ignoring case', async () => {
    const a = await addVersion(h, { name: 'mossy rock', slug: 'mossy rock' })
    const b = await addVersion(h, { name: 'Mossy Rock', slug: 'MossyRock' })
    const c = await addVersion(h, { name: 'MOSSYROCK', slug: 'mossyrock' })
    expect([slugOf(h, a.assetId), slugOf(h, b.assetId), slugOf(h, c.assetId)]).toEqual(['MossyRock', 'MossyRock01', 'Mossyrock02'])
    const d = await addVersion(h, { name: 'Iron Sword', slug: '' })
    expect(slugOf(h, d.assetId)).toBe('IronSword')
  })

  it('turns Chinese names into pinyin slugs', async () => {
    const first = await addVersion(h, { name: '石头' })
    const second = await addVersion(h, { name: '宝箱' })
    const third = await addVersion(h, { name: '剑 2' })
    const again = await addVersion(h, { name: '石头' })
    expect(h.library.getAsset(first.assetId)).toMatchObject({ name: '石头', slug: 'ShiTou' })
    expect(h.library.getAsset(second.assetId)).toMatchObject({ name: '宝箱', slug: 'BaoXiang' })
    expect(h.library.getAsset(third.assetId)).toMatchObject({ name: '剑 2', slug: 'Jian2' })
    expect(h.library.getAsset(again.assetId)).toMatchObject({ name: '石头', slug: 'ShiTou01' })
    const directed = await addVersion(h, { name: '长满青苔的石头', slug: 'MossyRock' })
    expect(slugOf(h, directed.assetId)).toBe('MossyRock')
    const nameless = await addVersion(h, { name: '😀' })
    expect(slugOf(h, nameless.assetId)).toBe('Asset')
  })

  it('updates a derived slug on rename', async () => {
    const v = await addVersion(h, { name: 'Rock' })
    const other = await addVersion(h, { name: 'Big Rock' })
    expect(slugOf(h, other.assetId)).toBe('BigRock')
    h.changes.length = 0

    const renamed = await h.library.updateAsset(v.assetId, { name: '  Big Rock  ' })
    expect(renamed.asset).toMatchObject({ name: 'Big Rock', slug: 'BigRock01' })
    expect(h.changes).toEqual([{ assetIds: [v.assetId], versionIds: [], reason: 'updated' }])

    expect((await h.library.updateAsset(v.assetId, { name: 'Small Pebble' })).asset.slug).toBe('SmallPebble')
    expect((await h.library.updateAsset(v.assetId, { name: '小石子' })).asset).toMatchObject({ name: '小石子', slug: 'XiaoShiZi' })
    expect((await h.library.updateAsset(v.assetId, { name: '木桶' })).asset).toMatchObject({ name: '木桶', slug: 'MuTong' })
    expect((await h.library.updateAsset(v.assetId, { name: '铁桶' })).asset).toMatchObject({ name: '铁桶', slug: 'TieTong' })
    expect((await h.library.updateAsset(v.assetId, { name: 'Gravel' })).asset).toMatchObject({ name: 'Gravel', slug: 'Gravel' })
    expect((await h.library.updateAsset(v.assetId, { name: '😀' })).asset).toMatchObject({ name: '😀', slug: 'Gravel' })
  })

  it('keeps a chosen slug and replaces a fallback slug on rename', async () => {
    const directed = await addVersion(h, { name: '石头', slug: 'MossyRock' })
    expect((await h.library.updateAsset(directed.assetId, { name: 'Stone' })).asset.slug).toBe('MossyRock')
    expect((await h.library.updateAsset(directed.assetId, { name: '铁桶' })).asset.slug).toBe('MossyRock')

    const typed = await addVersion(h, { name: '木桶' })
    expect(slugOf(h, typed.assetId)).toBe('MuTong')
    expect((await h.library.updateAsset(typed.assetId, { slug: 'OakCask' })).asset.slug).toBe('OakCask')
    expect((await h.library.updateAsset(typed.assetId, { name: '铁桶' })).asset).toMatchObject({ name: '铁桶', slug: 'OakCask' })

    const typeNamed = await addVersion(h, { name: '宝箱', slug: 'MediumProp' })
    expect((await h.library.updateAsset(typeNamed.assetId, { name: '大宝箱' })).asset).toMatchObject({ name: '大宝箱', slug: 'MediumProp' })
    const fallback = await addVersion(h, { name: '宝箱', slug: 'Asset' })
    expect(slugOf(h, fallback.assetId)).toBe('Asset')
    expect((await h.library.updateAsset(fallback.assetId, { name: 'Treasure Chest' })).asset.slug).toBe('TreasureChest')
    const fallbackToo = await addVersion(h, { name: '钥匙', slug: 'Asset' })
    const numbered = await addVersion(h, { name: '盾牌', slug: 'Asset' })
    expect([slugOf(h, fallbackToo.assetId), slugOf(h, numbered.assetId)]).toEqual(['Asset', 'Asset01'])
    expect((await h.library.updateAsset(fallbackToo.assetId, { name: '金钥匙' })).asset.slug).toBe('JinYaoShi')
    expect((await h.library.updateAsset(numbered.assetId, { name: '铁盾牌' })).asset.slug).toBe('TieDunPai')
  })

  it('keeps the slug when the name stays the same', async () => {
    const old = await addVersion(h, { name: '木桶', slug: 'MediumProp' })
    const bare = await addVersion(h, { name: '石磨', slug: 'Asset' })
    await h.library.updateAsset(old.assetId, { tags: ['道具'], favourite: true })
    await h.library.updateAsset(old.assetId, { name: '木桶' })
    await h.library.updateAsset(bare.assetId, { category: 'prop', name: ' 石磨 ' })
    expect(slugOf(h, old.assetId)).toBe('MediumProp')
    expect(slugOf(h, bare.assetId)).toBe('Asset')
  })

  it('keeps the slug of a delivered asset on rename', async () => {
    const v = await addVersion(h, { name: 'Rock' })
    recordDelivery(h, v.assetId, v.id, 'written')
    recordDelivery(h, v.assetId, v.id, 'imported')
    expect(h.library.getAsset(v.assetId)?.deliveryCount).toBe(2)
    expect((await h.library.updateAsset(v.assetId, { name: 'Boulder' })).asset).toMatchObject({ name: 'Boulder', slug: 'Rock' })
    const barrel = await addVersion(h, { name: '木桶' })
    recordDelivery(h, barrel.assetId, barrel.id, 'imported')
    expect((await h.library.updateAsset(barrel.assetId, { name: '铁桶' })).asset).toMatchObject({ name: '铁桶', slug: 'MuTong' })
    expect((await h.library.updateAsset(v.assetId, { slug: 'Boulder' })).asset.slug).toBe('Boulder')
  })

  it('numbers an explicit slug that is taken', async () => {
    const a = await addVersion(h, { name: 'Rock' })
    const b = await addVersion(h, { name: 'Tree' })
    expect((await h.library.updateAsset(b.assetId, { slug: 'rock' })).asset.slug).toBe('Rock01')
    expect((await h.library.updateAsset(a.assetId, { slug: 'ROCK' })).asset.slug).toBe('ROCK')
    expect((await h.library.updateAsset(a.assetId, { slug: 'Rock' })).asset.slug).toBe('Rock')
    expect((await h.library.updateAsset(a.assetId, { name: 'Granite', slug: 'Stone' })).asset).toMatchObject({ name: 'Granite', slug: 'Stone' })
  })

  it('updates asset fields and rejects a blank name', async () => {
    const v = await addVersion(h, { name: 'Rock', tags: ['a'] })
    h.changes.length = 0
    const detail = await h.library.updateAsset(v.assetId, {
      category: 'nature',
      assetType: 'foliage',
      tags: [' 石头 ', '石头', 'Low-Poly', 'low-poly', ''],
      favourite: true
    })
    expect(detail.asset).toMatchObject({ category: 'nature', assetType: 'foliage', tags: ['石头', 'Low-Poly'], favourite: true, slug: 'Rock' })
    expect((await h.library.updateAsset(v.assetId, { assetType: null })).asset.assetType).toBeNull()
    expect(h.changes.map((c) => c.reason)).toEqual(['updated', 'updated'])
    h.changes.length = 0
    await h.library.updateAsset(v.assetId, {})
    await h.library.updateAsset(v.assetId, { favourite: true, category: 'nature' })
    expect(h.changes).toEqual([])

    expect(await failureKind(() => h.library.updateAsset(v.assetId, { name: '   ' }))).toBe('validation')
    expect(await failureKind(() => h.library.updateAsset('ast_00000000000000000000', { name: 'x' }))).toBe('not_found')
  })

  it('reuses the slug of a trashed asset and renumbers on restore', async () => {
    const first = await addVersion(h, { name: 'Rock' })
    await h.library.deleteAssets([first.assetId], false)
    const second = await addVersion(h, { name: 'Rock' })
    expect(slugOf(h, second.assetId)).toBe('Rock')
    await h.library.restoreAssets([first.assetId])
    expect(slugOf(h, first.assetId)).toBe('Rock01')
    expect(slugOf(h, second.assetId)).toBe('Rock')
    const found = h.library.query({
      text: 'rock01',
      categories: null,
      textured: null,
      rigged: null,
      favourite: null,
      maxTriangles: null,
      provider: null,
      batchId: null,
      trash: 'exclude',
      sort: 'created_desc',
      offset: 0,
      limit: 10
    })
    expect(found.items.map((a) => a.id)).toEqual([first.assetId])
  })
})
