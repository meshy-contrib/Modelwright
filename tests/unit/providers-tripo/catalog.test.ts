import { describe, expect, it } from 'vitest'
import { CLOUD_OPS } from '@shared/domain/provider'
import type { GenerateRequest } from '@shared/domain/provider'
import { createTripoProvider } from '@main/core/providers/model3d/tripo'

const provider = createTripoProvider()
const catalog = provider.catalog()

describe('tripo catalog', () => {
  it('lists the V3 regions with China first', () => {
    expect(catalog.id).toBe('tripo')
    expect(catalog.regions.map((r) => [r.id, r.baseUrl])).toEqual([
      ['cn', 'https://openapi.tripo3d.com/v3'],
      ['global', 'https://openapi.tripo3d.ai/v3']
    ])
    // API V2 is switched off
    expect(JSON.stringify(catalog)).not.toMatch(/v2\/openapi/)
  })

  it('lists dated model ids with one default', () => {
    expect(catalog.models.filter((m) => m.default).map((m) => m.id)).toEqual(['v3.1-20260211'])
    // H2.5 is retired at Tripo
    expect(catalog.models.map((m) => m.id).sort()).toEqual(['P1-20260311', 'P2-20260801', 'v3.0-20250812', 'v3.1-20260211', 'v3.5-20261108'])
    expect(catalog.opCaps.texture?.models.map((m) => m.id)).toEqual(['v3.0-20250812', 'v3.5-20260815'])
    expect(catalog.opCaps.segment?.models.map((m) => [m.id, m.default])).toEqual([['v2.0-20260430', true]])
  })

  it('carries the documented face limits', () => {
    const byId = Object.fromEntries(catalog.models.map((m) => [m.id, m]))
    expect(byId['v3.1-20260211']?.faces?.max).toBe(1_500_000)
    expect(byId['v3.1-20260211']?.facesDetailedMax).toBe(2_000_000)
    expect(byId['v3.1-20260211']?.facesQuad?.max).toBe(150_000)
    expect(byId['v3.1-20260211']?.facesLowPoly).toEqual({ min: 500, max: 20_000 })
    expect(byId['v3.1-20260211']?.facesLowPolyQuad).toEqual({ min: 500, max: 10_000 })
    expect(byId['v3.0-20250812']?.faces?.max).toBe(1_000_000)
    expect(byId['P1-20260311']?.faces).toEqual({ min: 50, max: 20_000 })
    expect(byId['P1-20260311']?.facesQuad).toBeNull()
    expect(byId['P2-20260801']?.faces).toEqual({ min: 48, max: 50_000 })
    expect(byId['P2-20260801']?.facesQuad).toEqual({ min: 48, max: 25_000 })
  })

  it('gates features per model', () => {
    const features = Object.fromEntries(catalog.models.map((m) => [m.id, m.features]))
    for (const forbidden of ['quad', 'low_poly', 'parts', 'geometry_detailed'] as const) {
      expect(features['P1-20260311']).not.toContain(forbidden)
    }
    expect(features['P2-20260801']).toContain('quad')
    expect(features['P2-20260801']).not.toContain('parts')
    expect(features['v3.1-20260211']).toEqual(expect.arrayContaining(['quad', 'low_poly', 'parts', 'geometry_detailed', 'texture_extreme']))
    // Tripo has no pose parameter
    for (const model of catalog.models) expect(model.features).not.toContain('pose')
  })

  it('has caps for every post op and no cancel', () => {
    expect([...catalog.ops].sort()).toEqual([...CLOUD_OPS].sort())
    for (const op of ['texture', 'remesh', 'rig', 'animate', 'convert', 'segment'] as const) {
      expect(catalog.opCaps[op], op).toBeDefined()
    }
    expect(catalog.cancel).toBe('none')
    expect(catalog.balance).toBe(true)
    expect(catalog.taskTimeoutSec).toBe(1800)
  })

  it('describes the limits of animate, convert and rig', () => {
    expect(catalog.opCaps.animate?.source).toMatchObject({ task: true, upload: false, url: false, taskOps: ['rig'] })
    expect(catalog.opCaps.convert?.source.taskOps).not.toContain('convert')
    expect(catalog.opCaps.convert?.source.taskOps).toEqual(expect.arrayContaining(['text_to_3d', 'rig', 'animate']))
    expect(catalog.opCaps.convert?.quadFormats).toEqual(['fbx'])
    expect(catalog.opCaps.convert?.riggedFormats).toEqual(['glb', 'fbx'])
    expect(catalog.opCaps.convert?.textureSizeMax).toBe(4096)
    expect(catalog.opCaps.rig?.autoDetect).toBe(true)
    // Tripo recommends v3.0 for humanoids, the server default is v1.0
    expect(catalog.opCaps.rig?.models.find((m) => m.default)?.id).toBe('v3.0-20260909')
    expect(catalog.opCaps.rig?.models.map((m) => m.id)).toEqual(['v3.0-20260909', 'v1.0-20240301', 'v2.5-20260210'])
  })

  it('ships the multiview rules, pools and credential modes', () => {
    expect(catalog.multiview).toMatchObject({ views: ['front', 'left', 'back', 'right'], required: ['front'], min: 2, max: 4 })
    expect(Object.fromEntries(catalog.pools.map((p) => [p.id, p.defaultLimit]))).toEqual({
      gen_h: 10,
      gen_p: 5,
      animation: 10,
      processing: 5,
      mesh: 10
    })
    expect(catalog.credentials).toEqual([
      // the two regions are two accounts, one key is enough
      expect.objectContaining({ id: 'api_key', slots: ['tripo'], keyPrefix: 'tsk_', ops: null, models: null, region: 'cn' }),
      expect.objectContaining({ id: 'api_key_global', slots: ['tripo_global'], keyPrefix: 'tsk_', ops: null, models: null, region: 'global' })
    ])
    expect(catalog.prompt).toEqual({ maxChars: 1024, negativeMaxChars: 255 })
    expect(catalog.image).toMatchObject({ maxBytes: 20 * 1024 * 1024, accept: ['png', 'jpeg', 'webp'] })
  })

  it('ships the animation presets of each rig model', () => {
    const presets = catalog.opCaps.animate?.presets ?? []
    const short = presets.filter((p) => p.rigModels?.includes('v2.5-20260210'))
    expect(presets.filter((p) => p.rigModels?.includes('v3.0-20260909')).map((p) => p.id)).toEqual(short.map((p) => p.id))
    const biped = presets.filter((p) => p.rigModels?.includes('v1.0-20240301'))
    expect(short).toHaveLength(16)
    expect(biped).toHaveLength(112)
    expect(new Set(presets.map((p) => p.id)).size).toBe(117)
    expect(biped.filter((p) => p.id.startsWith('preset:biped:'))).toHaveLength(101)
    expect(presets.find((p) => p.id === 'preset:idle')).toMatchObject({ rigModels: ['v1.0-20240301', 'v2.5-20260210', 'v3.0-20260909'], rigTypes: ['biped'] })
    expect(presets.find((p) => p.id === 'preset:quadruped:walk')).toMatchObject({ rigModels: ['v2.5-20260210', 'v3.0-20260909'], rigTypes: ['quadruped'] })
    expect(new Set(presets.map((p) => p.label.zh)).size).toBe(117)
    expect(new Set(presets.map((p) => p.label.en)).size).toBe(117)
    expect(catalog.opCaps.animate?.maxPerTask).toBe(5)
  })

  it('declares every extra with a usable spec', () => {
    for (const extra of catalog.extras) {
      expect(catalog.ops).toContain(extra.op)
      if (extra.type === 'enum') expect(extra.values?.length).toBeGreaterThan(0)
      else expect(extra.values).toBeNull()
    }
    expect(catalog.extras.some((e) => e.op === 'convert' && e.key === 'fbx_preset')).toBe(true)
    expect(catalog.extras.some((e) => e.op === 'text_to_3d' && e.key === 'image_seed')).toBe(true)
  })

  it('validates model defaults unchanged', () => {
    for (const model of catalog.models) {
      const request: GenerateRequest = { op: 'text_to_3d', provider: 'tripo', prompt: 'a wooden crate', negativePrompt: null, params: model.defaults }
      const result = provider.validate(request)
      expect(result.ok, model.id).toBe(true)
      expect(result.request, model.id).toBe(request)
      expect(result.issues.filter((i) => i.fix !== null), model.id).toEqual([])
    }
  })

  it('routes requests to the documented concurrency pools', () => {
    expect(catalog.pools.map((p) => p.id)).toEqual(expect.arrayContaining(['gen_h', 'gen_p', 'processing', 'mesh', 'animation']))
    const gen = (model: string): GenerateRequest => ({ op: 'text_to_3d', provider: 'tripo', prompt: 'x', negativePrompt: null, params: { ...catalog.models[0]!.defaults, model } })
    expect(provider.poolOf(gen('v3.1-20260211'))).toBe('gen_h')
    expect(provider.poolOf(gen('v2.5-20250123'))).toBe('gen_h')
    expect(provider.poolOf(gen('P1-20260311'))).toBe('gen_p')
    expect(provider.poolOf(gen('P2-20260801'))).toBe('gen_p')
    const source = { kind: 'previous' } as const
    expect(provider.poolOf({ op: 'texture', provider: 'tripo', source, prompt: { kind: 'original' }, model: null, pbr: true, textureQuality: 'standard', seed: null, partNames: null, extra: {} })).toBe('processing')
    expect(provider.poolOf({ op: 'remesh', provider: 'tripo', source, mode: 'retopology', targetFaces: null, topology: 'triangle', bakeTextures: true, extra: {} })).toBe('mesh')
    expect(provider.poolOf({ op: 'segment', provider: 'tripo', source, granularity: null, model: null, extra: {} })).toBe('mesh')
    expect(provider.poolOf({ op: 'rig', provider: 'tripo', source, rigType: 'auto', skeleton: 'mixamo', outFormat: 'fbx', heightMeters: null, model: null, extra: {} })).toBe('animation')
    expect(provider.poolOf({ op: 'animate', provider: 'tripo', source, animations: ['preset:idle'], outFormat: 'fbx', inPlace: true, withGeometry: true, extra: {} })).toBe('animation')
  })
})
