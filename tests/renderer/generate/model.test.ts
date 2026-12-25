import { describe, expect, it } from 'vitest'
import type { DirectorResult } from '@shared/domain/prompt'
import { NO_PRESET_OVERRIDES } from '@shared/domain/preset'
import type { PresetSelection, ProviderPresetMapping } from '@shared/domain/preset'
import type { GenerationParams, Model3dDescriptor } from '@shared/domain/provider'
import { changePreset, directorFaces, faceRange, mergeParams, notesFor, withBatchStyle } from '@/features/workspace/generate/model'

const suggested: DirectorResult['params'] = {
  pipeline: 'image_to_3d',
  topology: 'quad',
  targetFaces: 50_000,
  lowPoly: false,
  texture: true,
  pbr: true,
  textureQuality: 'standard',
  autoRig: true
}

const model = (features: Model3dDescriptor['features'], quads: number): Model3dDescriptor =>
  ({ features, faces: { min: 100, max: 300_000 }, facesQuad: { min: 100, max: quads }, facesLowPoly: null, facesLowPolyQuad: null, facesDetailedMax: null }) as unknown as Model3dDescriptor

describe('mergeParams', () => {
  it('turns the low poly of the preset off for a chosen model without it', () => {
    const base = { model: 'hy-3d-3.0', lowPoly: true, alsoFormats: [], extra: {} } as unknown as GenerationParams
    const models = [{ id: 'hy-3d-3.0', features: ['low_poly'] }, { id: 'hy-3d-3.1', features: [] }] as unknown as Model3dDescriptor[]
    expect(mergeParams(base, {}, {}, models).lowPoly).toBe(true)
    expect(mergeParams(base, { model: 'hy-3d-3.0' }, {}, models).lowPoly).toBe(true)
    expect(mergeParams(base, { model: 'hy-3d-3.1' }, {}, models)).toMatchObject({ model: 'hy-3d-3.1', lowPoly: false })
    expect(mergeParams(base, { model: 'hy-3d-3.1', lowPoly: true }, {}, models).lowPoly).toBe(true)
  })
})

describe('changePreset', () => {
  it('keeps the budget of another type only when it was set for this asset', () => {
    const selection: PresetSelection = { assetType: 'prop_medium', platform: 'pc_console', style: 'realistic', overrides: { ...NO_PRESET_OVERRIDES, tris: 2_000_000, sizeMeters: 3 } }
    expect(changePreset(selection, { assetType: 'weapon' }, true).overrides).toMatchObject({ tris: 2_000_000, sizeMeters: null })
    expect(changePreset(selection, { assetType: 'weapon' }, false).overrides).toEqual(NO_PRESET_OVERRIDES)
  })
})

describe('notesFor', () => {
  it('leaves out the notes about the preset model once another one is chosen', () => {
    const mapping = { params: { model: 'h3.1' }, notes: [{ code: 'pose_unsupported' }, { code: 'rig_unsupported' }] } as unknown as ProviderPresetMapping
    expect(notesFor(mapping, 'h3.1', 'triangle').map((note) => note.code)).toEqual(['pose_unsupported', 'rig_unsupported'])
    expect(notesFor(mapping, 'p1', 'triangle').map((note) => note.code)).toEqual(['rig_unsupported'])
  })

  it('leaves out the note about quads once triangles are chosen', () => {
    const mapping = { params: { model: 'hy-3d-3.0' }, notes: [{ code: 'quad_not_decimated_locally' }] } as unknown as ProviderPresetMapping
    expect(notesFor(mapping, 'hy-3d-3.0', 'quad')).toHaveLength(1)
    expect(notesFor(mapping, 'hy-3d-3.0', 'triangle')).toHaveLength(0)
  })

  it('leaves out the notes about triangles once quads are chosen', () => {
    const mapping = { params: { model: 'h3.1' }, notes: [{ code: 'quad_rig_triangles' }, { code: 'local_decimation' }] } as unknown as ProviderPresetMapping
    expect(notesFor(mapping, 'h3.1', 'triangle')).toHaveLength(2)
    expect(notesFor(mapping, 'h3.1', 'quad')).toHaveLength(0)
  })
})

describe('faceRange', () => {
  it('has no range for a low-poly mode that takes no face count', () => {
    const lowPoly = model(['quad', 'low_poly'], 300_000)
    expect(faceRange(lowPoly, { lowPoly: true, topology: 'triangle', geometryQuality: 'standard' })).toBeNull()
    expect(faceRange(lowPoly, { lowPoly: false, topology: 'triangle', geometryQuality: 'standard' })).toEqual({ min: 100, max: 300_000 })
  })
})

describe('withBatchStyle', () => {
  it('appends the style text in the language of the prompt', () => {
    expect(withBatchStyle('木桶', 'flat colors', '纯色块，低多边形')).toBe('木桶，纯色块，低多边形')
    expect(withBatchStyle('a barrel', 'flat colors', '纯色块')).toBe('a barrel, flat colors')
    expect(withBatchStyle('木の椅子', 'flat colors', '纯色块')).toBe('木の椅子, flat colors')
  })

  it('leaves out a style the prompt names already', () => {
    expect(withBatchStyle('Low Poly barrel', 'low poly, flat shaded', '低多边形')).toBe('Low Poly barrel')
    expect(withBatchStyle('低多边形木桶', 'low poly', '低多边形，平面着色')).toBe('低多边形木桶')
  })
})

describe('directorFaces', () => {
  it('halves the triangle budget where the model makes quads', () => {
    expect(directorFaces(model(['quad'], 300_000), suggested)).toBe(25_000)
    expect(directorFaces(model(['quad'], 10_000), suggested)).toBe(10_000)
    expect(directorFaces(model([], 300_000), suggested)).toBe(50_000)
    expect(directorFaces(model(['quad'], 300_000), { ...suggested, topology: 'triangle' })).toBe(50_000)
  })
})
