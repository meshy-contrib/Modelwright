import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AssetId, BatchId } from '@shared/common'
import { newId, toSlug } from '@shared/common'
import type { Asset, AssetCategory, AssetQuery } from '@shared/domain/asset'
import { ASSET_CATEGORIES } from '@shared/domain/asset'
import type { Model3dProviderId } from '@shared/domain/provider'
import type { Harness } from './helpers'
import { addVersion, createHarness } from './helpers'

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
  sort: 'created_desc',
  offset: 0,
  limit: 200
}

interface Model {
  id: AssetId
  n: number
  name: string
  category: AssetCategory
  textured: boolean
  rigged: boolean
  favourite: boolean
  triangles: number | null
  provider: Model3dProviderId | null
  batchId: BatchId | null
  trashed: boolean
  tags: string[]
  prompt: string | null
}

function matches(m: Model, term: string): boolean {
  const needle = term.toLowerCase()
  return [m.name, toSlug(m.name), m.prompt ?? '', ...m.tags].some((field) => field.toLowerCase().includes(needle))
}

const COUNT = 320
const CATEGORIES = ASSET_CATEGORIES.map((c) => c.id)
const PROVIDERS: Array<Model3dProviderId | null> = ['tripo', 'meshy', 'hunyuan', 'demo', null]
const ZH_NAMES = ['青苔石头', '木质宝箱', '机械守卫', '魔法水晶塔', '低多边形树']
const BATCH = newId('bat')

