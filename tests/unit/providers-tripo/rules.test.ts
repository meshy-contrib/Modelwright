import { describe, expect, it } from 'vitest'
import type {
  AnimateRequest,
  CloudRequest,
  ConvertRequest,
  GenerationParams,
  ImageTo3dRequest,
  MultiviewTo3dRequest,
  ParamValidation,
  RemeshRequest,
  RigRequest,
  SegmentRequest,
  TextTo3dRequest,
  TextureRequest,
  UpstreamFacts
} from '@shared/domain/provider'
import { UNKNOWN_UPSTREAM } from '@shared/domain/provider'
import { createTripoProvider } from '@main/core/providers/model3d/tripo'
import { params, tokenRef, tripoHandle } from './helpers'

const provider = createTripoProvider()

function text(p: Partial<GenerationParams> = {}, prompt = 'a low-poly wooden treasure chest'): TextTo3dRequest {
  return { op: 'text_to_3d', provider: 'tripo', prompt, negativePrompt: null, params: params(p) }
}
function image(p: Partial<GenerationParams> = {}): ImageTo3dRequest {
  return { op: 'image_to_3d', provider: 'tripo', image: { kind: 'library', imageId: 'img_00000000000000000001' }, params: params(p) }
}
function convert(o: Partial<ConvertRequest> = {}): ConvertRequest {
  return {
    op: 'convert',
    provider: 'tripo',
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
    withAnimation: true,
    animateInPlace: false,
    packUv: false,
    bake: true,
    extra: {},
    ...o
  }
}
function rig(o: Partial<RigRequest> = {}): RigRequest {
  // GLB: Tripo's rigged FBX has no texture
  return { op: 'rig', provider: 'tripo', source: { kind: 'previous' }, rigType: 'biped', skeleton: 'provider', outFormat: 'glb', heightMeters: null, model: null, extra: {}, ...o }
}
function animate(o: Partial<AnimateRequest> = {}): AnimateRequest {
  return { op: 'animate', provider: 'tripo', source: { kind: 'previous' }, animations: ['preset:idle', 'preset:walk'], outFormat: 'fbx', inPlace: true, withGeometry: true, extra: {}, ...o }
}
function remesh(o: Partial<RemeshRequest> = {}): RemeshRequest {
  return { op: 'remesh', provider: 'tripo', source: { kind: 'previous' }, mode: 'retopology', targetFaces: 5000, topology: 'triangle', bakeTextures: true, extra: {}, ...o }
}
function texture(o: Partial<TextureRequest> = {}): TextureRequest {
  return {
    op: 'texture',
    provider: 'tripo',
    source: { kind: 'previous' },
    prompt: { kind: 'text', text: 'weathered oak planks', styleImage: null },
    model: null,
    pbr: true,
    textureQuality: 'standard',
    seed: null,
    partNames: null,
    extra: {},
    ...o
  }
}
function segment(o: Partial<SegmentRequest> = {}): SegmentRequest {
  return { op: 'segment', provider: 'tripo', source: { kind: 'previous' }, granularity: null, model: null, extra: {}, ...o }
}

const RIGGED: UpstreamFacts = { op: 'rig', model: 'v2.5-20260210', textured: true, rigged: true, animated: false, quad: false }
const GENERATED: UpstreamFacts = { op: 'image_to_3d', model: 'v3.1-20260211', textured: true, rigged: false, animated: false, quad: false }

function codes(v: ParamValidation<CloudRequest>): string[] {
  return v.issues.map((i) => i.code)
}

function expectIdempotent(request: CloudRequest, upstream?: UpstreamFacts | null): ParamValidation<CloudRequest> {
  const first = provider.validate(request, upstream)
  const second = provider.validate(first.request, upstream)
  expect(second.request).toEqual(first.request)
  expect(second.issues.filter((i) => i.fix !== null)).toEqual([])
  return first
}

