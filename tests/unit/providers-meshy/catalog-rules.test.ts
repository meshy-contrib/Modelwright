import { describe, expect, it } from 'vitest'
import { CLOUD_OPS } from '@shared/domain/provider'
import type {
  AnimateRequest,
  CloudRequest,
  ConvertRequest,
  ImageTo3dRequest,
  MultiviewTo3dRequest,
  RemeshRequest,
  RigRequest,
  TextTo3dRequest,
  TextureRequest,
  UpstreamFacts
} from '@shared/domain/provider'
import { createMeshyProvider } from '@main/core/providers/model3d/meshy'
import { meshyDefaults } from './helpers'

const meshy = createMeshyProvider()
const catalog = meshy.catalog()

const text = (patch: Partial<TextTo3dRequest> = {}, params: Partial<TextTo3dRequest['params']> = {}): TextTo3dRequest => ({
  op: 'text_to_3d',
  provider: 'meshy',
  prompt: 'a weathered bronze lantern, game prop',
  negativePrompt: null,
  params: { ...meshyDefaults(), ...params },
  ...patch
})
const image = (params: Partial<ImageTo3dRequest['params']> = {}, model = 'meshy-7.1'): ImageTo3dRequest => ({
  op: 'image_to_3d',
  provider: 'meshy',
  image: { kind: 'library', imageId: 'img_0000000000000000000a' },
  params: { ...meshyDefaults(model), ...params }
})
const codes = (issues: Array<{ code: string }>): string[] => issues.map((i) => i.code)
const TEXTURED: UpstreamFacts = { op: 'image_to_3d', model: 'meshy-7.1', textured: true, rigged: false, animated: false, quad: false }

describe('meshy catalog', () => {
  it('has one default model and caps for each post op', () => {
    expect(catalog.id).toBe('meshy')
    expect(catalog.models.filter((m) => m.default)).toHaveLength(1)
    for (const op of CLOUD_OPS) {
      const isPostOp = !op.endsWith('_to_3d')
      if (isPostOp) expect(Object.hasOwn(catalog.opCaps, op), op).toBe(catalog.ops.includes(op))
    }
    expect(catalog.credentials).toEqual([expect.objectContaining({ slots: ['meshy'], keyPrefix: 'msy_', ops: null, models: null })])
    expect(catalog.cancel).toBe('pending_only')
    expect(catalog.balance).toBe(true)
  })

  it('lists current model ids without aliases', () => {
    // `latest` is an alias, meshy-5 is retired, meshy-7 deprecated
    expect(catalog.models.map((m) => m.id)).toEqual(['meshy-7.5', 'meshy-7.1', 'meshy-6', 'meshy-6-lite', 'meshy-t2.5', 'meshy-t2'])
  })

  it('validates model defaults unchanged', () => {
    for (const model of catalog.models) {
      const request = text({}, model.defaults)
      const result = meshy.validate(request)
      expect(result.issues, model.id).toEqual([])
      expect(result.request).toEqual(request)
      expect(result.ok).toBe(true)
    }
  })

  it('puts generation and conversion in the same queue', () => {
    expect(catalog.pools.map((p) => p.id)).toEqual(['meshy.queue'])
    expect(meshy.poolOf(text())).toBe('meshy.queue')
    expect(meshy.poolOf({ op: 'convert', provider: 'meshy', source: { kind: 'previous' }, format: 'fbx', quad: false, targetFaces: null, textureSize: null, textureFormat: null, pivotToBottomCenter: false, flattenBottom: false, scaleFactor: 1, forwardAxis: null, withAnimation: false, animateInPlace: false, packUv: false, bake: false, extra: {} })).toBe('meshy.queue')
  })
})

