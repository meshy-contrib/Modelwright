import { describe, expect, it } from 'vitest'
import type { ImageId } from '@shared/common'
import type { AssetTypeId } from '@shared/domain/preset'
import type { DirectorRequest } from '@shared/domain/prompt'
import type { Model3dProviderCatalog } from '@shared/domain/provider'
import { createPromptDirector } from '@main/core/director'
import type { PromptDirectorDeps } from '@main/core/director'
import type { DirectorOutput } from '@main/core/director/schema'
import { createPresetService } from '@main/core/presets'
import type { LlmContext, LlmProvider } from '@main/core/providers/llm/types'
import { fakeProvider, fakeRegistry, fakeSettings, fakeSettingsStore, silentLog, tripoLikeCatalog } from '../presets/fakes'

const answer: DirectorOutput = {
  brief_language: 'en',
  asset: { name_en: 'Knight', name_zh: '骑士', file_slug: 'knight', type: 'character', style: 'realistic_pbr', symmetry: 'bilateral', needs_rigging: true, size_meters: 1.8 },
  image: { prompt_en: 'a knight', prompt_zh: '一名骑士', negative_en: '', view: 'front', pose: 'a_pose', aspect_ratio: '3:4', background: 'white', want_turnaround: true },
  model3d: { prompt_en: 'knight, plate armour', negative_en: '' },
  params: { pipeline: 'image_to_3d', topology: 'quad', target_faces: 200_000, low_poly_mode: false, texture: true, pbr: true, texture_quality: 'standard', auto_rig: true },
  split_suggestions: [],
  warnings: [],
  image_reviews: []
}

/** Rigs to GLB, quads come as FBX only. */
function glbRigCatalog(): Model3dProviderCatalog {
  const base = tripoLikeCatalog()
  return { ...base, opCaps: { ...base.opCaps, rig: { ...base.opCaps.rig!, defaultOutFormat: 'glb' } } }
}

function directorFor(catalog: Model3dProviderCatalog, vision = true) {
  const base = fakeSettings()
  const settings = fakeSettingsStore({ ...base, llm: { ...base.llm, defaultProvider: 'openai-compat' } })
  const registry = fakeRegistry([fakeProvider(catalog)])
  const calls = { structured: 0 }
  const llm = {
    supportsVision: () => vision,
    structured: () => {
      calls.structured++
      return Promise.resolve({ data: answer, model: 'test-model', via: 'json_schema', repaired: false })
    }
  } as unknown as LlmProvider
  const deps: PromptDirectorDeps = {
    settings,
    providers: { catalog: registry.catalog, llm: () => llm, llmContext: () => ({ secrets: { get: () => Promise.resolve('key') } }) as unknown as LlmContext },
    library: { getImage: () => null, abs: (rel) => rel },
    presets: createPresetService({ settings, providers: registry }),
    log: silentLog
  }
  return { director: createPromptDirector(deps), calls }
}

function ask(patch: Partial<DirectorRequest> = {}): DirectorRequest {
  return { requestId: 'r1', brief: 'a knight', platform: 'pc_console', style: 'realistic', assetType: 'character_humanoid', provider: 'tripo', imageIds: [], mode: 'offline', ...patch }
}

describe('prompt director', () => {
  it('suggests triangles for a rigged model whose quads would be FBX', async () => {
    const { director } = directorFor(glbRigCatalog())
    expect((await director.direct(ask())).params.topology).toBe('triangle')
    const answered = await director.direct(ask({ mode: 'llm' }))
    expect(answered.source).toBe('llm')
    expect(answered.params.topology).toBe('triangle')
  })

  it('limits a quad suggestion by the triangle range of the model', async () => {
    // at most 150 000 quads or 1.5 M triangles
    const { director } = directorFor(tripoLikeCatalog())
    expect((await director.direct(ask({ mode: 'llm' }))).params).toMatchObject({ topology: 'quad', targetFaces: 200_000 })
  })

  it('suggests detailed textures from 4096 px', async () => {
    const { director } = directorFor(tripoLikeCatalog())
    expect((await director.direct(ask({ assetType: 'weapon' }))).params.textureQuality).toBe('standard')
    expect((await director.direct(ask({ assetType: 'building' }))).params.textureQuality).toBe('detailed')
  })

  it('refuses an image review when the LLM takes no images', async () => {
    const { director, calls } = directorFor(tripoLikeCatalog(), false)
    const imageIds: ImageId[] = ['img_00000000000000000001']
    await expect(director.direct(ask({ brief: '', imageIds, mode: 'llm' }))).rejects.toMatchObject({ error: { kind: 'validation' } })
    expect(calls.structured).toBe(0)
    const described = await director.direct(ask({ imageIds, mode: 'llm' }))
    expect(described.warnings.map((w) => w.message.zh).join()).toContain('视觉模型')
    expect(calls.structured).toBe(1)
  })

  it('warns offline about a brief that stays untranslated', async () => {
    const { director } = directorFor(tripoLikeCatalog())
    const kept = async (brief: string): Promise<boolean> => (await director.direct(ask({ brief }))).warnings.some((w) => w.message.zh.includes('保留原文'))
    expect(await kept('りんご')).toBe(true)
    expect(await kept('木の椅子')).toBe(true)
    expect(await kept('')).toBe(false)
  })

  it('takes the size of a subtype from whole words only', async () => {
    const { director } = directorFor(tripoLikeCatalog())
    const subtypeOf = async (brief: string, assetType: AssetTypeId): Promise<string | null> => (await director.direct(ask({ brief, assetType }))).asset.sizeSubtype
    expect(await subtypeOf('cargo ship', 'vehicle')).toBeNull()
    expect(await subtypeOf('crossbow', 'weapon')).toBeNull()
    expect(await subtypeOf('a jacket that glows', 'clothing_accessory')).toBeNull()
    expect(await subtypeOf('two red cars', 'vehicle')).toBe('car')
    expect(await subtypeOf('one big_tree, no bush', 'foliage')).toBe('big_tree')
  })

  it('guesses the asset type of Japanese briefs offline', async () => {
    const { director } = directorFor(tripoLikeCatalog())
    const typeOf = async (brief: string): Promise<string> => (await director.direct(ask({ brief, assetType: null }))).asset.assetType
    expect(await typeOf('木の椅子')).toBe('furniture')
    expect(await typeOf('騎士の剣')).toBe('weapon')
    expect(await typeOf('战斗机')).not.toBe('furniture')
  })
})