describe('tripo generation rules', () => {
  it('accepts a plain request and returns the same object', () => {
    const request = text()
    const v = provider.validate(request)
    expect(v).toEqual({ ok: true, request, issues: [] })
    expect(v.request).toBe(request)
  })

  it('leaves its input unchanged', () => {
    const request = text({ model: 'P1-20260311', topology: 'quad', parts: true })
    const before = structuredClone(request)
    provider.validate(request)
    expect(request).toEqual(before)
  })

  it('blocks a model id that V3 does not accept', () => {
    for (const model of ['tripo-v3.1', 'Turbo-v1.0-20250506', 'v2.0-20240919', 'latest']) {
      const v = provider.validate(text({ model }))
      expect(v.ok).toBe(false)
      expect(codes(v)).toContain('model_unknown')
    }
  })

  it('blocks empty and over-long prompts', () => {
    expect(codes(provider.validate(text({}, '   ')))).toContain('prompt_empty')
    expect(codes(provider.validate(text({}, 'x'.repeat(1025))))).toContain('prompt_too_long')
    expect(provider.validate(text({}, 'x'.repeat(1024))).ok).toBe(true)
    const v = provider.validate({ ...text(), negativePrompt: 'n'.repeat(256) })
    expect(v.ok).toBe(false)
    expect(codes(v)).toContain('negative_prompt_too_long')
  })

  it('resets options P1 does not support', () => {
    const v = expectIdempotent(text({ model: 'P1-20260311', topology: 'quad', lowPoly: true, parts: true, geometryQuality: 'detailed', texture: false, pbr: false }))
    expect(v.ok).toBe(true)
    expect(v.request.op === 'text_to_3d' && v.request.params).toMatchObject({ topology: 'triangle', lowPoly: false, parts: false, geometryQuality: 'standard' })
    expect(codes(v)).toEqual(expect.arrayContaining(['quad_unsupported', 'low_poly_native', 'parts_unsupported', 'geometry_detailed_unsupported']))
    for (const issue of v.issues) {
      expect(issue.fix).not.toBeNull()
      expect(issue.message.zh.length).toBeGreaterThan(0)
      expect(issue.message.en.length).toBeGreaterThan(0)
    }
  })

  it('keeps quad on P2 and resets unsupported options', () => {
    const v = expectIdempotent(text({ model: 'P2-20260801', topology: 'quad', lowPoly: true, parts: true, geometryQuality: 'detailed', texture: false, pbr: false }))
    expect(v.request.op === 'text_to_3d' && v.request.params).toMatchObject({ topology: 'quad', lowPoly: false, parts: false, geometryQuality: 'standard' })
    expect(codes(v)).not.toContain('quad_unsupported')
    expect(v.issues.find((i) => i.code === 'quad_outputs_fbx')).toMatchObject({ severity: 'info', fix: null })
  })

  it('replaces the retired v2.5 models', () => {
    const v = expectIdempotent(
      text({
        model: 'v2.5-20250123',
        geometryQuality: 'detailed',
        autoSize: true,
        topology: 'quad',
        extra: { texture_version: 'v2.5-20250123' }
      })
    )
    expect(v.ok).toBe(true)
    expect(v.request.op === 'text_to_3d' && v.request.params).toMatchObject({ model: 'v3.1-20260211', geometryQuality: 'detailed', autoSize: true, topology: 'quad', extra: {} })
    expect(v.issues.find((i) => i.code === 'model_retired')?.fix).toEqual({ from: 'v2.5-20250123', to: 'v3.1-20260211' })
    expect(codes(v)).toContain('texture_version_retired')
    const retiredTexture = expectIdempotent(texture({ model: 'v2.5-20250123' }))
    expect(retiredTexture.request.op === 'texture' && retiredTexture.request.model).toBe('v3.0-20250812')
    expect(codes(retiredTexture)).toContain('texture_model_retired')
  })

  it('accepts delight for every re-texture model', () => {
    for (const model of [null, 'v3.0-20250812', 'v3.5-20260815']) {
      for (const delight of [true, false, undefined]) {
        const v = provider.validate(texture({ model, extra: delight === undefined ? {} : { delight } }))
        expect(v.ok, `${String(model)} / ${String(delight)}`).toBe(true)
        // unset, the switch gets Tripo's default: on for an explicit v3.5 only
        const filled = model === 'v3.5-20260815'
        expect(v.request.op === 'texture' && v.request.extra['delight']).toBe(delight ?? filled)
        expect(codes(v).includes('delight_default_v35'), `${String(model)} / ${String(delight)}`).toBe(delight === undefined && filled)
      }
    }
    const fast = expectIdempotent(texture({ model: null, textureQuality: 'fast', extra: {} }))
    expect(fast.request.op === 'texture' && fast.request.extra['delight']).toBe(true)
    const moved = provider.validate(texture({ model: 'v2.5-20250123', extra: { delight: true } }))
    expect(codes(moved)).toContain('texture_model_retired')
  })

  it('turns texture, PBR and quad off for parts', () => {
    const v = expectIdempotent(text({ parts: true, texture: true, pbr: true, topology: 'quad' }))
    expect(v.ok).toBe(true)
    expect(v.request.op === 'text_to_3d' && v.request.params).toMatchObject({ parts: true, texture: false, pbr: false, topology: 'triangle' })
    expect(codes(v).filter((c) => c === 'parts_excludes_texture')).toHaveLength(2)
    expect(codes(v)).toContain('parts_excludes_quad')
    expect(v.issues.find((i) => i.path === 'params.texture')?.fix).toEqual({ from: true, to: false })
  })

  it('turns smart low-poly off for parts', () => {
    const v = expectIdempotent(text({ parts: true, lowPoly: true, texture: false, pbr: false, targetFaces: 8000 }))
    expect(v.ok).toBe(true)
    expect(v.request.op === 'text_to_3d' && v.request.params).toMatchObject({ parts: true, lowPoly: false, targetFaces: 8000 })
    expect(v.issues).toEqual([expect.objectContaining({ code: 'parts_excludes_low_poly', severity: 'warn', path: 'params.lowPoly', fix: { from: true, to: false } })])
  })

  it('turns texture on for PBR', () => {
    const v = expectIdempotent(text({ texture: false, pbr: true }))
    expect(v.request.op === 'text_to_3d' && v.request.params.texture).toBe(true)
    expect(v.issues).toEqual([expect.objectContaining({ code: 'pbr_forces_texture', fix: { from: false, to: true } })])
  })

  it('uses texture model v3.5 for fast textures and delight', () => {
    const pinned = expectIdempotent(text({ textureQuality: 'fast', extra: { texture_version: 'v3.0-20250812' } }))
    expect(pinned.request.op === 'text_to_3d' && pinned.request.params.extra).toEqual({ texture_version: 'v3.5-20260815' })
    expect(codes(pinned)).toContain('fast_needs_texture_v35')

    const auto = provider.validate(text({ textureQuality: 'fast' }))
    expect(auto.ok).toBe(true)
    expect(auto.issues).toEqual([expect.objectContaining({ code: 'texture_v35_auto', severity: 'info', fix: null })])

    const delight = expectIdempotent(text({ delight: true, extra: { texture_version: 'v3.0-20250812' } }))
    expect(codes(delight)).toContain('delight_needs_texture_v35')
  })

  it('clamps the face budget to the range of the chosen mode', () => {
    const cases: Array<[Partial<GenerationParams>, number]> = [
      [{ targetFaces: 3_000_000 }, 1_500_000],
      [{ targetFaces: 3_000_000, geometryQuality: 'detailed' }, 2_000_000],
      [{ model: 'v3.0-20250812', targetFaces: 1_200_000 }, 1_000_000],
      [{ targetFaces: 400_000, topology: 'quad' }, 150_000],
      [{ targetFaces: 100, lowPoly: true }, 500],
      [{ targetFaces: 50_000, lowPoly: true }, 20_000],
      [{ targetFaces: 50_000, lowPoly: true, topology: 'quad' }, 10_000],
      [{ model: 'P1-20260311', targetFaces: 10 }, 50],
      [{ model: 'P1-20260311', targetFaces: 30_000 }, 20_000],
      [{ model: 'P2-20260801', targetFaces: 60_000 }, 50_000],
      [{ model: 'P2-20260801', targetFaces: 60_000, topology: 'quad' }, 25_000]
    ]
    for (const [p, expected] of cases) {
      const v = expectIdempotent(text(p))
      expect(v.ok).toBe(true)
      expect(v.request.op === 'text_to_3d' && v.request.params.targetFaces, JSON.stringify(p)).toBe(expected)
      expect(v.issues.find((i) => i.code === 'faces_out_of_range')?.fix).toEqual({ from: p.targetFaces, to: expected })
    }
    expect(provider.validate(text({ targetFaces: 60_000 })).issues).toEqual([])
  })

  it('drops options Tripo does not support', () => {
    const v = expectIdempotent(text({ pose: 'a-pose', alsoFormats: ['fbx'], enhanceInput: true }))
    expect(v.ok).toBe(true)
    expect(v.request.op === 'text_to_3d' && v.request.params).toMatchObject({ pose: null, alsoFormats: [], enhanceInput: null })
    expect(codes(v)).toEqual(expect.arrayContaining(['pose_unsupported', 'also_formats_unsupported', 'enhance_input_unsupported']))
    expect(provider.validate(image({ enhanceInput: true })).issues).toEqual([])
  })

  it('requires a front view and at least one more', () => {
    const lib = (n: number) => ({ kind: 'library', imageId: `img_0000000000000000000${n}` }) as const
    const mv = (views: MultiviewTo3dRequest['views']): MultiviewTo3dRequest => ({ op: 'multiview_to_3d', provider: 'tripo', views, params: params() })
    expect(codes(provider.validate(mv({ left: lib(1), back: lib(2) })))).toContain('multiview_front_missing')
    expect(codes(provider.validate(mv({ front: lib(1) })))).toContain('multiview_too_few')
    expect(provider.validate(mv({ front: lib(1), back: lib(2) })).ok).toBe(true)
    const extra = expectIdempotent(mv({ front: lib(1), left: lib(2), top: lib(3) }))
    expect(extra.ok).toBe(true)
    expect(extra.request.op === 'multiview_to_3d' && Object.keys(extra.request.views)).toEqual(['front', 'left'])
    expect(codes(extra)).toContain('view_unsupported')
  })

  it('warns about unknown extras and blocks invalid ones', () => {
    const unknown = provider.validate(text({ extra: { made_up: 1 } }))
    expect(unknown.ok).toBe(true)
    expect(unknown.issues).toEqual([expect.objectContaining({ code: 'extra_unknown', severity: 'warn', path: 'params.extra.made_up' })])

    const duplicate = provider.validate(text({ extra: { face_limit: 5000 } }))
    expect(duplicate.ok).toBe(false)
    expect(duplicate.issues).toEqual([expect.objectContaining({ code: 'extra_duplicates_field', severity: 'block' })])

    expect(codes(provider.validate(image({ extra: { texture_alignment: 'sideways' } })))).toContain('extra_invalid_value')
    expect(provider.validate(image({ extra: { texture_alignment: 'geometry', orientation: 'align_image', export_uv: false } })).issues).toEqual([])
    expect(provider.validate(text({ extra: { image_seed: 42 } })).issues).toEqual([])
    expect(codes(provider.validate(image({ extra: { image_seed: 42 } })))).toContain('extra_unknown')
    expect(provider.validate(text({ extra: { export_orientation: '+y' } })).issues[0]).toMatchObject({ code: 'extra_unknown', severity: 'warn' })
  })

  it('rejects inputs prepared for another provider', () => {
    const foreign = { ...tokenRef(), provider: 'meshy' } as const
    const v = provider.validate({ ...image(), image: { kind: 'provider', ref: foreign } })
    expect(v.ok).toBe(false)
    expect(codes(v)).toContain('input_wrong_provider')
  })
})

