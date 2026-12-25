import { describe, expect, it } from 'vitest'
import { NO_POSTPROCESS_OVERRIDES } from '@shared/domain/postprocess'
import type { PresetInputMode, PresetSelection } from '@shared/domain/preset'
import type { Model3dProviderCatalog } from '@shared/domain/provider'
import { createPresetService } from '@main/core/presets'
import { fakeProvider, fakeRegistry, fakeSettingsStore, plainCatalog, selection, tripoLikeCatalog } from './fakes'

function serviceFor(catalog: Model3dProviderCatalog) {
  const service = createPresetService({ settings: fakeSettingsStore(), providers: fakeRegistry([fakeProvider(catalog)]) })
  const map = (preset: PresetSelection, input: PresetInputMode = { mode: 'image' }) => service.mapToProvider(preset, catalog.id, input, catalog)
  return { service, map }
}

describe('provider mapping', () => {
  it('announces a decimation only above the maximum of the budget', () => {
    const codes = (catalog: Model3dProviderCatalog, preset: PresetSelection): string[] => serviceFor(catalog).map(preset).mapping.notes.map((n) => n.code)
    const showcase = serviceFor(tripoLikeCatalog()).map(selection('prop_medium', 'showcase', 'realistic'))
    expect(showcase.mapping.params.targetFaces).toBe(showcase.resolved.tris.max)
    expect(showcase.mapping.notes.map((n) => n.code)).not.toContain('local_decimation')
    // the model starts at 3000 faces, the maximum is 1.5 × the target
    const plain = plainCatalog()
    const highDetail = { ...plain, models: plain.models.filter((m) => m.id === 'hy-3.1') }
    expect(codes(highDetail, selection('prop_medium', 'mobile_mid', 'realistic', { tris: 2500 }))).not.toContain('local_decimation')
    expect(codes(highDetail, selection('prop_medium', 'mobile_mid', 'realistic', { tris: 500 }))).toContain('local_decimation')
  })

  it('uses the Japanese names of models and services in Japanese notes', () => {
    const plain = plainCatalog()
    const label = { zh: '混元 3D', en: 'HY-3D (EN)', ja: 'HY-3D（日）' }
    const catalog = { ...plain, label, models: plain.models.map((m) => ({ ...m, label })) }
    const texts = serviceFor(catalog)
      .map(selection('character_humanoid', 'pc_console', 'realistic'))
      .mapping.notes.map((n) => n.message.ja)
    expect(texts.some((ja) => ja.includes('HY-3D（日）'))).toBe(true)
    expect(texts.some((ja) => ja.includes('HY-3D (EN)'))).toBe(false)
  })

  it('names missing views in every language', () => {
    const { map } = serviceFor(tripoLikeCatalog())
    const note = map(selection('prop_medium', 'pc_console', 'realistic'), { mode: 'multiview', views: ['left', 'back'] }).mapping.notes.find((n) => n.code === 'multiview_required_missing')
    expect(note?.message).toEqual({
      zh: '缺少必需的视图：正面视图。',
      en: 'Required views are missing: the front view.',
      ja: '必要なビューが不足しています：正面ビュー。'
    })
  })
})

describe('post-processing options', () => {
  it('derives the lowest texel density from the typed size', () => {
    const { service } = serviceFor(tripoLikeCatalog())
    const density = (preset: PresetSelection, sizeMeters: number | null): number | null =>
      service.postProcessOptions(service.resolve(preset), { ...NO_POSTPROCESS_OVERRIDES, sizeMeters }, 'House').limits.minTexelDensityPxPerM
    const typed = density(selection('building', 'pc_console', 'realistic'), 40)
    // half of 4096 px over 40 m
    expect(typed).toBe(51)
    expect(typed).toBe(density(selection('building', 'pc_console', 'realistic', { sizeMeters: 40 }), null))
  })
})
