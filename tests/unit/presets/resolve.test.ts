import { describe, expect, it } from 'vitest'
import { AppFailure } from '@shared/common'
import { builtinPresetTables } from '@shared/data/presets'
import type { PresetSelection } from '@shared/domain/preset'
import { lodLevelCount, resolvePreset } from '@main/core/presets/resolve'
import { selection } from './fakes'

const tables = builtinPresetTables()
const resolve = (s: PresetSelection) => resolvePreset(tables, s)

describe('resolvePreset examples', () => {
  it('prop_medium / mobile_mid / stylized', () => {
    const r = resolve(selection('prop_medium', 'mobile_mid', 'stylized'))
    expect(r.tris).toEqual({ min: 1000, target: 1400, max: 3000 })
    expect(r.topology).toBe('triangle')
    expect(r.texture).toEqual({ px: 1024, pbr: true, normalMap: false, maps: ['baseColor', 'mask@half'], delight: false })
    expect(r.materialsMax).toBe(1)
    expect(r.rig).toEqual({ apply: false, kind: null, pose: null, bonesMax: 60, influencesMax: 4 })
    expect(r.parts).toBe(false)
    // first transition, then the cull height of the platform
    expect(r.lod).toEqual({ levels: 1, ratio: 0.5, screenHeights: [0.6, 0.08] })
    expect(r.local).toMatchObject({ pivot: 'bottom-center', collider: 'box', flattenBottom: true, maxVertsPerMesh: 65535, weld: true, simplifyError: 0.02 })
    expect(r.scale).toEqual({ axis: 'longest', meters: 1.0, min: 0.5, max: 2.0, source: 'type_default', snapToGrid: null })
    expect(r.shading).toBe('smooth')
    expect(r.naming.categoryFolder).toBe('Props')
    expect(r.unity).toMatchObject({
      meshCompression: 'Medium',
      animationType: 'None',
      generateLightmapUVs: true,
      textureMaxSize: 1024,
      collider: 'box',
      staticFlags: ['ContributeGI', 'OccludeeStatic', 'ReflectionProbeStatic']
    })
  })

  it('character_humanoid / vr_standalone / realistic', () => {
    const r = resolve(selection('character_humanoid', 'vr_standalone', 'realistic'))
    expect(r.tris).toEqual({ min: 7500, target: 12000, max: 20000 })
    expect(r.topology).toBe('quad')
    expect(r.texture).toEqual({ px: 2048, pbr: true, normalMap: true, maps: ['baseColor', 'normal', 'mask@half'], delight: true })
    expect(r.rig).toEqual({ apply: true, kind: 'humanoid', pose: 'a-pose', bonesMax: 75, influencesMax: 4 })
    // skinned: no LOD chain, the single height is the cull height
    expect(r.lod).toEqual({ levels: 0, ratio: 0.5, screenHeights: [0.04] })
    expect(r.local).toMatchObject({ pivot: 'bottom-center', collider: 'capsule', flattenBottom: false })
    expect(r.scale).toMatchObject({ axis: 'height', meters: 1.75 })
    expect(r.unity).toMatchObject({ animationType: 'Human', staticFlags: [], generateLightmapUVs: false, textureMaxSize: 2048 })
  })

  it('building / pc_console / realistic', () => {
    const r = resolve(selection('building', 'pc_console', 'realistic'))
    expect(r.tris).toEqual({ min: 10000, target: 40000, max: 80000 })
    expect(r.topology).toBe('triangle')
    expect(r.texture).toMatchObject({ px: 4096, pbr: true, normalMap: true, delight: true })
    expect(r.texture.maps).toEqual(['baseColor', 'normal', 'mask', 'emissive?'])
    expect(r.lod).toEqual({ levels: 3, ratio: 0.5, screenHeights: [0.5, 0.2, 0.08, 0.02] })
    expect(r.local).toMatchObject({ pivot: 'bottom-center', collider: 'mesh-simplified', colliderMaxTris: 1000, flattenBottom: true, maxVertsPerMesh: null })
    expect(r.scale).toMatchObject({ axis: 'height', meters: 6.0 })
    expect(r.unity).toMatchObject({
      meshCompression: 'Off',
      generateLightmapUVs: true,
      staticFlags: ['ContributeGI', 'OccluderStatic', 'OccludeeStatic', 'ReflectionProbeStatic']
    })
  })
})