describe('tripo convert rules', () => {
  it('changes the format of a quad conversion to FBX', () => {
    for (const format of ['glb', 'gltf', 'obj', 'usdz', 'stl'] as const) {
      const v = expectIdempotent(convert({ quad: true, format }), GENERATED)
      expect(v.ok, format).toBe(true)
      expect(v.request.op === 'convert' && v.request.format, format).toBe('fbx')
      expect(v.issues.find((i) => i.code === 'quad_forces_fbx')?.fix).toEqual({ from: format, to: 'fbx' })
    }
    expect(provider.validate(convert({ quad: true, format: 'fbx' }), GENERATED).issues).toEqual([])
  })

  it('allows only FBX and GLB for rigged or animated models', () => {
    for (const format of ['obj', 'stl', '3mf', 'usdz'] as const) {
      const v = provider.validate(convert({ format }), RIGGED)
      expect(v.ok, format).toBe(false)
      expect(codes(v)).toContain('rigged_format_unsupported')
    }
    expect(provider.validate(convert({ format: 'fbx' }), RIGGED).ok).toBe(true)
    expect(provider.validate(convert({ format: 'glb' }), { ...RIGGED, op: 'animate', animated: true }).ok).toBe(true)
    expect(provider.validate(convert({ format: 'obj' }), GENERATED).ok).toBe(true)
    expect(provider.validate(convert({ format: 'stl' })).ok).toBe(true)
    const fromRigTask = provider.validate(convert({ format: 'obj', source: { kind: 'task', handle: tripoHandle('rig', 'r1', { stage: 'rig' }) } }))
    expect(codes(fromRigTask)).toContain('rigged_format_unsupported')
  })

  it('caps the texture size at 4096', () => {
    const v = expectIdempotent(convert({ textureSize: 8192 }))
    expect(v.request.op === 'convert' && v.request.textureSize).toBe(4096)
    expect(v.issues).toEqual([expect.objectContaining({ code: 'texture_size_max', fix: { from: 8192, to: 4096 } })])
    expect(provider.validate(convert({ textureSize: 2048 })).issues).toEqual([])
  })

  it('blocks unsupported formats and accepts gltf as glb', () => {
    for (const format of ['ply', 'blend', 'zip'] as const) {
      expect(codes(provider.validate(convert({ format })))).toContain('format_unsupported')
    }
    expect(provider.validate(convert({ format: 'gltf' })).issues).toEqual([])
  })

  it('blocks another convert task as the source', () => {
    const v = provider.validate(convert({ source: { kind: 'task', handle: tripoHandle('convert', 'c1') } }))
    expect(v.ok).toBe(false)
    expect(codes(v)).toContain('source_op_unsupported')
  })

  it('removes extras that do not fit the format or topology', () => {
    const v = expectIdempotent(convert({ format: 'obj', extra: { fbx_preset: 'mixamo', force_symmetry: true, export_vertex_colors: true } }))
    expect(v.request.op === 'convert' && v.request.extra).toEqual({ export_vertex_colors: true })
    expect(codes(v)).toEqual(expect.arrayContaining(['extra_unsupported_for_format', 'extra_needs_quad']))
    const keep = provider.validate(convert({ format: 'fbx', quad: true, extra: { fbx_preset: 'mixamo', force_symmetry: true } }))
    expect(keep.issues).toEqual([])
    const stl = expectIdempotent(convert({ format: 'stl', extra: { export_vertex_colors: true } }))
    expect(stl.request.op === 'convert' && stl.request.extra).toEqual({})
  })

  it('turns "in place" off without animation', () => {
    const v = expectIdempotent(convert({ withAnimation: false, animateInPlace: true }))
    expect(v.request.op === 'convert' && v.request.animateInPlace).toBe(false)
  })
})