describe('meshy generation rules', () => {
  it('truncates an over-long prompt with a warning', () => {
    const long = 'x'.repeat(801)
    const result = meshy.validate(text({ prompt: long }))
    expect(result.request.prompt).toHaveLength(800)
    expect(result.issues).toEqual([expect.objectContaining({ code: 'prompt_too_long', severity: 'warn', path: 'prompt', fix: { from: long, to: 'x'.repeat(800) } })])
    expect(result.ok).toBe(true)
  })

  it('counts characters, not UTF-16 units', () => {
    // 800 astral characters = 1600 UTF-16 units
    const result = meshy.validate(text({ prompt: '𠀀'.repeat(800) }))
    expect(result.issues).toEqual([])
  })

  it('blocks an empty prompt', () => {
    const result = meshy.validate(text({ prompt: '   ' }))
    expect(result.ok).toBe(false)
    expect(codes(result.issues)).toEqual(['prompt_empty'])
  })

  it('clamps the face target to the model range', () => {
    const high = meshy.validate(image({ targetFaces: 2_000_000 }))
    expect(high.request.params.targetFaces).toBe(300_000)
    expect(high.issues[0]).toMatchObject({ code: 'faces_out_of_range', path: 'params.targetFaces', fix: { from: 2_000_000, to: 300_000 } })

    const low = meshy.validate(image({ targetFaces: 20 }))
    expect(low.request.params.targetFaces).toBe(100)

    const smart = meshy.validate(image({ targetFaces: 40_000 }, 'meshy-t2'))
    expect(smart.request.params.targetFaces).toBe(15_000)
  })

  it('pairs low-poly with the Smart Topology models', () => {
    const viaFlag = meshy.validate(image({ lowPoly: true }))
    // Meshy's default for Smart Topology
    expect(viaFlag.request.params.model).toBe('meshy-t2.5')
    expect(codes(viaFlag.issues)).toContain('low_poly_needs_smart_topology')

    const viaModel = meshy.validate(image({ lowPoly: false }, 'meshy-t2'))
    expect(viaModel.request.params.lowPoly).toBe(true)
    expect(viaModel.issues).toEqual([expect.objectContaining({ code: 'smart_topology_is_low_poly', severity: 'info' })])

    const quad = meshy.validate(image({ topology: 'quad' }, 'meshy-t2'))
    expect(quad.request.params.topology).toBe('triangle')
    expect(codes(quad.issues)).toContain('quad_unsupported_smart_topology')
  })

  it('notes that quads come as FBX', () => {
    expect(codes(meshy.validate(image({ topology: 'quad' })).issues)).toEqual(['quad_outputs_fbx'])
  })

  it('has no Smart Topology for multi-image', () => {
    const base: MultiviewTo3dRequest = {
      op: 'multiview_to_3d',
      provider: 'meshy',
      views: { front: { kind: 'library', imageId: 'img_0000000000000000000a' }, back: { kind: 'library', imageId: 'img_0000000000000000000b' } },
      params: meshyDefaults()
    }
    const flagged = meshy.validate({ ...base, params: { ...base.params, lowPoly: true } })
    expect(flagged.request.params.lowPoly).toBe(false)
    expect(flagged.request.params.model).toBe('meshy-7.1')
    expect(codes(flagged.issues)).toEqual(['low_poly_unavailable'])

    const t2 = meshy.validate({ ...base, params: meshyDefaults('meshy-t2') })
    expect(t2.ok).toBe(false)
    expect(codes(t2.issues)).toContain('model_op_unsupported')
  })

  it('checks the view count and warns without a front view', () => {
    const lib = (n: number) => ({ kind: 'library' as const, imageId: `img_000000000000000000${String(n).padStart(2, '0')}` as const })
    const make = (views: MultiviewTo3dRequest['views']): MultiviewTo3dRequest => ({ op: 'multiview_to_3d', provider: 'meshy', views, params: meshyDefaults() })
    expect(meshy.validate(make({})).ok).toBe(false)
    expect(codes(meshy.validate(make({ front: lib(1), left: lib(2), back: lib(3), right: lib(4), top: lib(5) })).issues)).toEqual(['views_too_many'])
    const noFront = meshy.validate(make({ left: lib(2), back: lib(3) }))
    expect(noFront.ok).toBe(true)
    expect(noFront.issues).toEqual([expect.objectContaining({ code: 'front_view_missing', severity: 'warn', fix: null })])
  })

  it('resets options the model does not support', () => {
    const result = meshy.validate(image({ textureQuality: 'extreme', geometryQuality: 'detailed', delight: true, enhanceInput: false }, 'meshy-6-lite'))
    expect(result.request.params).toMatchObject({ textureQuality: 'standard', geometryQuality: 'standard', delight: null, enhanceInput: null })
    expect(codes(result.issues).sort()).toEqual(['delight_unsupported', 'enhance_input_unsupported', 'geometry_detailed_unavailable', 'texture_tier_unavailable'])
    expect(result.issues.every((i) => i.severity === 'warn' && i.fix !== null)).toBe(true)
    // names from the model list, no ids
    expect(result.issues.some((i) => /meshy-\d/.test(i.message.zh + i.message.en + i.message.ja))).toBe(false)
  })

  it('drops parameters Meshy does not have', () => {
    const result = meshy.validate(text({ negativePrompt: 'blurry' }, { parts: true, textureSeed: 7 }))
    expect(result.request.negativePrompt).toBeNull()
    expect(result.request.params).toMatchObject({ parts: false, textureSeed: null })
    expect(codes(result.issues).sort()).toEqual(['negative_prompt_unsupported', 'parts_unsupported', 'texture_seed_unsupported'])
    expect(result.ok).toBe(true)

    const img = meshy.validate(image({ seed: 42 }))
    expect(img.request.params.seed).toBeNull()
    expect(codes(img.issues)).toEqual(['seed_text_only'])
    expect(meshy.validate(text({}, { seed: 42 })).issues).toEqual([])
  })

  it('turns textures on for PBR and maps fast to standard', () => {
    const result = meshy.validate(image({ texture: false, pbr: true, textureQuality: 'fast' }))
    expect(result.request.params).toMatchObject({ texture: true, pbr: true, textureQuality: 'standard' })
    expect(result.issues.map((i) => [i.code, i.severity])).toEqual([
      ['pbr_implies_texture', 'info'],
      ['texture_fast_unavailable', 'info']
    ])
  })

  it('removes duplicate and unsupported extra formats', () => {
    const result = meshy.validate(image({ alsoFormats: ['fbx', 'glb', 'fbx', 'ply', 'usdz'] }))
    expect(result.request.params.alsoFormats).toEqual(['fbx', 'usdz'])
    expect(result.issues[0]).toMatchObject({ code: 'also_formats_unsupported', severity: 'warn' })
  })

  it('warns about unknown extras and blocks invalid ones', () => {
    const unknown = meshy.validate(image({ extra: { texture_prompt: 'rusty' } }))
    expect(unknown.ok).toBe(true)
    expect(unknown.issues).toEqual([expect.objectContaining({ code: 'extra_unknown', severity: 'warn', path: 'params.extra.texture_prompt' })])

    const duplicate = meshy.validate(image({ extra: { target_polycount: 5000 } }))
    expect(duplicate.ok).toBe(false)
    expect(duplicate.issues[0]).toMatchObject({ code: 'extra_duplicates_field', severity: 'block' })

    expect(meshy.validate(image({ extra: { decimation_mode: 9 } })).ok).toBe(false)
    expect(meshy.validate(image({ extra: { decimation_mode: 2, moderation: true, origin_at: 'center' } })).issues).toEqual([])
    // ultra 4K: meshy-7.1 only, no multi-image
    expect(meshy.validate(image({ extra: { geometry_resolution: '4k' } })).issues).toEqual([])
    expect(codes(meshy.validate(image({ extra: { geometry_resolution: '4k' } }, 'meshy-6')).issues)).toEqual(['geometry_resolution_needs_meshy_7_1'])
  })

  it('blocks an unknown model', () => {
    expect(codes(meshy.validate(image({ model: 'latest' })).issues)).toEqual(['model_unknown'])
  })
})

