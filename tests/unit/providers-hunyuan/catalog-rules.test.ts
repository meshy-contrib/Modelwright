import { describe, expect, it } from 'vitest'
import { CLOUD_OPS } from '@shared/domain/provider'
import type { AnimateRequest, CloudRequest, ConvertRequest, GenerationParams, ImageTo3dRequest, MultiviewTo3dRequest, RemeshRequest, RigRequest, TextTo3dRequest, TextureRequest } from '@shared/domain/provider'
import { createHunyuanProvider } from '@main/core/providers/model3d/hunyuan'
import { HUNYUAN_ANIMATION_PRESETS, TEXT_MOTION_PRESET, motionTypeOf } from '@main/core/providers/model3d/hunyuan/motions'
import { classifyError } from '@main/core/providers/model3d/hunyuan/transport'

const hunyuan = createHunyuanProvider()
const catalog = hunyuan.catalog()

function defaults(model = 'hy-3d-3.1'): GenerationParams {
  const descriptor = catalog.models.find((m) => m.id === model)
  if (descriptor === undefined) throw new Error(`no model ${model}`)
  return structuredClone(descriptor.defaults)
}
const lib = (n: number) => ({ kind: 'library' as const, imageId: `img_000000000000000000${String(n).padStart(2, '0')}` as const })
const text = (patch: Partial<TextTo3dRequest> = {}, params: Partial<GenerationParams> = {}, model = 'hy-3d-3.1'): TextTo3dRequest => ({
  op: 'text_to_3d',
  provider: 'hunyuan',
  prompt: '一只戴着围巾的柴犬，游戏道具风格',
  negativePrompt: null,
  params: { ...defaults(model), ...params },
  ...patch
})
const image = (params: Partial<GenerationParams> = {}, model = 'hy-3d-3.1'): ImageTo3dRequest => ({ op: 'image_to_3d', provider: 'hunyuan', image: lib(1), params: { ...defaults(model), ...params } })
const multiview = (views: MultiviewTo3dRequest['views'], params: Partial<GenerationParams> = {}, model = 'hy-3d-3.1'): MultiviewTo3dRequest => ({ op: 'multiview_to_3d', provider: 'hunyuan', views, params: { ...defaults(model), ...params } })
const codes = (issues: Array<{ code: string }>): string[] => issues.map((i) => i.code)

const RIG_UPSTREAM = { op: 'rig', model: null, textured: true, rigged: true, animated: false, quad: false, rigType: 'biped', skeleton: 'provider' } as const

/** Without the deformation note that every 混元 rig and motion carries. */
const own = (issue: { code: string }): boolean => issue.code !== 'rig_deformation_limited'

describe('hunyuan errors', () => {
  it('reads a plain 401 or 403 as a rejected key', () => {
    expect(classifyError(null, null, 401)).toMatchObject({ kind: 'auth', retryable: false })
    expect(classifyError(null, 'Forbidden', 403)).toMatchObject({ kind: 'auth', retryable: false })
    expect(classifyError('403004', null, 403).kind).toBe('insufficient_credits')
    expect(classifyError(null, 'content audit failed: 违规', 403).kind).toBe('content_policy')
  })
})