describe('tripo rig and animate rules', () => {
  it('maps v1.0 on a quadruped to v2.5', () => {
    const v = expectIdempotent(rig({ model: 'v1.0-20240301', rigType: 'quadruped' }))
    expect(v.request.op === 'rig' && v.request.model).toBe('v2.5-20260210')
    expect(codes(v)).toEqual(['rig_model_biped_only'])
    expect(provider.validate(rig({ model: 'v1.0-20240301', rigType: 'biped' })).issues).toEqual([])
    expect(provider.validate(rig({ model: 'v1.0-20240301', rigType: 'auto' })).issues).toEqual([])
  })

  it('maps v2.5 on a biped to v3.0', () => {
    const v = expectIdempotent(rig({ model: 'v2.5-20260210', rigType: 'biped' }))
    expect(v.request.op === 'rig' && v.request.model).toBe('v3.0-20260909')
    expect(codes(v)).toEqual(['rig_model_creatures_only'])
    expect(provider.validate(rig({ model: 'v3.0-20260909', rigType: 'biped' })).issues).toEqual([])
    expect(provider.validate(rig({ model: 'v1.0-20240301', rigType: 'biped' })).issues).toEqual([])
    expect(provider.validate(rig({ model: 'v3.0-20260909', rigType: 'quadruped' })).issues).toEqual([])
    expect(provider.validate(rig({ model: 'v2.5-20260210', rigType: 'quadruped' })).issues).toEqual([])
    const auto = provider.validate(rig({ model: 'v2.5-20260210', rigType: 'auto' }))
    expect(auto.ok).toBe(true)
    expect(auto.issues).toEqual([expect.objectContaining({ code: 'rig_model_follows_type', severity: 'info' })])
  })

  it('warns that an FBX rig has no texture', () => {
    const v = provider.validate(rig({ outFormat: 'fbx' }))
    expect(v.ok).toBe(true)
    expect(v.request).toMatchObject({ outFormat: 'fbx' })
    expect(v.issues).toEqual([expect.objectContaining({ code: 'rig_fbx_untextured', severity: 'warn', path: 'outFormat' })])
    expect(provider.validate(rig({ outFormat: 'glb' })).issues).toEqual([])
  })

  it('warns that a Mixamo-named rig cannot be animated', () => {
    const v = provider.validate(rig({ skeleton: 'mixamo' }))
    expect(v.ok).toBe(true)
    expect(v.issues).toEqual([expect.objectContaining({ code: 'rig_mixamo_not_animatable', severity: 'warn', path: 'skeleton' })])
    expect(provider.validate(rig({ skeleton: 'provider' })).issues).toEqual([])
  })


  it('blocks unknown rig models and sources it cannot check', () => {
    expect(codes(provider.validate(rig({ model: 'v2.0-20250506' })))).toContain('rig_model_unknown')
    const withHeight = rig({ heightMeters: 1.7 })
    expect(provider.validate(withHeight)).toEqual({ ok: true, request: withHeight, issues: [] })
    // a quad result is an FBX, which the check accepts
    const quad = provider.validate(rig({ rigType: 'auto', outFormat: 'fbx' }), { ...GENERATED, quad: true })
    expect(quad.ok).toBe(true)
    expect(quad.issues).toEqual([expect.objectContaining({ code: 'rig_fbx_untextured' })])
    const upload = (mime: string) => rig({ rigType: 'biped', source: { kind: 'provider', ref: { provider: 'tripo', kind: 'token', value: 'file_x', mime, bytes: 1, sha256: null, expiresAt: null } } })
    for (const mime of ['model/fbx', 'model/obj', 'model/stl']) expect(provider.validate(upload(mime)).issues).toEqual([])
    const gltf = provider.validate(upload('model/gltf+json'))
    expect(gltf.ok).toBe(false)
    expect(gltf.issues).toEqual([expect.objectContaining({ code: 'rig_source_uncheckable', severity: 'block', path: 'source' })])
    const link = (value: string) => rig({ rigType: 'biped', source: { kind: 'provider', ref: { provider: 'tripo', kind: 'url', value, mime: 'application/octet-stream', bytes: 1, sha256: null, expiresAt: null } } })
    expect(provider.validate(link('https://example.com/a.fbx?sig=1')).issues).toEqual([])
    expect(codes(provider.validate(link('https://example.com/a.gltf')))).toContain('rig_source_uncheckable')
  })

  it('warns that a quad source gives an FBX rig', () => {
    const glb = provider.validate(rig({ rigType: 'biped', outFormat: 'glb' }), { ...GENERATED, quad: true })
    expect(glb.ok).toBe(true)
    expect(glb.issues).toEqual([expect.objectContaining({ code: 'rig_quad_gives_fbx', severity: 'warn', path: 'outFormat' })])
    expect(provider.validate(rig({ rigType: 'biped', outFormat: 'glb' }), GENERATED).issues).toEqual([])
  })

  it('requires a rig as the source of an animation', () => {
    expect(codes(provider.validate(animate(), GENERATED))).toContain('animate_needs_rig')
    expect(provider.validate(animate(), RIGGED).ok).toBe(true)
    const version = { kind: 'version', versionId: 'ver_00000000000000000001' } as const
    expect(codes(provider.validate(animate({ source: version }), { ...RIGGED, op: 'animate', animated: true }))).toContain('animate_needs_rig_task')
    expect(provider.validate(animate({ source: version }), RIGGED).ok).toBe(true)
    expect(codes(provider.validate(animate({ source: version }), UNKNOWN_UPSTREAM))).toContain('animate_needs_rig_task')
    expect(provider.validate(animate({ source: { kind: 'task', handle: tripoHandle('rig', 'r1', { stage: 'rig', rigModel: 'v2.5-20260210' }) } })).ok).toBe(true)
    expect(codes(provider.validate(animate({ source: { kind: 'task', handle: tripoHandle('image_to_3d', 'g1') } })))).toContain('source_op_unsupported')
    expect(codes(provider.validate(animate({ source: { kind: 'provider', ref: { ...tokenRef(), mime: 'model/gltf-binary' } } })))).toContain('source_needs_task')
    expect(codes(provider.validate(animate({ source: { kind: 'task', handle: tripoHandle('rig', 'c1', { stage: 'rig_check' }) } })))).toContain('source_not_finished')
  })

  it('allows one to five different animations per task', () => {
    const six = ['preset:idle', 'preset:walk', 'preset:run', 'preset:jump', 'preset:turn', 'preset:fall']
    expect(codes(provider.validate(animate({ animations: six }), RIGGED))).toContain('too_many_animations')
    expect(provider.validate(animate({ animations: six.slice(0, 5) }), RIGGED).ok).toBe(true)
    expect(codes(provider.validate(animate({ animations: [] }), RIGGED))).toContain('animations_empty')
    const dup = expectIdempotent(animate({ animations: ['preset:idle', 'preset:idle', 'preset:walk'] }), RIGGED)
    expect(dup.request.op === 'animate' && dup.request.animations).toEqual(['preset:idle', 'preset:walk'])
  })

  it('blocks presets of another rig model', () => {
    const v = provider.validate(animate({ animations: ['preset:biped:dance_01'] }), RIGGED)
    expect(v.ok).toBe(false)
    expect(v.issues).toEqual([expect.objectContaining({ code: 'animation_rig_model_mismatch', severity: 'block' })])
    // v1.0 rigs: short biped presets in both spellings and the biped library; creature presets are v2.5 only
    const v10 = { ...RIGGED, model: 'v1.0-20240301' }
    expect(provider.validate(animate({ animations: ['preset:idle'] }), v10).issues).toEqual([])
    expect(provider.validate(animate({ animations: ['preset:biped:idle'] }), v10).issues).toEqual([])
    expect(provider.validate(animate({ animations: ['preset:biped:dance_01'] }), v10).issues).toEqual([])
    expect(codes(provider.validate(animate({ animations: ['preset:quadruped:walk'] }), v10))).toEqual(['animation_rig_model_mismatch'])
    expect(provider.validate(animate({ animations: ['preset:walk'] }), { ...RIGGED, model: null }).issues).toEqual([])
    const unknown = provider.validate(animate({ animations: ['preset:made_up'] }), RIGGED)
    expect(unknown.ok).toBe(true)
    expect(codes(unknown)).toEqual(['animation_unknown'])
  })

  it('blocks presets of another skeleton type', () => {
    const quadruped: UpstreamFacts = { ...RIGGED, rigType: 'quadruped' }
    expect(provider.validate(animate({ animations: ['preset:quadruped:walk'] }), quadruped).issues).toEqual([])
    const v = provider.validate(animate({ animations: ['preset:walk'] }), quadruped)
    expect(v.ok).toBe(false)
    expect(codes(v)).toEqual(['animation_rig_type_mismatch'])
    expect(v.issues[0]?.message.ja).toContain('現在のスケルトンは四足')
    expect(codes(provider.validate(animate({ animations: ['preset:biped:dance_01'] }), quadruped))).toEqual(['animation_rig_model_mismatch'])
    const handle = tripoHandle('rig', 'r2', { stage: 'rig', rigModel: 'v2.5-20260210', rigType: 'quadruped', skeleton: 'provider' })
    expect(codes(provider.validate(animate({ source: { kind: 'task', handle }, animations: ['preset:walk'] })))).toEqual(['animation_rig_type_mismatch'])
  })

  it('blocks the animation of a Mixamo-named rig', () => {
    const v = provider.validate(animate(), { ...RIGGED, skeleton: 'mixamo' })
    expect(v.ok).toBe(false)
    expect(codes(v)).toEqual(['animate_mixamo_rig'])
    expect(provider.validate(animate(), { ...RIGGED, skeleton: 'provider' }).issues).toEqual([])
    const handle = tripoHandle('rig', 'r3', { stage: 'rig', rigModel: 'v1.0-20240301', rigType: 'biped', skeleton: 'mixamo' })
    expect(codes(provider.validate(animate({ source: { kind: 'task', handle } })))).toEqual(['animate_mixamo_rig'])
  })

  it('exports several presets as FBX', () => {
    const v = expectIdempotent(animate({ outFormat: 'glb' }), RIGGED)
    expect(v.request.op === 'animate' && v.request.outFormat).toBe('fbx')
    expect(v.issues).toEqual([expect.objectContaining({ code: 'animations_batch_fbx', severity: 'warn', fix: { from: 'glb', to: 'fbx' } })])
    expect(provider.validate(animate({ animations: ['preset:idle'], outFormat: 'glb' }), RIGGED).issues).toEqual([])
  })
})

