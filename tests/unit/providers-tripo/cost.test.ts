import { describe, expect, it } from 'vitest'
import type { CloudRequest, ConvertRequest, GenerationParams } from '@shared/domain/provider'
import { chainRequest } from '@shared/domain/provider'
import { createTripoProvider } from '@main/core/providers/model3d/tripo'
import { params } from './helpers'

const provider = createTripoProvider()
const lib = { kind: 'library', imageId: 'img_00000000000000000001' } as const

function gen(op: 'text' | 'image' | 'multiview', p: Partial<GenerationParams>): CloudRequest {
  if (op === 'text') return { op: 'text_to_3d', provider: 'tripo', prompt: 'x', negativePrompt: null, params: params(p) }
  if (op === 'image') return { op: 'image_to_3d', provider: 'tripo', image: lib, params: params(p) }
  return { op: 'multiview_to_3d', provider: 'tripo', views: { front: lib, back: lib }, params: params(p) }
}

function convert(o: Partial<ConvertRequest> = {}): CloudRequest {
  return {
    op: 'convert',
    provider: 'tripo',
    source: { kind: 'previous' },
    format: 'glb',
    quad: false,
    targetFaces: null,
    textureSize: null,
    textureFormat: null,
    pivotToBottomCenter: false,
    flattenBottom: false,
    scaleFactor: 1,
    forwardAxis: null,
    withAnimation: true,
    animateInPlace: false,
    packUv: false,
    bake: true,
    extra: {},
    ...o
  }
}

const untextured = { texture: false, pbr: false }