describe('resolvePreset rules', () => {
  it('scales the triangle target by the style', () => {
    // 2000 x 0.35 = 700, below the row minimum of 1000
    expect(resolve(selection('prop_medium', 'mobile_mid', 'lowpoly_flat')).tris).toEqual({ min: 700, target: 700, max: 3000 })
    expect(resolve(selection('prop_medium', 'mobile_mid', 'realistic')).tris).toEqual({ min: 1000, target: 2000, max: 3000 })
    expect(resolve(selection('character_humanoid', 'pc_console', 'anime_toon')).tris.target).toBe(40000)
  })

  it('derives a power-of-two texture size', () => {
    expect(resolve(selection('prop_small', 'mobile_low', 'realistic')).texture.px).toBe(256)
    expect(resolve(selection('prop_small', 'mobile_low', 'lowpoly_flat')).texture.px).toBe(64)
    expect(resolve(selection('prop_small', 'mobile_low', 'voxel')).texture.px).toBe(64)
    expect(resolve(selection('building', 'pc_console', 'voxel')).texture.px).toBe(1024)
    expect(resolve(selection('prop_medium', 'pc_console', 'realistic', { texturePx: 1500 })).texture.px).toBe(1024)
  })

  it('limits PC-only normal maps to PC and PC VR', () => {
    expect(resolve(selection('prop_medium', 'pc_console', 'stylized')).texture.normalMap).toBe(true)
    expect(resolve(selection('prop_medium', 'vr_pc', 'stylized')).texture.normalMap).toBe(true)
    expect(resolve(selection('prop_medium', 'mobile_high', 'stylized')).texture.normalMap).toBe(false)
    expect(resolve(selection('prop_medium', 'webgl', 'stylized')).texture.normalMap).toBe(false)
    const low = resolve(selection('prop_medium', 'mobile_low', 'realistic'))
    expect(low.texture).toMatchObject({ pbr: false, normalMap: false, maps: ['baseColor'] })
    expect(resolve(selection('prop_medium', 'pc_console', 'anime_toon')).texture).toMatchObject({ pbr: false, normalMap: false, maps: ['baseColor'], delight: true })
  })

  it('derives LOD levels from the triangle count', () => {
    expect(lodLevelCount(299, 3)).toBe(0)
    expect(lodLevelCount(300, 3)).toBe(1)
    expect(lodLevelCount(1499, 3)).toBe(1)
    expect(lodLevelCount(1500, 3)).toBe(2)
    expect(lodLevelCount(9999, 3)).toBe(2)
    expect(lodLevelCount(10000, 3)).toBe(3)
    expect(lodLevelCount(50000, 2)).toBe(2)
    expect(lodLevelCount(50000, 0)).toBe(0)
    expect(resolve(selection('vfx_mesh', 'pc_console', 'realistic')).lod.levels).toBe(0)
    expect(resolve(selection('food', 'mobile_low', 'realistic')).lod).toMatchObject({ levels: 0, screenHeights: [0.08] })
    expect(resolve(selection('prop_large', 'pc_console', 'realistic')).lod.levels).toBe(3)
  })

  it('asks for quads where the mesh deforms', () => {
    expect(resolve(selection('creature_quadruped', 'mobile_mid', 'realistic')).topology).toBe('quad')
    expect(resolve(selection('clothing_accessory', 'mobile_mid', 'realistic')).topology).toBe('triangle')
    expect(resolve(selection('character_humanoid', 'mobile_mid', 'realistic', { rig: false })).topology).toBe('triangle')
    expect(resolve(selection('prop_medium', 'mobile_mid', 'realistic', { quad: true })).topology).toBe('quad')
    expect(resolve(selection('character_humanoid', 'mobile_mid', 'realistic', { quad: false })).topology).toBe('triangle')
  })

  it('carries the asset profile into the result', () => {
    const creature = resolve(selection('creature_quadruped', 'pc_console', 'realistic'))
    expect(creature.rig).toMatchObject({ apply: true, kind: 'generic', pose: null })
    expect(creature.unity.animationType).toBe('Generic')
    expect(creature.local.collider).toBe('capsule-z')
    expect(resolve(selection('vehicle', 'pc_console', 'realistic')).parts).toBe(true)
    expect(resolve(selection('weapon', 'pc_console', 'realistic')).local).toMatchObject({ pivot: 'grip', collider: 'none', flattenBottom: false })
    const modular = resolve(selection('env_modular', 'pc_console', 'realistic'))
    expect(modular.local.pivot).toBe('grid-corner')
    expect(modular.scale.snapToGrid).toBe(0.5)
    expect(resolve(selection('foliage', 'pc_console', 'realistic')).local.collider).toBe('capsule-trunk')
    expect(resolve(selection('prop_small', 'pc_console', 'lowpoly_flat')).shading).toBe('flat')
    expect(resolve(selection('prop_small', 'pc_console', 'voxel')).shading).toBe('flat')
    expect(resolve(selection('prop_small', 'pc_console', 'stylized')).shading).toBe('smooth')
  })

  it('throws a validation failure for unknown ids', () => {
    const bad = { ...selection('prop_small', 'pc_console', 'realistic'), platform: 'switch' } as unknown as PresetSelection
    expect(() => resolve(bad)).toThrow(AppFailure)
    try {
      resolve(bad)
    } catch (thrown) {
      expect((thrown as AppFailure).error.kind).toBe('validation')
      expect((thrown as AppFailure).error.messageZh).toContain('目标平台')
    }
  })
})