describe('hunyuan catalog', () => {
  it('has one TokenHub credential and two regions', () => {
    expect(catalog.credentials).toEqual([expect.objectContaining({ id: 'tokenhub', slots: ['hunyuan'], keyPrefix: 'sk-', ops: null, models: null })])
    expect(catalog.regions.map((r) => [r.id, r.baseUrl])).toEqual([
      ['cn', 'https://tokenhub.tencentmaas.com/v1'],
      ['global', 'https://tokenhub-intl.tencentmaas.com/v1']
    ])
    expect(catalog.regions[0]).toMatchObject({ mainlandChina: 'direct', console: 'https://console.cloud.tencent.com/tokenhub/apikey' })
    expect(catalog.homepage).toBe('https://console.cloud.tencent.com/tokenhub/apikey')
    expect(catalog.ops).toEqual(['text_to_3d', 'image_to_3d', 'multiview_to_3d', 'texture', 'remesh', 'rig', 'animate', 'convert'])
  })

  it('has consistent models, limits and capabilities', () => {
    expect(catalog.models.map((m) => m.id)).toEqual(['hy-3d-3.1', 'hy-3d-3.6', 'hy-3d-3.0', 'hy-3d-express'])
    expect(catalog.models.filter((m) => m.default).map((m) => m.id)).toEqual(['hy-3d-3.1'])
    for (const op of CLOUD_OPS) {
      if (!op.endsWith('_to_3d')) expect(Object.hasOwn(catalog.opCaps, op), op).toBe(catalog.ops.includes(op))
    }
    expect(catalog).toMatchObject({ cancel: 'none', balance: false, resultUrlTtlSec: 86_400, pollIntervalMs: 6000 })
    // 1 积分 = ¥0.12 post-paid on the China site (/1823/130055)
    expect(catalog.pricing).toMatchObject({ unit: 'credits', unitLabel: { zh: '积分', en: 'credits' }, money: null, moneyByRegion: { cn: { currency: 'CNY', perUnit: 0.12 } } })
    // 6 MB of file = 8 MB of base64, for the main image and for all views together
    expect(catalog.image).toMatchObject({ minSide: 128, maxSide: 5000, maxBytes: 6 * 1024 * 1024, maxBase64Bytes: 8 * 1024 * 1024 })
    expect(catalog.multiview).toMatchObject({ required: ['front'], min: 2, accept: ['png', 'jpeg'], maxTotalBytes: 6 * 1024 * 1024, maxTotalBase64Bytes: 8 * 1024 * 1024, modelViews: { 'hy-3d-3.1': ['top', 'bottom', 'left_front', 'right_front'] } })
    // no upload endpoint: post ops chain from a task or take a URL
    for (const caps of [catalog.opCaps.texture, catalog.opCaps.remesh, catalog.opCaps.rig, catalog.opCaps.convert]) {
      expect(caps?.source).toMatchObject({ task: true, upload: false, url: true })
    }
    expect(catalog.opCaps.animate?.source).toMatchObject({ task: true, upload: false, url: false, taskOps: ['rig'] })
    expect(catalog.opCaps.rig).toMatchObject({ outFormats: ['fbx'], skeletons: ['provider'], autoDetect: true })
    expect(catalog.opCaps.convert).toMatchObject({ formats: ['stl', 'usdz', 'fbx', 'glb', 'obj'], riggedFormats: ['fbx', 'glb'] })
    expect(catalog.opCaps.texture).toMatchObject({ promptModes: ['image', 'multiview'], models: [], pbr: true })
  })

  it('lists 48 preset motions and the text motion', () => {
    expect(HUNYUAN_ANIMATION_PRESETS).toHaveLength(49)
    expect(catalog.opCaps.animate).toMatchObject({ presetSource: 'catalog', maxPerTask: 1, outFormats: ['fbx'], inPlace: false })
    expect(catalog.opCaps.animate?.presets).toEqual(HUNYUAN_ANIMATION_PRESETS)
    expect(HUNYUAN_ANIMATION_PRESETS[0]?.id).toBe(TEXT_MOTION_PRESET)
    const ids = HUNYUAN_ANIMATION_PRESETS.map((p) => p.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(motionTypeOf('motion:1')).toBe(1)
    expect(motionTypeOf('motion:48')).toBe(48)
    expect(motionTypeOf('motion:49')).toBeNull()
    expect(motionTypeOf('motion:text')).toBeNull()
    expect(motionTypeOf('walk')).toBeNull()
    for (const preset of HUNYUAN_ANIMATION_PRESETS) expect(preset.label.zh.length, preset.id).toBeGreaterThan(0)
  })

  it('accepts its model defaults unchanged', () => {
    for (const model of catalog.models) {
      const request = text({}, {}, model.id)
      const result = hunyuan.validate(request)
      expect(result.issues, model.id).toEqual([])
      expect(result.request).toEqual(request)
    }
  })

  it('maps each request to its model pool', () => {
    expect(hunyuan.poolOf(text())).toBe('hunyuan.pro')
    expect(hunyuan.poolOf(text({}, {}, 'hy-3d-3.0'))).toBe('hunyuan.pro')
    expect(hunyuan.poolOf(text({}, {}, 'hy-3d-express'))).toBe('hunyuan.express')
    expect(hunyuan.poolOf({ op: 'remesh', provider: 'hunyuan', source: { kind: 'previous' }, mode: 'retopology', targetFaces: null, topology: 'triangle', bakeTextures: false, extra: {} })).toBe('hunyuan.retopology')
    expect(hunyuan.poolOf({ op: 'rig', provider: 'hunyuan', source: { kind: 'previous' }, rigType: 'auto', skeleton: 'provider', outFormat: 'fbx', heightMeters: null, model: null, extra: {} })).toBe('hunyuan.rig')
    const animate = (id: string): AnimateRequest => ({ op: 'animate', provider: 'hunyuan', source: { kind: 'previous' }, animations: [id], outFormat: 'fbx', inPlace: false, withGeometry: true, extra: {} })
    // a preset clip is a rigging job, a text motion is a motion job
    expect(hunyuan.poolOf(animate('motion:7'))).toBe('hunyuan.rig')
    expect(hunyuan.poolOf(animate(TEXT_MOTION_PRESET))).toBe('hunyuan.motion')
    expect(new Set(catalog.pools.map((p) => p.id)).size).toBe(7)
    expect(catalog.pools.find((p) => p.id === 'hunyuan.pro')?.defaultLimit).toBe(3)
    expect(catalog.pools.filter((p) => p.id !== 'hunyuan.pro').every((p) => p.defaultLimit === 1)).toBe(true)
  })
})

describe('hunyuan generation rules', () => {
  it('renames old model names to TokenHub ids', () => {
    for (const [old, now] of [
      ['3.1', 'hy-3d-3.1'],
      ['3.0', 'hy-3d-3.0'],
      ['rapid', 'hy-3d-express']
    ] as const) {
      const result = hunyuan.validate({ ...text(), params: { ...defaults(now), model: old } })
      expect(result.request.params.model).toBe(now)
      expect(result.issues).toEqual([expect.objectContaining({ code: 'model_renamed', severity: 'info', fix: { from: old, to: now } })])
      expect(result.ok).toBe(true)
    }
    expect(hunyuan.validate({ ...text(), params: { ...defaults(), model: 'hy-3d-9.9' } }).ok).toBe(false)
  })

  it('cuts prompts to 1024 characters', () => {
    for (const model of ['hy-3d-3.1', 'hy-3d-express']) {
      const long = hunyuan.validate(text({ prompt: '柴'.repeat(1025) }, {}, model))
      expect(Array.from(long.request.prompt)).toHaveLength(1024)
      expect(long.issues).toEqual([expect.objectContaining({ code: 'prompt_too_long', severity: 'warn', path: 'prompt' })])
      expect(hunyuan.validate(text({ prompt: '柴'.repeat(1024) }, {}, model)).issues).toEqual([])
    }
    expect(hunyuan.validate(text({ prompt: ' ' })).ok).toBe(false)
  })

  it('clamps the face count and keeps null', () => {
    expect(hunyuan.validate(image({ targetFaces: 500 })).request.params.targetFaces).toBe(3000)
    const high = hunyuan.validate(image({ targetFaces: 2_000_000 }))
    expect(high.request.params.targetFaces).toBe(1_500_000)
    expect(high.issues[0]).toMatchObject({ code: 'faces_out_of_range', fix: { from: 2_000_000, to: 1_500_000 } })
    expect(hunyuan.validate(image({ targetFaces: null })).issues).toEqual([])
    expect(hunyuan.validate(image({ targetFaces: 80_000 })).issues).toEqual([])
  })

  it('moves low poly to hy-3d-3.0 without a face count', () => {
    const result = hunyuan.validate(image({ lowPoly: true, targetFaces: 8000, topology: 'quad' }))
    expect(result.request.params).toMatchObject({ model: 'hy-3d-3.0', lowPoly: true, targetFaces: null, topology: 'quad' })
    expect(codes(result.issues)).toEqual(['low_poly_needs_3_0', 'quad_outputs_obj', 'faces_ignored_low_poly'])
    expect(result.issues[0]?.message.en).toBe('Hunyuan LowPoly needs 3.0; switched from HY-3D 3.1 to 3.0.')
    expect(result.ok).toBe(true)
    const untextured = hunyuan.validate(image({ lowPoly: true, texture: false, pbr: false }, 'hy-3d-3.0'))
    expect(untextured.request.params.texture).toBe(true)
    expect(codes(untextured.issues)).toEqual(['low_poly_always_textured'])
  })

  it('offers sketch for image input only', () => {
    const catalog = hunyuan.catalog()
    expect(catalog.extras.filter((spec) => spec.key === 'sketch').map((spec) => spec.op)).toEqual(['image_to_3d'])
    const textResult = hunyuan.validate(text({}, { extra: { sketch: true } }))
    expect(codes(textResult.issues)).toContain('sketch_needs_image')
    expect(textResult.request.params.extra).not.toHaveProperty('sketch')
    const viewsResult = hunyuan.validate(multiview({ front: lib(1), left: lib(2) }, { extra: { sketch: true } }))
    expect(viewsResult.issues.find((issue) => issue.code === 'sketch_needs_image')?.message.en).toContain('single image')
    expect(viewsResult.request.params.extra).not.toHaveProperty('sketch')
    const imageResult = hunyuan.validate(image({ extra: { sketch: true } }))
    expect(codes(imageResult.issues)).not.toContain('sketch_needs_image')
    expect(imageResult.request.params.extra['sketch']).toBe(true)
  })

  it('accepts GLB and FBX sources for conversion', () => {
    expect(hunyuan.catalog().opCaps.convert?.source.formats).toEqual(['glb', 'fbx'])
  })

  it('allows quads for low poly only', () => {
    const result = hunyuan.validate(image({ topology: 'quad' }))
    expect(result.request.params.topology).toBe('triangle')
    expect(codes(result.issues)).toEqual(['quad_needs_low_poly'])
    expect(codes(hunyuan.validate(image({ topology: 'quad', lowPoly: true }, 'hy-3d-3.0')).issues)).toEqual(['quad_outputs_obj'])
  })

  it('checks the views each model supports', () => {
    expect(hunyuan.validate(multiview({ front: lib(1), left: lib(2), top: lib(3), right_front: lib(4) })).issues).toEqual([])
    const old = hunyuan.validate(multiview({ front: lib(1), left: lib(2), top: lib(3) }, {}, 'hy-3d-3.0'))
    expect(old.ok).toBe(false)
    expect(old.issues).toEqual([expect.objectContaining({ code: 'view_unsupported', path: 'views.top', severity: 'block' })])
    expect(codes(hunyuan.validate(multiview({ left: lib(2), back: lib(3) })).issues)).toEqual(['front_view_missing'])
    expect(codes(hunyuan.validate(multiview({ front: lib(1) })).issues)).toEqual(['views_too_few'])
    expect(codes(hunyuan.validate(multiview({ front: lib(1), left: lib(2) }, {}, 'hy-3d-express')).issues)).toContain('model_op_unsupported')
  })

  it('resets parameters Hunyuan does not support', () => {
    const result = hunyuan.validate(
      text({ negativePrompt: '模糊' }, { pose: 'a-pose', autoSize: true, delight: true, enhanceInput: true, seed: 7, textureSeed: 8, parts: true, geometryQuality: 'detailed', textureQuality: 'extreme' })
    )
    expect(result.request.negativePrompt).toBeNull()
    expect(result.request.params).toMatchObject({ pose: null, autoSize: false, delight: null, enhanceInput: null, seed: null, textureSeed: null, parts: false, geometryQuality: 'standard', textureQuality: 'standard' })
    expect(codes(result.issues).sort()).toEqual(
      ['auto_size_unsupported', 'delight_unsupported', 'enhance_input_unsupported', 'geometry_detailed_unavailable', 'negative_prompt_unsupported', 'parts_unsupported', 'pose_unsupported', 'seed_unsupported', 'texture_seed_unsupported', 'texture_tier_unavailable'].sort()
    )
    expect(result.issues.every((i) => i.severity === 'warn' && i.fix !== null && i.message.zh.length > 0 && i.message.en.length > 0)).toBe(true)
    expect(result.ok).toBe(true)
  })

  it('allows one extra format on 3.x and none on Express', () => {
    const pro = hunyuan.validate(image({ alsoFormats: ['fbx', 'usdz', 'glb'] }))
    expect(pro.request.params.alsoFormats).toEqual(['fbx'])
    expect(pro.issues[0]).toMatchObject({ code: 'also_formats_limited', severity: 'warn' })
    expect(hunyuan.validate(image({ alsoFormats: ['obj'] })).request.params.alsoFormats).toEqual([])
    expect(hunyuan.validate(image({ alsoFormats: ['fbx'] })).issues).toEqual([])
    const express = hunyuan.validate(image({ alsoFormats: ['fbx'], targetFaces: 9000 }, 'hy-3d-express'))
    expect(express.request.params).toMatchObject({ alsoFormats: [], targetFaces: null })
    expect(codes(express.issues).sort()).toEqual(['also_formats_unsupported', 'faces_unsupported'])
  })

  it('checks known, reserved and unknown extras', () => {
    expect(hunyuan.validate(image({ extra: { sketch: true } })).issues).toEqual([])
    expect(hunyuan.validate(image({ extra: { sketch: 'yes' } })).ok).toBe(false)
    const reserved = hunyuan.validate(image({ extra: { generate_type: 'Sketch' } }))
    expect(reserved.ok).toBe(false)
    expect(reserved.issues).toEqual([expect.objectContaining({ code: 'extra_duplicates_field', severity: 'block' })])
    const unknown = hunyuan.validate(image({ extra: { foo: 1 } }))
    expect(unknown.ok).toBe(true)
    expect(unknown.issues).toEqual([expect.objectContaining({ code: 'extra_unknown', severity: 'warn' })])
  })
})

describe('hunyuan post-processing rules', () => {
  const texture = (patch: Partial<TextureRequest> = {}): TextureRequest => ({ op: 'texture', provider: 'hunyuan', source: { kind: 'previous' }, prompt: { kind: 'image', image: lib(1) }, model: null, pbr: true, textureQuality: 'standard', seed: null, partNames: null, extra: {}, ...patch })
  const remesh = (patch: Partial<RemeshRequest> = {}): RemeshRequest => ({ op: 'remesh', provider: 'hunyuan', source: { kind: 'previous' }, mode: 'retopology', targetFaces: null, topology: 'triangle', bakeTextures: false, extra: {}, ...patch })
  const rig = (patch: Partial<RigRequest> = {}): RigRequest => ({ op: 'rig', provider: 'hunyuan', source: { kind: 'previous' }, rigType: 'auto', skeleton: 'provider', outFormat: 'fbx', heightMeters: null, model: null, extra: {}, ...patch })
  const animate = (animations: string[], patch: Partial<AnimateRequest> = {}): AnimateRequest => ({ op: 'animate', provider: 'hunyuan', source: { kind: 'previous' }, animations, outFormat: 'fbx', inPlace: false, withGeometry: true, extra: {}, ...patch })
  const convert = (patch: Partial<ConvertRequest> = {}): ConvertRequest => ({ op: 'convert', provider: 'hunyuan', source: { kind: 'previous' }, format: 'fbx', quad: false, targetFaces: null, textureSize: null, textureFormat: null, pivotToBottomCenter: false, flattenBottom: false, scaleFactor: 1, forwardAxis: null, withAnimation: false, animateInPlace: false, packUv: false, bake: false, extra: {}, ...patch })

  it('needs a reference image for texture', () => {
    expect(hunyuan.validate(texture()).issues).toEqual([])
    const words = hunyuan.validate(texture({ prompt: { kind: 'text', text: '青铜锈蚀质感', styleImage: null } }))
    expect(words.ok).toBe(false)
    expect(words.issues).toEqual([expect.objectContaining({ code: 'texture_text_unsupported', severity: 'block' })])
    expect(hunyuan.validate(texture({ prompt: { kind: 'original' } })).ok).toBe(false)
    expect(hunyuan.validate(texture({ prompt: { kind: 'multiview', views: { front: lib(1), back: lib(2) } } })).issues).toEqual([])
    expect(hunyuan.validate(texture({ prompt: { kind: 'multiview', views: { back: lib(2) } } })).ok).toBe(false)
    const versioned = hunyuan.validate(texture({ model: '3.1', textureQuality: 'extreme', seed: 4, partNames: ['head'] }))
    expect(versioned.request).toMatchObject({ model: null, textureQuality: 'standard', seed: null, partNames: null })
    expect(codes(versioned.issues)).toEqual(['texture_model_unavailable', 'texture_tier_unavailable', 'texture_seed_unsupported', 'part_names_unsupported'])
    expect(hunyuan.validate(texture({ extra: { texture_size: 2048, enable_keep_uv: true } })).issues).toEqual([])
    expect(hunyuan.validate(texture({ extra: { texture_size: 8192 } })).ok).toBe(false)
    expect(hunyuan.validate(texture({ extra: { enable_pbr: true } })).ok).toBe(false)
  })

  it('always uses smart topology for remesh', () => {
    expect(hunyuan.validate(remesh({ extra: { face_level: 'low' } })).issues).toEqual([])
    const result = hunyuan.validate(remesh({ mode: 'decimate', targetFaces: 5000, bakeTextures: true }))
    expect(result.request).toMatchObject({ mode: 'retopology', targetFaces: null, bakeTextures: false })
    expect(codes(result.issues)).toEqual(['remesh_mode_single', 'faces_unsupported', 'bake_textures_unsupported'])
    expect(hunyuan.validate(remesh({ extra: { face_level: 'tiny' } })).ok).toBe(false)
    expect(codes(hunyuan.validate(remesh(), RIG_UPSTREAM).issues)).toEqual(['remesh_drops_rig'])
  })

  it('leaves skeleton and format of a rig to the service', () => {
    expect(hunyuan.validate(rig({ extra: { motion_type: 23 } })).issues.filter(own)).toEqual([])
    const result = hunyuan.validate(rig({ rigType: 'biped', skeleton: 'mixamo', outFormat: 'glb', heightMeters: 1.7, model: 'v1' }))
    expect(result.request).toMatchObject({ rigType: 'auto', skeleton: 'provider', outFormat: 'fbx', heightMeters: null, model: null })
    expect(result.ok).toBe(true)
    expect(result.issues.find((i) => i.code === 'rig_type_decided_by_service')).toMatchObject({ severity: 'info' })
    expect(hunyuan.validate(rig({ rigType: 'octopod' })).issues.filter(own)[0]).toMatchObject({ code: 'rig_type_decided_by_service', severity: 'warn' })
    expect(hunyuan.validate(rig({ extra: { motion_type: 49 } })).ok).toBe(false)
    expect(hunyuan.validate(rig({ extra: { motion_type: 0 } })).ok).toBe(false)
  })

  it('takes one clip per animate job from a rig', () => {
    expect(hunyuan.validate(animate(['motion:7']), RIG_UPSTREAM).issues.filter(own)).toEqual([])
    expect(codes(hunyuan.validate(animate(['motion:7']), { ...RIG_UPSTREAM, op: 'image_to_3d', rigged: false }).issues.filter(own))).toEqual(['animate_needs_rig'])
    expect(hunyuan.validate(animate(['motion:7'], { source: { kind: 'version', versionId: 'ver_aaaaaaaaaaaaaaaaaaaa' } }), { ...RIG_UPSTREAM, op: 'texture' }).ok).toBe(false)
    const several = hunyuan.validate(animate(['motion:7', 'motion:7', 'motion:20']), RIG_UPSTREAM)
    expect(several.request.animations).toEqual(['motion:7'])
    expect(codes(several.issues.filter(own))).toEqual(['animations_deduplicated', 'animations_one_per_task'])
    expect(several.ok).toBe(true)
    expect(hunyuan.validate(animate([]), RIG_UPSTREAM).ok).toBe(false)
    expect(hunyuan.validate(animate(['walk']), RIG_UPSTREAM).ok).toBe(false)
    expect(hunyuan.validate(animate(['motion:49']), RIG_UPSTREAM).ok).toBe(false)
    const creature = hunyuan.validate(animate(['motion:7']), { ...RIG_UPSTREAM, rigType: 'quadruped' })
    expect(creature.ok).toBe(true)
    expect(codes(creature.issues.filter(own))).toEqual(['motion_presets_biped_only'])
    const ignored = hunyuan.validate(animate(['motion:7'], { extra: { motion_prompt: 'wave', motion_duration: 3 } }), RIG_UPSTREAM)
    expect(ignored.request.extra).toEqual({})
    expect(codes(ignored.issues.filter(own))).toEqual(['motion_extra_ignored', 'motion_extra_ignored'])
    const fixed = hunyuan.validate(animate(['motion:7'], { outFormat: 'glb', inPlace: true, withGeometry: false }), RIG_UPSTREAM)
    expect(fixed.request).toMatchObject({ outFormat: 'fbx', inPlace: false, withGeometry: true })
    expect(codes(fixed.issues.filter(own))).toEqual(['animate_format_fixed', 'animate_in_place_unsupported', 'animate_geometry_always'])
  })

  it('limits the text motion prompt and duration', () => {
    expect(hunyuan.validate(animate([TEXT_MOTION_PRESET]), RIG_UPSTREAM).issues.filter(own)).toEqual([expect.objectContaining({ code: 'motion_prompt_missing', severity: 'block' })])
    expect(hunyuan.validate(animate([TEXT_MOTION_PRESET], { extra: { motion_prompt: '   ' } }), RIG_UPSTREAM).ok).toBe(false)
    const ok = hunyuan.validate(animate([TEXT_MOTION_PRESET], { extra: { motion_prompt: 'A person walks forward then waves', motion_duration: 6, enable_rewrite: true } }), RIG_UPSTREAM)
    expect(ok.issues.filter(own)).toEqual([])
    const trimmed = hunyuan.validate(animate([TEXT_MOTION_PRESET], { extra: { motion_prompt: '  挥手  ' } }), RIG_UPSTREAM)
    expect(trimmed.request.extra['motion_prompt']).toBe('挥手')
    expect(codes(trimmed.issues.filter(own))).toEqual(['motion_prompt_trimmed'])
    const long = hunyuan.validate(animate([TEXT_MOTION_PRESET], { extra: { motion_prompt: '走'.repeat(200), motion_duration: 30 } }), RIG_UPSTREAM)
    expect(Array.from(long.request.extra['motion_prompt'] as string)).toHaveLength(128)
    expect(long.request.extra['motion_duration']).toBe(12)
    expect(codes(long.issues.filter(own))).toEqual(['motion_prompt_too_long', 'motion_duration_out_of_range'])
    expect(long.ok).toBe(true)
    const fractional = hunyuan.validate(animate([TEXT_MOTION_PRESET], { extra: { motion_prompt: 'x', motion_duration: 2.5 } }), RIG_UPSTREAM)
    expect(fractional.ok).toBe(true)
    expect(Number.isInteger(fractional.request.extra['motion_duration'])).toBe(true)
    expect(codes(fractional.issues.filter(own))).toEqual(['motion_duration_out_of_range'])
  })

  it('notes the deformation limit on rig and animate', () => {
    for (const result of [hunyuan.validate(rig()), hunyuan.validate(animate(['motion:7']), RIG_UPSTREAM)]) {
      expect(result.ok).toBe(true)
      expect(result.issues).toContainEqual(expect.objectContaining({ code: 'rig_deformation_limited', severity: 'info' }))
      const note = result.issues.find((i) => i.code === 'rig_deformation_limited')
      expect(note?.message.zh).toContain('Tripo')
    }
    expect(hunyuan.validate(convert()).issues.some((i) => i.code === 'rig_deformation_limited')).toBe(false)
  })

  it('limits the convert formats of rigged models', () => {
    expect(hunyuan.validate(convert()).issues).toEqual([])
    expect(hunyuan.validate(convert({ format: 'glb' })).issues).toEqual([])
    expect(hunyuan.validate(convert({ format: 'ply' })).ok).toBe(false)
    const result = hunyuan.validate(convert({ quad: true, targetFaces: 5000, bake: true }))
    expect(result.request).toMatchObject({ quad: false, targetFaces: null, bake: false })
    expect(result.issues.every((i) => i.code === 'convert_option_unsupported')).toBe(true)
    expect(hunyuan.validate(convert({ format: 'glb' }), RIG_UPSTREAM).ok).toBe(true)
    const rigged = hunyuan.validate(convert({ format: 'usdz' }), RIG_UPSTREAM)
    expect(rigged.ok).toBe(false)
    expect(rigged.issues).toEqual([expect.objectContaining({ code: 'rigged_format_unsupported', severity: 'block' })])
  })

  it('blocks segmentation', () => {
    expect(hunyuan.validate({ op: 'segment', provider: 'hunyuan', source: { kind: 'previous' }, granularity: null, model: null, extra: {} }).ok).toBe(false)
  })

  it('is idempotent and keeps its input unchanged', () => {
    const samples: CloudRequest[] = [
      text({ prompt: '柴'.repeat(2000), negativePrompt: 'x' }, { lowPoly: true, topology: 'quad', targetFaces: 100, pose: 't-pose', alsoFormats: ['fbx', 'stl'], textureQuality: 'fast' }),
      { ...text(), params: { ...defaults(), model: 'rapid', texture: false, pbr: true, targetFaces: 1, alsoFormats: ['glb'] } },
      multiview({ front: lib(1), left: lib(2) }, { geometryQuality: 'detailed', seed: 3 }),
      texture({ prompt: { kind: 'multiview', views: { front: lib(1) } }, textureQuality: 'extreme', seed: 4, partNames: ['a'], model: '3.0' }),
      remesh({ mode: 'decimate', targetFaces: 1, bakeTextures: true }),
      rig({ rigType: 'serpentine', skeleton: 'mixamo', outFormat: 'glb', heightMeters: 2, model: 'x' }),
      animate(['motion:3', 'motion:3', 'motion:5'], { outFormat: 'glb', inPlace: true, extra: { motion_prompt: 'x' } }),
      animate([TEXT_MOTION_PRESET], { extra: { motion_prompt: ' 走 '.repeat(100), motion_duration: 99 } }),
      convert({ quad: true, scaleFactor: 3, forwardAxis: '+x', textureFormat: 'png' })
    ]
    for (const sample of samples) {
      const frozen = structuredClone(sample)
      const first = hunyuan.validate(sample, RIG_UPSTREAM)
      expect(sample).toEqual(frozen)
      const second = hunyuan.validate(first.request, RIG_UPSTREAM)
      expect(second.request, sample.op).toEqual(first.request)
      expect(second.issues.filter((i) => i.fix !== null), sample.op).toEqual([])
    }
  })
})

describe('hunyuan cost estimate', () => {
  const estimate = (...requests: CloudRequest[]) => hunyuan.estimateCost(requests)

  it('prices hy-3d-3.x models with their options', () => {
    // Normal 20
    expect(estimate(image()).amount).toBe(20)
    // + PBR 10
    expect(estimate(image({ pbr: true })).amount).toBe(30)
    // geometry 15
    expect(estimate(image({ texture: false, pbr: false })).amount).toBe(15)
    // LowPoly 25 + PBR 10
    expect(estimate(image({ lowPoly: true, pbr: true }, 'hy-3d-3.0')).amount).toBe(35)
    // Normal 20 + face_count 10 + result_format 5
    expect(estimate(image({ targetFaces: 100_000, alsoFormats: ['fbx'] })).amount).toBe(35)
    // + multi-view 10
    expect(estimate(multiview({ front: lib(1), left: lib(2) })).amount).toBe(30)
    // sketch 25
    expect(estimate(image({ extra: { sketch: true } })).amount).toBe(25)
  })

  it('prices Express and post-processing ops', () => {
    expect(estimate(text({}, {}, 'hy-3d-express')).amount).toBe(15)
    expect(estimate(text({}, { pbr: true }, 'hy-3d-express')).amount).toBe(25)
    const chain: CloudRequest[] = [
      image(),
      { op: 'remesh', provider: 'hunyuan', source: { kind: 'previous' }, mode: 'retopology', targetFaces: null, topology: 'triangle', bakeTextures: false, extra: {} },
      { op: 'texture', provider: 'hunyuan', source: { kind: 'previous' }, prompt: { kind: 'image', image: lib(1) }, model: null, pbr: true, textureQuality: 'standard', seed: null, partNames: null, extra: {} },
      { op: 'rig', provider: 'hunyuan', source: { kind: 'previous' }, rigType: 'auto', skeleton: 'provider', outFormat: 'fbx', heightMeters: null, model: null, extra: {} },
      { op: 'animate', provider: 'hunyuan', source: { kind: 'previous' }, animations: ['motion:7'], outFormat: 'fbx', inPlace: false, withGeometry: true, extra: {} },
      { op: 'animate', provider: 'hunyuan', source: { kind: 'previous' }, animations: [TEXT_MOTION_PRESET], outFormat: 'fbx', inPlace: false, withGeometry: true, extra: { motion_prompt: 'wave' } },
      { op: 'convert', provider: 'hunyuan', source: { kind: 'previous' }, format: 'fbx', quad: false, targetFaces: null, textureSize: null, textureFormat: null, pivotToBottomCenter: false, flattenBottom: false, scaleFactor: 1, forwardAxis: null, withAnimation: false, animateInPlace: false, packUv: false, bake: false, extra: {} }
    ]
    // 20 + 50 + 30 + 10 + 10 (preset = rigging again) + 10 (motion) + 5
    const total = estimate(...chain)
    expect(total.amount).toBe(135)
    expect(total.lines.map((l) => l.amount)).toEqual([20, 50, 30, 10, 10, 10, 5])
    expect(total.money).toBeNull()
    expect(total).toMatchObject({ provider: 'hunyuan', unit: 'credits', basis: 'list_price', min: 135, max: 135 })
  })

  it('marks unknown prices', () => {
    expect(estimate(image({ model: 'hy-3d-9.9' }))).toMatchObject({ amount: 0, basis: 'unknown' })
    expect(estimate(image(), { op: 'segment', provider: 'hunyuan', source: { kind: 'previous' }, granularity: null, model: null, extra: {} }).basis).toBe('partial')
  })
})