describe('meshy post-op rules', () => {
  const texture = (patch: Partial<TextureRequest> = {}): TextureRequest => ({
    op: 'texture',
    provider: 'meshy',
    source: { kind: 'previous' },
    prompt: { kind: 'text', text: 'mossy stone', styleImage: null },
    model: null,
    pbr: true,
    textureQuality: 'standard',
    seed: null,
    partNames: null,
    extra: {},
    ...patch
  })
  const remesh = (patch: Partial<RemeshRequest> = {}): RemeshRequest => ({ op: 'remesh', provider: 'meshy', source: { kind: 'previous' }, mode: 'decimate', targetFaces: 8000, topology: 'triangle', bakeTextures: true, extra: {}, ...patch })
  const rig = (patch: Partial<RigRequest> = {}): RigRequest => ({ op: 'rig', provider: 'meshy', source: { kind: 'previous' }, rigType: 'biped', skeleton: 'provider', outFormat: 'fbx', heightMeters: 1.8, model: null, extra: {}, ...patch })
  const animate = (patch: Partial<AnimateRequest> = {}): AnimateRequest => ({ op: 'animate', provider: 'meshy', source: { kind: 'previous' }, animations: ['30', '92'], outFormat: 'fbx', inPlace: false, withGeometry: true, extra: {}, ...patch })
  const convert = (patch: Partial<ConvertRequest> = {}): ConvertRequest => ({
    op: 'convert',
    provider: 'meshy',
    source: { kind: 'previous' },
    format: 'fbx',
    quad: false,
    targetFaces: null,
    textureSize: null,
    textureFormat: null,
    pivotToBottomCenter: false,
    flattenBottom: false,
    scaleFactor: 1,
    forwardAxis: null,
    withAnimation: false,
    animateInPlace: false,
    packUv: false,
    bake: false,
    extra: {},
    ...patch
  })

  it('corrects the style source and model of a texture request', () => {
    expect(meshy.validate(texture()).issues).toEqual([])
    const styled = meshy.validate(texture({ prompt: { kind: 'text', text: 'mossy stone', styleImage: { kind: 'library', imageId: 'img_0000000000000000000a' } } }))
    expect(styled.request.prompt).toEqual({ kind: 'text', text: 'mossy stone', styleImage: null })
    expect(codes(styled.issues)).toEqual(['style_image_unsupported'])

    const multi = meshy.validate(texture({ prompt: { kind: 'multiview', views: { front: { kind: 'library', imageId: 'img_0000000000000000000a' } } } }))
    expect(multi.request.model).toBe('meshy-7')
    expect(multi.issues).toEqual([expect.objectContaining({ code: 'multiview_texture_needs_meshy_7', severity: 'info' })])

    expect(meshy.validate(texture({ prompt: { kind: 'original' } })).ok).toBe(false)
    const lite = meshy.validate(texture({ model: 'meshy-6-lite', textureQuality: 'extreme', seed: 3, partNames: ['head'] }))
    expect(lite.request).toMatchObject({ textureQuality: 'standard', seed: null, partNames: null })
  })

  it('remeshes in one mode with clamped faces and textures kept', () => {
    const result = meshy.validate(remesh({ mode: 'retopology', targetFaces: 500_000, bakeTextures: false }))
    expect(result.request).toMatchObject({ mode: 'decimate', targetFaces: 300_000, bakeTextures: true })
    expect(codes(result.issues)).toEqual(['remesh_mode_single', 'faces_out_of_range', 'remesh_keeps_textures'])
    expect(meshy.validate(remesh({ targetFaces: null })).issues).toEqual([])
    expect(meshy.validate(remesh({ bakeTextures: false }), { ...TEXTURED, textured: false }).issues).toEqual([])
  })

  it('rigs textured humanoids with provider bone names', () => {
    expect(meshy.validate(rig(), TEXTURED).issues).toEqual([])
    const fixed = meshy.validate(rig({ rigType: 'auto', skeleton: 'mixamo', model: 'v2' }), TEXTURED)
    expect(fixed.request).toMatchObject({ rigType: 'biped', skeleton: 'provider', model: null })
    expect(fixed.ok).toBe(true)
    expect(meshy.validate(rig({ rigType: 'serpentine' }), TEXTURED).ok).toBe(false)
    // the docs name humanoids only, `quadruped` appears in the schema alone
    expect(catalog.opCaps.rig?.rigTypes).toEqual(['biped'])
    expect(meshy.validate(rig({ rigType: 'quadruped' }), TEXTURED).ok).toBe(false)
    const viaExtra = meshy.validate(rig({ extra: { animation_type: 'quadruped' } }), TEXTURED)
    expect(viaExtra.ok).toBe(true)
    expect(viaExtra.issues).toEqual([expect.objectContaining({ code: 'extra_unknown', severity: 'warn' })])
    expect(meshy.validate(rig(), { ...TEXTURED, textured: false }).ok).toBe(false)
    expect(meshy.validate(rig()).ok).toBe(true)
  })

  it('animates a rig task with one to ten library ids', () => {
    expect(meshy.validate(animate()).issues).toEqual([])
    expect(meshy.validate(animate({ animations: [] })).ok).toBe(false)
    expect(meshy.validate(animate({ animations: ['preset:walk'] })).ok).toBe(false)
    expect(meshy.validate(animate({ animations: Array.from({ length: 11 }, (_, i) => String(i)) })).ok).toBe(false)
    const fixed = meshy.validate(animate({ animations: ['30', '30', '92'], inPlace: true, withGeometry: false }))
    expect(fixed.request).toMatchObject({ animations: ['30', '92'], inPlace: false, withGeometry: true })
    expect(meshy.validate(animate(), TEXTURED).ok).toBe(false)
    expect(meshy.validate(animate(), { ...TEXTURED, op: 'rig', rigged: true }).ok).toBe(true)
  })

  it('limits convert to supported formats and options', () => {
    expect(meshy.validate(convert()).issues).toEqual([])
    expect(meshy.validate(convert({ format: 'ply' })).ok).toBe(false)
    expect(codes(meshy.validate(convert({ format: 'glb', quad: true })).issues)).toEqual(['convert_quad_format'])
    const result = meshy.validate(convert({ textureSize: 2048, textureFormat: 'png', pivotToBottomCenter: true, scaleFactor: 2, forwardAxis: '-y', bake: true, packUv: true }))
    expect(result.request).toMatchObject({ textureSize: null, textureFormat: null, pivotToBottomCenter: false, scaleFactor: 1, forwardAxis: null, bake: false, packUv: false })
    expect(result.issues).toHaveLength(7)
    expect(result.issues.every((i) => i.code === 'convert_option_unsupported' && i.severity === 'warn')).toBe(true)
    expect(meshy.validate(convert(), { ...TEXTURED, rigged: true }).ok).toBe(false)
  })

  it('has no segmentation', () => {
    const result = meshy.validate({ op: 'segment', provider: 'meshy', source: { kind: 'previous' }, granularity: null, model: null, extra: {} })
    expect(result.ok).toBe(false)
  })

  it('is idempotent and leaves its input unchanged', () => {
    const samples: CloudRequest[] = [
      text({ prompt: 'y'.repeat(900), negativePrompt: 'no' }, { lowPoly: true, topology: 'quad', targetFaces: 99_999, parts: true, textureQuality: 'fast', alsoFormats: ['glb', 'ply'] }),
      image({ pbr: true, texture: false, seed: 5, delight: true, geometryQuality: 'detailed' }, 'meshy-6-lite'),
      texture({ prompt: { kind: 'multiview', views: { front: { kind: 'library', imageId: 'img_0000000000000000000a' } } }, textureQuality: 'fast', seed: 1 }),
      remesh({ mode: 'retopology', targetFaces: 1, bakeTextures: false }),
      rig({ rigType: 'auto', skeleton: 'mixamo', heightMeters: 0 }),
      animate({ animations: ['1', '1'], inPlace: true, withGeometry: false }),
      convert({ textureSize: 1024, bake: true, targetFaces: 10 })
    ]
    for (const sample of samples) {
      const frozen = structuredClone(sample)
      const first = meshy.validate(sample)
      expect(sample, 'input untouched').toEqual(frozen)
      const second = meshy.validate(first.request)
      expect(second.request, sample.op).toEqual(first.request)
      expect(second.issues.filter((i) => i.fix !== null), sample.op).toEqual([])
    }
  })
})