describe('resolvePreset overrides', () => {
  it('keeps the range proportions around a user triangle target', () => {
    // row [1000, 2000, 3000]: ratios 0.5 / 1.5
    expect(resolve(selection('prop_medium', 'mobile_mid', 'stylized', { tris: 500 })).tris).toEqual({ min: 250, target: 500, max: 750 })
    const big = resolve(selection('prop_medium', 'mobile_mid', 'stylized', { tris: 100000 }))
    expect(big.tris).toEqual({ min: 50000, target: 100000, max: 150000 })
    expect(big.lod.levels).toBe(2)
    expect(resolve(selection('prop_medium', 'mobile_mid', 'stylized', { tris: 200 })).lod.levels).toBe(0)
  })

  it('applies the rig and parts switches', () => {
    const staticHero = resolve(selection('character_humanoid', 'pc_console', 'realistic', { rig: false }))
    expect(staticHero.rig).toMatchObject({ apply: false, kind: null, pose: null })
    expect(staticHero.lod.levels).toBe(2)
    expect(staticHero.local.flattenBottom).toBe(true)
    expect(staticHero.unity.animationType).toBe('None')

    const riggedProp = resolve(selection('prop_medium', 'pc_console', 'realistic', { rig: true }))
    expect(riggedProp.rig).toMatchObject({ apply: true, kind: 'generic', pose: null })
    expect(riggedProp.lod.levels).toBe(0)
    expect(riggedProp.unity).toMatchObject({ animationType: 'Generic', staticFlags: [] })

    expect(resolve(selection('vehicle', 'pc_console', 'realistic', { parts: false })).parts).toBe(false)
    expect(resolve(selection('prop_medium', 'pc_console', 'realistic', { parts: true })).parts).toBe(true)
  })

  it('uses a given size or the subtype default', () => {
    expect(resolve(selection('weapon', 'pc_console', 'realistic', { sizeMeters: 1.6, sizeSubtype: 'greatsword' })).scale).toMatchObject({
      meters: 1.6,
      source: 'user'
    })
    expect(resolve(selection('weapon', 'pc_console', 'realistic', { sizeMeters: 0.9, sizeSource: 'llm' })).scale).toMatchObject({ meters: 0.9, source: 'llm' })
    expect(resolve(selection('weapon', 'pc_console', 'realistic', { sizeSubtype: 'dagger' })).scale).toMatchObject({ meters: 0.35, source: 'type_default' })
    expect(resolve(selection('weapon', 'pc_console', 'realistic', { sizeSubtype: 'lightsaber' })).scale).toMatchObject({ meters: 1.0, source: 'type_default' })
    expect(resolve(selection('weapon', 'pc_console', 'realistic', { sizeSource: 'provider_auto' })).scale).toMatchObject({ meters: 1.0, source: 'provider_auto' })
    expect(resolve(selection('weapon', 'pc_console', 'realistic', { sizeMeters: 9 })).scale).toMatchObject({ meters: 9, min: 0.15, max: 2.5 })
  })
})