describe('tripo post-op rules', () => {
  it('moves a fast re-texture to v3.5', () => {
    const v = expectIdempotent(texture({ textureQuality: 'fast', model: 'v3.0-20250812' }))
    expect(v.request.op === 'texture' && v.request.model).toBe('v3.5-20260815')
    expect(codes(provider.validate(texture({ model: 'v9' })))).toContain('texture_model_unknown')
  })

  it('checks texture prompts and reference views', () => {
    expect(codes(provider.validate(texture({ prompt: { kind: 'text', text: ' ', styleImage: null } })))).toContain('prompt_empty')
    expect(codes(provider.validate(texture({ prompt: { kind: 'text', text: 'x'.repeat(1025), styleImage: null } })))).toContain('prompt_too_long')
    const lib = (n: number) => ({ kind: 'library', imageId: `img_0000000000000000000${n}` }) as const
    const three = provider.validate(texture({ prompt: { kind: 'multiview', views: { front: lib(1), left: lib(2), back: lib(3) } } }))
    expect(three.ok).toBe(false)
    expect(three.issues.find((i) => i.code === 'texture_multiview_needs_four')?.message).toMatchObject({ zh: expect.stringMatching(/缺少：右$/), ja: expect.stringMatching(/不足：右$/) })
    expect(provider.validate(texture({ prompt: { kind: 'multiview', views: { front: lib(1), left: lib(2), back: lib(3), right: lib(4) } } })).ok).toBe(true)
    // "original" needs a reference stored with the task
    expect(codes(provider.validate(texture({ prompt: { kind: 'original' } }), UNKNOWN_UPSTREAM))).toContain('texture_original_needs_task')
    expect(provider.validate(texture({ prompt: { kind: 'original' } }), GENERATED).ok).toBe(true)
    const emptyParts = expectIdempotent(texture({ partNames: [] }))
    expect(emptyParts.request.op === 'texture' && emptyParts.request.partNames).toBeNull()
  })

  it('checks remesh face counts and texture baking', () => {
    expect(codes(provider.validate(remesh({ mode: 'decimate', targetFaces: null, bakeTextures: false })))).toContain('faces_required')
    expect(provider.validate(remesh({ mode: 'retopology', targetFaces: null })).ok).toBe(true)
    const cases: Array<[Partial<RemeshRequest>, number]> = [
      [{ mode: 'retopology', targetFaces: 50_000 }, 20_000],
      [{ mode: 'retopology', targetFaces: 50_000, topology: 'quad' }, 10_000],
      [{ mode: 'retopology', targetFaces: 100 }, 500],
      [{ mode: 'decimate', targetFaces: 5_000_000, bakeTextures: false }, 2_000_000],
      [{ mode: 'decimate', targetFaces: 500_000, topology: 'quad', bakeTextures: false }, 150_000]
    ]
    for (const [o, expected] of cases) {
      const v = expectIdempotent(remesh(o))
      expect(v.request.op === 'remesh' && v.request.targetFaces, JSON.stringify(o)).toBe(expected)
    }
    const bake = expectIdempotent(remesh({ mode: 'decimate', targetFaces: 10_000, bakeTextures: true }))
    expect(bake.request.op === 'remesh' && bake.request.bakeTextures).toBe(false)
    expect(codes(bake)).toContain('bake_unsupported')
    expect(codes(provider.validate(remesh(), RIGGED))).toContain('rig_will_be_lost')
  })

  it('moves segmentation to model v2.0', () => {
    const auto = expectIdempotent(segment({ granularity: 'detailed' }))
    expect(auto.request.op === 'segment' && auto.request.model).toBe('v2.0-20260430')
    // v1.0 is discontinued
    const v1 = expectIdempotent(segment({ granularity: 'detailed', model: 'v1.0-20250506' }))
    expect(v1.request.op === 'segment' && v1.request.model).toBe('v2.0-20260430')
    expect(v1.request.op === 'segment' && v1.request.granularity).toBe('detailed')
    expect(codes(v1)).toContain('segment_model_retired')
    const split = expectIdempotent(segment({ extra: { split_by_connectivity: false } }))
    expect(split.request.op === 'segment' && split.request.extra).toEqual({})
    expect(provider.validate(segment({ model: 'v2.0-20260430', granularity: 'simple', extra: { split_by_connectivity: false } })).issues).toEqual([])
  })

  it('accepts post ops with unresolved sources', () => {
    const version = { kind: 'version', versionId: 'ver_00000000000000000001' } as const
    for (const request of [texture({ source: version, extra: { delight: false } }), remesh({ source: version }), rig({ source: version }), convert({ source: version }), segment({ source: version })]) {
      const v = provider.validate(request)
      expect(v.ok, request.op).toBe(true)
      expect(v.request).toBe(request)
    }
  })
})