describe('meshy estimateCost', () => {
  const amount = (...requests: CloudRequest[]): number => meshy.estimateCost(requests).amount

  it('prices generation per model and texture tier', () => {
    expect(amount(image())).toBe(30)
    expect(amount(image({ textureQuality: 'extreme' }))).toBe(35)
    expect(amount(image({ texture: false, pbr: false }))).toBe(20)
    expect(amount(image({}, 'meshy-6-lite'))).toBe(15)
    expect(amount(image({ texture: false, pbr: false }, 'meshy-6-lite'))).toBe(5)
    expect(amount(image({ textureQuality: 'extreme' }, 'meshy-t2'))).toBe(20)
    expect(amount(image({ geometryQuality: 'detailed' }))).toBe(35)
    expect(amount(image({ extra: { geometry_resolution: '4k' } }))).toBe(35)
  })

  it('prices text-to-3D as preview plus refine', () => {
    const estimate = meshy.estimateCost([text()])
    expect(estimate.lines.map((l) => l.amount)).toEqual([20, 10])
    expect(estimate.lines[0]!.label.en).toBe('Text-to-3D preview (geometry, Meshy 7.1)')
    expect(estimate).toMatchObject({ provider: 'meshy', unit: 'credits', amount: 30, min: 30, max: 30, money: null, basis: 'list_price' })
    expect(amount(text({}, { texture: false, pbr: false }))).toBe(20)
    expect(amount(text({}, { textureQuality: 'extreme' }))).toBe(35)
    expect(amount(text({}, meshyDefaults('meshy-t2')))).toBe(15)
  })

  it('prices a chain of post ops', () => {
    const chain: CloudRequest[] = [
      image(),
      { op: 'remesh', provider: 'meshy', source: { kind: 'previous' }, mode: 'decimate', targetFaces: 8000, topology: 'triangle', bakeTextures: true, extra: {} },
      { op: 'rig', provider: 'meshy', source: { kind: 'previous' }, rigType: 'biped', skeleton: 'provider', outFormat: 'fbx', heightMeters: null, model: null, extra: {} },
      { op: 'animate', provider: 'meshy', source: { kind: 'previous' }, animations: ['30', '92', '4'], outFormat: 'fbx', inPlace: false, withGeometry: true, extra: {} }
    ]
    // 30 + 5 + 5 + 3 × 3
    expect(amount(...chain)).toBe(49)
  })

  it('marks a request with an unknown model as unpriced', () => {
    const unknown = meshy.estimateCost([image({ model: 'meshy-99' })])
    expect(unknown).toMatchObject({ amount: 0, basis: 'unknown', lines: [] })
    expect(meshy.estimateCost([image(), image({ model: 'meshy-99' })]).basis).toBe('partial')
  })
})