describe('library queries', () => {
  let h: Harness
  const models: Model[] = []
  const live = (): Model[] => models.filter((m) => !m.trashed)
  const ids = (items: Asset[]): string[] => items.map((a) => a.id)

  beforeAll(async () => {
    h = await createHarness()
    for (let n = 0; n < COUNT; n++) {
      const zh = ZH_NAMES[n % ZH_NAMES.length] ?? ''
      const model: Model = {
        id: 'ast_pending' as AssetId,
        n,
        name: n % 3 === 0 ? `${zh}${n}` : `Prop ${n}`,
        category: CATEGORIES[n % CATEGORIES.length] ?? 'prop',
        textured: n % 2 === 0,
        rigged: n % 7 === 0,
        favourite: n % 11 === 0,
        triangles: n % 13 === 0 ? null : 500 + ((n * 7919) % 90000),
        provider: PROVIDERS[n % PROVIDERS.length] ?? null,
        batchId: n >= 100 && n < 130 ? BATCH : null,
        trashed: n % 17 === 0,
        tags: n % 5 === 0 ? ['场景', `set${n % 4}`] : [`set${n % 4}`],
        prompt: n % 4 === 0 ? `a stylized game prop number ${n}, 手绘风格` : null
      }
      const version = await addVersion(h, {
        name: model.name,
        category: model.category,
        flags: { textured: model.textured, rigged: model.rigged },
        kind: model.rigged ? 'rigged' : 'static',
        triangles: model.triangles,
        provider: model.provider,
        origin: model.provider === null ? 'import' : 'text',
        batchId: model.batchId,
        tags: model.tags,
        prompt: model.prompt
      })
      model.id = version.assetId
      models.push(model)
    }
    for (const m of models.filter((x) => x.favourite)) await h.library.updateAsset(m.id, { favourite: true })
    await h.library.deleteAssets(
      models.filter((m) => m.trashed).map((m) => m.id),
      false
    )
  }, 120_000)

  afterAll(() => h.dispose())

  it('pages through all assets newest first', () => {
    const expected = live()
      .slice()
      .reverse()
      .map((m) => m.id)
    const seen: string[] = []
    for (let offset = 0; ; offset += 37) {
      const page = h.library.query({ ...ALL, offset, limit: 37 })
      expect(page.total).toBe(expected.length)
      expect(page.offset).toBe(offset)
      if (page.items.length === 0) break
      expect(page.items.length).toBeLessThanOrEqual(37)
      seen.push(...ids(page.items))
    }
    expect(seen).toEqual(expected)
    expect(h.library.query({ ...ALL, offset: 100000 }).items).toEqual([])
  })

  it('applies filters alone and combined', () => {
    const check = (query: Partial<AssetQuery>, predicate: (m: Model) => boolean): void => {
      const expected = live()
        .filter(predicate)
        .map((m) => m.id)
        .sort()
      expect(expected.length).toBeGreaterThan(0)
      const page = h.library.query({ ...ALL, ...query, limit: 200 })
      expect(page.total).toBe(expected.length)
      if (expected.length <= 200) expect(ids(page.items).sort()).toEqual(expected)
    }
    check({ categories: ['weapon'] }, (m) => m.category === 'weapon')
    check({ categories: ['weapon', 'food', 'nature'] }, (m) => ['weapon', 'food', 'nature'].includes(m.category))
    check({ textured: true }, (m) => m.textured)
    check({ textured: false }, (m) => !m.textured)
    check({ rigged: true }, (m) => m.rigged)
    check({ rigged: false }, (m) => !m.rigged)
    check({ favourite: true }, (m) => m.favourite)
    check({ favourite: false }, (m) => !m.favourite)
    check({ maxTriangles: 10000 }, (m) => m.triangles !== null && m.triangles <= 10000)
    check({ provider: 'meshy' }, (m) => m.provider === 'meshy')
    check({ batchId: BATCH }, (m) => m.batchId === BATCH)
    check(
      { categories: ['prop', 'weapon', 'character', 'vehicle'], textured: true, rigged: false, maxTriangles: 60000, provider: 'tripo' },
      (m) =>
        ['prop', 'weapon', 'character', 'vehicle'].includes(m.category) &&
        m.textured &&
        !m.rigged &&
        m.triangles !== null &&
        m.triangles <= 60000 &&
        m.provider === 'tripo'
    )
    expect(h.library.query({ ...ALL, categories: [] }).total).toBe(0)
    expect(h.library.query({ ...ALL, batchId: newId('bat') }).total).toBe(0)
  })

  it('lists trashed assets on request', () => {
    const trash = h.library.query({ ...ALL, trash: 'only' })
    expect(ids(trash.items).sort()).toEqual(
      models
        .filter((m) => m.trashed)
        .map((m) => m.id)
        .sort()
    )
    expect(trash.items.every((a) => a.deletedAt !== null)).toBe(true)
    expect(h.library.query({ ...ALL }).items.every((a) => a.deletedAt === null)).toBe(true)
    expect(h.library.query({ ...ALL, trash: 'only', textured: true }).total).toBe(models.filter((m) => m.trashed && m.textured).length)
  })

  it('sorts by date, triangle count and name', async () => {
    const order = (sort: AssetQuery['sort'], extra: Partial<AssetQuery> = {}): Asset[] => {
      const out: Asset[] = []
      for (let offset = 0; ; offset += 200) {
        const page = h.library.query({ ...ALL, ...extra, sort, offset })
        out.push(...page.items)
        if (page.items.length < 200) return out
      }
    }
    const byN = new Map(models.map((m) => [m.id as string, m]))
    const nOf = (a: Asset): number => byN.get(a.id)?.n ?? -1

    expect(order('created_asc').map(nOf)).toEqual(live().map((m) => m.n))
    expect(order('created_desc').map(nOf)).toEqual(
      live()
        .map((m) => m.n)
        .reverse()
    )

    const asc = order('triangles_asc')
    const measuredAsc = asc.filter((a) => a.triangles !== null).map((a) => a.triangles ?? 0)
    expect(measuredAsc).toEqual([...measuredAsc].sort((x, y) => x - y))
    const firstNullAsc = asc.findIndex((a) => a.triangles === null)
    expect(firstNullAsc).toBe(measuredAsc.length)
    const desc = order('triangles_desc')
    const measuredDesc = desc.filter((a) => a.triangles !== null).map((a) => a.triangles ?? 0)
    expect(measuredDesc).toEqual([...measuredDesc].sort((x, y) => y - x))
    expect(desc.findIndex((a) => a.triangles === null)).toBe(measuredDesc.length)
    expect(asc).toHaveLength(live().length)

    const names = order('name_asc').map((a) => a.name)
    const collator = new Intl.Collator(['zh-Hans-CN', 'en'], { numeric: true, sensitivity: 'base' })
    expect(names).toEqual([...names].sort(collator.compare))
    // natural order, code points would put "Prop 10" first
    expect(names.indexOf('Prop 2')).toBeLessThan(names.indexOf('Prop 10'))
    const paged: string[] = []
    for (let offset = 0; offset < names.length; offset += 23) {
      paged.push(...h.library.query({ ...ALL, sort: 'name_asc', offset, limit: 23 }).items.map((a) => a.name))
    }
    expect(paged).toEqual(names)

    const oldest = live()[0]
    const second = live()[1]
    if (!oldest || !second) throw new Error('fixture too small')
    await h.library.updateAsset(second.id, { favourite: !second.favourite })
    await h.library.updateAsset(second.id, { favourite: second.favourite })
    await h.library.updateAsset(oldest.id, { tags: [...oldest.tags, 'edited'] })
    const updated = order('updated_desc')
    expect(updated[0]?.id).toBe(oldest.id)
    expect(updated[1]?.id).not.toBe(second.id)
    await h.library.updateAsset(oldest.id, { tags: oldest.tags })
  })

  it('reports facet counts and storage size', () => {
    const facets = h.library.facets()
    expect(facets.total).toBe(live().length)
    expect(facets.trashed).toBe(models.filter((m) => m.trashed).length)
    expect(facets.favourites).toBe(live().filter((m) => m.favourite).length)
    for (const category of CATEGORIES) {
      expect(facets.byCategory[category]).toBe(live().filter((m) => m.category === category).length)
    }
    expect(Object.keys(facets.byCategory).sort()).toEqual([...CATEGORIES].sort())
    const expectedBytes = h.db.get<{ n: number }>('SELECT SUM(bytes) AS n FROM files')?.n ?? 0
    expect(facets.bytes).toBe(expectedBytes)
    expect(facets.bytes).toBeGreaterThan(COUNT * 10)
  })

  it('finds assets by name, prompt, tag and slug', () => {
    const search = (text: string): Asset[] => h.library.query({ ...ALL, text, limit: 200 }).items
    const expectIds = (text: string, predicate: (m: Model) => boolean): void => {
      const expected = live()
        .filter(predicate)
        .map((m) => m.id)
        .sort()
      expect(expected.length).toBeGreaterThan(0)
      expect(ids(search(text)).sort()).toEqual(expected)
    }
    // three or more characters: trigram index
    expectIds('魔法水晶', (m) => m.name.includes('魔法水晶'))
    expectIds('水晶塔', (m) => m.name.includes('水晶塔'))
    expectIds('多边形', (m) => m.name.includes('多边形'))
    expectIds('手绘风格', (m) => m.prompt?.includes('手绘风格') === true)
    // shorter terms: substring search
    expectIds('宝箱', (m) => m.name.includes('宝箱'))
    expectIds('石头', (m) => m.name.includes('石头'))
    expectIds('场景', (m) => m.tags.includes('场景'))
    expectIds('塔', (m) => m.name.includes('塔'))
    // only the slug contains "prop43"
    expect(search('prop43').map((a) => [a.name, a.slug])).toEqual([['Prop 43', 'Prop43']])
    expectIds('PROP 43', (m) => matches(m, 'prop') && matches(m, '43'))
    expectIds('stylized game', (m) => m.prompt !== null)
    expectIds('宝箱 手绘风格', (m) => m.name.includes('宝箱') && m.prompt !== null)
    expectIds('set1 场景', (m) => m.tags.includes('set1') && m.tags.includes('场景'))
    const combined = h.library.query({ ...ALL, text: '宝箱', textured: true })
    expect(combined.total).toBe(live().filter((m) => m.name.includes('宝箱') && m.textured).length)
    expect(search('不存在的东西')).toEqual([])
    expect(h.library.query({ ...ALL, text: '   ' }).total).toBe(live().length)
    expect(search('"quoted" AND (x OR y) *')).toEqual([])
    expect(search('NEAR(a b)')).toEqual([])
    const trashedChinese = models.find((m) => m.trashed && m.name.includes('石头'))
    if (!trashedChinese) throw new Error('fixture has no trashed 石头')
    expect(ids(search('石头'))).not.toContain(trashedChinese.id)
    expect(ids(h.library.query({ ...ALL, text: '石头', trash: 'only' }).items)).toContain(trashedChinese.id)
  })

  it('updates the search index on rename, retag and delete', async () => {
    const version = await addVersion(h, { name: '旧名字雕像', tags: ['大理石'], prompt: '希腊风格的雕像' })
    const find = (text: string): string[] => ids(h.library.query({ ...ALL, text }).items)
    expect(find('旧名字')).toEqual([version.assetId])
    expect(find('大理石')).toEqual([version.assetId])

    await h.library.updateAsset(version.assetId, { name: '新名字雕像', tags: ['青铜'] })
    expect(find('旧名字')).toEqual([])
    expect(find('大理石')).toEqual([])
    expect(find('新名字')).toEqual([version.assetId])
    expect(find('青铜')).toEqual([version.assetId])
    expect(find('希腊风格')).toEqual([version.assetId])

    await h.library.deleteAssets([version.assetId], true)
    expect(find('新名字')).toEqual([])
    expect(h.db.get('SELECT 1 AS x FROM assets_fts WHERE asset_id = ?', version.assetId)).toBeUndefined()
  })
})