describe('tripo estimateCost', () => {
  it('prices generation by model, input and texture tier', () => {
    const H = 'v3.1-20260211'
    const table: Array<['text' | 'image' | 'multiview', string, number[]]> = [
      // [untextured, standard, detailed, extreme]
      ['text', H, [10, 20, 30, 40]],
      ['image', H, [20, 30, 40, 50]],
      ['multiview', H, [20, 30, 40, 50]],
      ['text', 'v3.0-20250812', [10, 20, 30, 40]],
      ['text', 'P1-20260311', [30, 40, 50, 60]],
      ['image', 'P1-20260311', [40, 50, 60, 70]],
      ['multiview', 'P1-20260311', [40, 50, 60, 70]],
      ['text', 'P2-20260801', [100, 110, 120, 130]],
      ['image', 'P2-20260801', [100, 110, 120, 130]]
    ]
    for (const [op, model, [bare, standard, detailed, extreme]] of table) {
      const label = `${op} ${model}`
      expect(provider.estimateCost([gen(op, { model, ...untextured })]).amount, label).toBe(bare)
      expect(provider.estimateCost([gen(op, { model })]).amount, label).toBe(standard)
      expect(provider.estimateCost([gen(op, { model, textureQuality: 'detailed' })]).amount, label).toBe(detailed)
      expect(provider.estimateCost([gen(op, { model, textureQuality: 'extreme' })]).amount, label).toBe(extreme)
      expect(provider.estimateCost([gen(op, { model, textureQuality: 'fast' })]).amount, label).toBe(standard)
    }
  })

  it('adds the price of each geometry option', () => {
    expect(provider.estimateCost([gen('image', { geometryQuality: 'detailed' })]).amount).toBe(50)
    expect(provider.estimateCost([gen('image', { topology: 'quad' })]).amount).toBe(35)
    expect(provider.estimateCost([gen('image', { lowPoly: true })]).amount).toBe(40)
    expect(provider.estimateCost([gen('image', { parts: true, ...untextured })]).amount).toBe(40)
    const all = provider.estimateCost([gen('image', { geometryQuality: 'detailed', topology: 'quad', lowPoly: true, textureQuality: 'detailed' })])
    expect(all.amount).toBe(20 + 20 + 20 + 5 + 10)
    expect(all.lines.map((l) => l.amount)).toEqual([20, 20, 20, 5, 10])
    expect(all.lines.every((l) => l.op === 'image_to_3d' && l.min === l.amount && l.max === l.amount)).toBe(true)
  })

  it('prices the processing and animation ops', () => {
    const source = { kind: 'previous' } as const
    const texture = (q: 'fast' | 'standard' | 'detailed' | 'extreme'): CloudRequest => ({ op: 'texture', provider: 'tripo', source, prompt: { kind: 'original' }, model: null, pbr: true, textureQuality: q, seed: null, partNames: null, extra: {} })
    expect((['fast', 'standard', 'detailed', 'extreme'] as const).map((q) => provider.estimateCost([texture(q)]).amount)).toEqual([10, 10, 20, 30])
    expect(provider.estimateCost([{ op: 'remesh', provider: 'tripo', source, mode: 'retopology', targetFaces: 5000, topology: 'triangle', bakeTextures: true, extra: {} }]).amount).toBe(30)
    expect(provider.estimateCost([{ op: 'remesh', provider: 'tripo', source, mode: 'decimate', targetFaces: 5000, topology: 'triangle', bakeTextures: false, extra: {} }]).amount).toBe(10)
    expect(provider.estimateCost([{ op: 'segment', provider: 'tripo', source, granularity: null, model: null, extra: {} }]).amount).toBe(40)
    // the rig pre-check is free
    expect(provider.estimateCost([{ op: 'rig', provider: 'tripo', source, rigType: 'auto', skeleton: 'mixamo', outFormat: 'fbx', heightMeters: null, model: null, extra: {} }]).amount).toBe(25)
    const animate = (animations: string[]): CloudRequest => ({ op: 'animate', provider: 'tripo', source, animations, outFormat: 'fbx', inPlace: true, withGeometry: true, extra: {} })
    expect(provider.estimateCost([animate(['preset:idle'])]).amount).toBe(10)
    expect(provider.estimateCost([animate(['preset:idle', 'preset:walk', 'preset:run'])]).amount).toBe(30)
  })

  it('prices a conversion by its options', () => {
    const basic = provider.estimateCost([convert({ format: 'glb' })])
    expect([basic.amount, basic.min, basic.max]).toEqual([5, 5, 5])
    expect(provider.estimateCost([convert({ format: 'obj' })]).amount).toBe(5)

    for (const priced of [{ quad: true, format: 'fbx' as const }, { targetFaces: 8000 }, { flattenBottom: true }, { textureSize: 2048 }, { pivotToBottomCenter: true }, { scaleFactor: 2 }, { textureFormat: 'png' as const }]) {
      const e = provider.estimateCost([convert(priced)])
      expect([e.amount, e.min, e.max], JSON.stringify(priced)).toEqual([10, 10, 10])
    }
    // the documented defaults
    expect(provider.estimateCost([convert({ textureSize: 4096, textureFormat: 'jpeg' })]).max).toBe(5)

    for (const other of [{ format: 'fbx' as const }, { forwardAxis: '+y' as const }, { withAnimation: false }, { packUv: true }, { bake: false }, { animateInPlace: true }, { extra: { export_vertex_colors: true } }]) {
      const e = provider.estimateCost([convert(other)])
      expect([e.amount, e.min, e.max], JSON.stringify(other)).toEqual([10, 5, 10])
    }
  })

  it('sums a chain in credits without a money amount', () => {
    // v3.1 textured character + rig + three animations = 85
    const chain: CloudRequest[] = [
      gen('image', {}),
      chainRequest({ op: 'rig', rigType: 'auto', skeleton: 'mixamo', outFormat: 'fbx', heightMeters: null, model: null, extra: {} }, 'tripo'),
      chainRequest({ op: 'animate', animations: ['preset:idle', 'preset:walk', 'preset:run'], outFormat: 'fbx', inPlace: true, withGeometry: true, extra: {} }, 'tripo')
    ]
    const estimate = provider.estimateCost(chain)
    expect(estimate).toMatchObject({ provider: 'tripo', unit: 'credits', amount: 85, min: 85, max: 85, basis: 'list_price', money: null })
    expect(estimate.lines.reduce((sum, l) => sum + l.amount, 0)).toBe(estimate.amount)

    // HD-textured prop 40, FBX convert 10 with a priced option, 5–10 without
    const prop = provider.estimateCost([gen('image', { textureQuality: 'detailed' }), convert({ format: 'fbx', textureSize: 2048, pivotToBottomCenter: true })])
    expect([prop.amount, prop.min, prop.max]).toEqual([50, 50, 50])
    const plain = provider.estimateCost([gen('image', { textureQuality: 'detailed' }), convert({ format: 'fbx' })])
    expect([plain.amount, plain.min, plain.max]).toEqual([50, 45, 50])
  })

  it('prices an empty chain at zero', () => {
    expect(provider.estimateCost([])).toMatchObject({ amount: 0, min: 0, max: 0, lines: [] })
  })
})