describe('meshy T2.5 and motions', () => {
  it('clamps faces to 30,000 on T2.5 and 15,000 on T2', () => {
    const t25 = catalog.models.find((m) => m.id === 'meshy-t2.5')
    const t2 = catalog.models.find((m) => m.id === 'meshy-t2')
    expect(t25).toMatchObject({ faces: { min: 100, max: 30000 }, facesLowPoly: { min: 100, max: 30000 }, ops: ['text_to_3d', 'image_to_3d'] })
    expect(t2).toMatchObject({ faces: { min: 100, max: 15000 }, facesLowPoly: { min: 100, max: 15000 } })
    const high = meshy.validate(image({ targetFaces: 30000 }, 'meshy-t2.5'))
    expect(high.request.params.targetFaces).toBe(30000)
    expect(codes(high.issues)).not.toContain('faces_out_of_range')
    const clamped = meshy.validate(image({ targetFaces: 30000 }, 'meshy-t2'))
    expect(clamped.request.params.targetFaces).toBe(15000)
    expect(codes(clamped.issues)).toContain('faces_out_of_range')
    const over = meshy.validate(image({ targetFaces: 50000 }, 'meshy-t2.5'))
    expect(over.request.params.targetFaces).toBe(30000)
  })

  it('normalises the prompt and duration of a text motion', () => {
    const rig: UpstreamFacts = { op: 'rig', model: null, textured: true, rigged: true, animated: false, quad: false, rigType: 'biped' }
    const base = { op: 'animate', provider: 'meshy', source: { kind: 'previous' }, outFormat: 'glb', inPlace: false, withGeometry: true, extra: {} } as const
    const ok = meshy.validate({ ...base, animations: ['motion:text'], textMotion: { prompt: 'a person waves with the right hand', durationSec: 4 } }, rig)
    expect(ok.issues).toEqual([])
    const fixed = meshy.validate({ ...base, animations: ['30'], textMotion: { prompt: '  wave  ', durationSec: 3.3 } }, rig)
    expect(fixed.ok).toBe(true)
    expect(fixed.request.animations).toEqual(['motion:text'])
    expect(fixed.request.textMotion).toEqual({ prompt: 'wave', durationSec: 3.5 })
    expect(codes(fixed.issues)).toEqual(expect.arrayContaining(['text_motion_preset', 'motion_prompt_trimmed', 'motion_duration_out_of_range']))
    const long = meshy.validate({ ...base, animations: ['motion:text'], textMotion: { prompt: '👋'.repeat(401), durationSec: 4 } }, rig)
    expect(long.request.textMotion?.prompt).toBe('👋'.repeat(400))
    const defaulted = meshy.validate({ ...base, animations: ['motion:text'], textMotion: { prompt: 'wave', durationSec: null } }, rig)
    expect(defaulted.request.textMotion?.durationSec).toBe(4)
    expect(meshy.validate({ ...base, animations: ['motion:text'], textMotion: { prompt: '   ', durationSec: 4 } }, rig).ok).toBe(false)
    expect(meshy.validate({ ...base, animations: ['motion:text'], textMotion: { prompt: 'wave', durationSec: 4 } }, { ...rig, rigType: 'quadruped' }).ok).toBe(false)
    expect(meshy.validate({ ...base, animations: ['30'], extra: { motion_task_id: 'x' } }, rig).ok).toBe(false)
    const cost = meshy.estimateCost([{ ...base, animations: ['motion:text'], textMotion: { prompt: 'wave', durationSec: 4 } }])
    expect(cost.amount).toBe(13)
    expect(cost.lines.map((l) => l.amount)).toEqual([10, 3])
    expect(catalog.opCaps.animate?.textMotion).toMatchObject({ promptMaxChars: 400, duration: { min: 2, max: 10, step: 0.5, default: 4 } })
  })

  it('flags the deprecated texture_image_url on a rig', () => {
    const rig = { op: 'rig', provider: 'meshy', source: { kind: 'previous' }, rigType: 'biped', skeleton: 'provider', outFormat: 'glb', heightMeters: null, model: null } as const
    expect(codes(meshy.validate({ ...rig, extra: { texture_image_url: 'https://x/t.png' } }, TEXTURED).issues)).toContain('rig_texture_image_deprecated')
    expect(meshy.validate({ ...rig, extra: {} }, TEXTURED).ok).toBe(true)
    expect(catalog.opCaps.rig?.maxFaces).toBe(320000)
  })
})
