// @vitest-environment happy-dom

import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ImageId, JobId } from '@shared/common'
import { NO_PRESET_OVERRIDES } from '@shared/domain/preset'
import type { AssetTypeId, PresetSelection } from '@shared/domain/preset'
import type { ChainOpSpec } from '@shared/domain/provider'
import type { AppSettings, OneClickOptions } from '@shared/domain/settings'
import type { GenerateSeed } from '@/features/workspace/store'
import type { Plan } from '@/features/workspace/generate/usePlan'

const lab = vi.hoisted(() => ({ invoke: vi.fn(), prepareStored: vi.fn() }))
vi.mock('@/ipc/client', async (original) => ({ ...(await original<typeof import('@/ipc/client')>()), invoke: lab.invoke }))
vi.mock('@/features/flows', () => ({}))
vi.mock('@/features/imageprep', () => ({ adoptStored: vi.fn(), discardImages: vi.fn(), forgetOwnership: vi.fn(), forgetSessions: vi.fn(), prepareStoredImage: lab.prepareStored }))

const { draftSteps, recipeChainChoice } = await import('@/features/workspace/generate/chain')
const { applySeed } = await import('@/features/workspace/generate/seed')
const { keptRows } = await import('@/features/workspace/generate/simpleKept')
const { savePreset, useDraft } = await import('@/features/workspace/generate/store')
const { useSettingsStore } = await import('@/stores/settings')
const { resetAllStores } = await import('@/stores/registry')

const preset = (assetType: AssetTypeId): PresetSelection => ({ assetType, platform: 'pc_console', style: 'realistic', overrides: { ...NO_PRESET_OVERRIDES } })
const library: OneClickOptions = { enabled: false, postprocess: true, deliver: true, projectPath: null }
const settings = (change: { provider?: string; assetType?: AssetTypeId; oneClick?: Partial<OneClickOptions> } = {}): AppSettings =>
  ({
    model3d: { defaultProvider: change.provider ?? 'tripo' },
    defaults: { preset: preset(change.assetType ?? 'prop_medium'), oneClick: { ...library, ...change.oneClick } }
  }) as unknown as AppSettings
const change = (next: AppSettings): void => useSettingsStore.getState().apply(next)

beforeEach(() => {
  resetAllStores()
  change(settings())
})

describe('defaults changed on another page', () => {
  it('uses the new default service and drops parameters of the previous one', () => {
    useDraft.setState({ provider: 'tripo', providerForOne: 'hunyuan', paramEdits: { model: 'hy-3d-3.1' } })
    change(settings({ provider: 'meshy' }))
    expect(useDraft.getState()).toMatchObject({ provider: null, providerForOne: null, paramEdits: {} })
  })

  it('uses the type chosen last', () => {
    useDraft.getState().setSelection(preset('weapon'))
    change(settings({ assetType: 'furniture' }))
    expect(useDraft.getState().selection).toBeNull()
  })

  it('keeps a type picked while the previous one is being stored', async () => {
    lab.invoke.mockImplementation(async () => {
      useDraft.getState().setSelection(preset('vehicle'))
      return settings({ assetType: 'weapon' })
    })
    await savePreset(preset('weapon'))
    expect(useDraft.getState().selection?.assetType).toBe('vehicle')
  })

  it('takes over only the one-click option that changed', () => {
    useDraft.setState({ oneClick: { ...library, enabled: true, postprocess: false } })
    change(settings({ oneClick: { projectPath: 'D:/Game' } }))
    expect(useDraft.getState().oneClick).toEqual({ enabled: true, postprocess: false, deliver: true, projectPath: 'D:/Game' })
  })
})

describe('settings for one asset', () => {
  const plan = {
    settings: settings(),
    selection: preset('prop_medium'),
    configured: ['tripo', 'meshy'],
    provider: 'meshy',
    catalog: { models: [{ faces: { min: 100, max: 2_000_000 }, features: [], textureSizes: [4096], ops: ['image_to_3d'] }] },
    op: 'image_to_3d'
  } as unknown as Plan

  it('drops one-asset settings on submission, also after another platform was picked', async () => {
    await applySeed({ kind: 'intent', intent: 'hd' }, plan, null)
    const { selection, setSelection, submitted } = useDraft.getState()
    expect(selection?.overrides.quad).toBe(false)
    setSelection({ ...selection!, platform: 'mobile_mid' })
    submitted('job_a' as JobId)
    expect(useDraft.getState()).toMatchObject({ selection: null, selectionRemembered: true })
  })

  it('drops one-asset settings when a sentence is entered on Home', async () => {
    await applySeed({ kind: 'intent', intent: 'hd' }, plan, null)
    await applySeed({ kind: 'text', prompt: '木椅' }, plan, null)
    expect(useDraft.getState()).toMatchObject({ prompt: '木椅', selection: null })
  })

  it('takes service, name, type and project from the card on Home', async () => {
    lab.invoke.mockResolvedValue({ images: [{ id: 'img_a' }] })
    lab.prepareStored.mockResolvedValue({ source: null, prepared: { id: 'img_a' }, findings: [] })
    useDraft.setState({ provider: 'meshy', paramEdits: { texture: false } })
    const seed: GenerateSeed = { kind: 'image', imageId: 'img_a' as ImageId, name: '紫色药水', selection: preset('character_humanoid'), deliverTo: 'D:/Game' }
    await applySeed(seed, plan, null)
    expect(useDraft.getState()).toMatchObject({
      mode: 'image',
      providerForOne: 'tripo',
      name: '紫色药水',
      selection: { assetType: 'character_humanoid' },
      paramEdits: {},
      oneClick: null,
      oneClickForOne: { enabled: true, projectPath: 'D:/Game' }
    })
    useDraft.getState().submitted('job_a' as JobId)
    expect(useDraft.getState()).toMatchObject({ provider: 'meshy', providerForOne: null, selection: null, oneClickForOne: null })
  })

  it('ignores a picture that a later start overtook', async () => {
    let answer = (_: unknown): void => {}
    lab.invoke.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    lab.prepareStored.mockClear()
    const picture = applySeed({ kind: 'image', imageId: 'img_a' as ImageId, name: '紫色药水', selection: preset('prop_medium'), deliverTo: null }, plan, null)
    await applySeed({ kind: 'text', prompt: '木椅' }, plan, null)
    answer({ images: [{ id: 'img_a' }] })
    await picture
    expect(lab.prepareStored).not.toHaveBeenCalled()
    expect(useDraft.getState()).toMatchObject({ mode: 'text', prompt: '木椅', image: null })
  })

  it('drops one-asset settings when the input is cleared for the next asset', () => {
    useDraft.setState({ prompt: '铁剑', providerForOne: 'hunyuan', selection: preset('weapon'), selectionRemembered: false, paramEdits: { texture: false }, oneClickForOne: library })
    useDraft.getState().clearInput()
    expect(useDraft.getState()).toMatchObject({ prompt: '', providerForOne: null, selection: null, selectionRemembered: true, paramEdits: {}, oneClickForOne: null })
  })

  it('drops the suggested size after the submission but keeps the type', () => {
    useDraft.getState().setSelection({ ...preset('furniture'), overrides: { ...NO_PRESET_OVERRIDES, tris: 5000, sizeSubtype: 'chair', sizeSource: 'llm' } })
    useDraft.getState().submitted('job_a' as JobId)
    expect(useDraft.getState().selection).toEqual({ ...preset('furniture'), overrides: { ...NO_PRESET_OVERRIDES, tris: 5000 } })
  })

  it('keeps a switch moved by hand for the next asset', () => {
    useDraft.setState({ oneClickForOne: { ...library, enabled: true, projectPath: 'D:/Game' } })
    useDraft.getState().setOneClick({ postprocess: false }, library)
    useDraft.getState().submitted('job_a' as JobId)
    expect(useDraft.getState()).toMatchObject({ oneClick: { ...library, postprocess: false }, oneClickForOne: null })
  })
})

describe('follow-up steps', () => {
  const rig = { op: 'rig', rigType: 'biped' } as ChainOpSpec
  const convert = { op: 'convert', quad: true } as ChainOpSpec

  it('keeps a removed step removed when another type changes the order', () => {
    useDraft.getState().toggleChain('rig')
    expect(draftSteps([rig], useDraft.getState())).toEqual([])
    expect(draftSteps([convert, rig], useDraft.getState())).toEqual([convert])
  })

  it('keeps the parameters of a recipe step for its own type', () => {
    const own = { ...rig, model: 'v1.0' } as ChainOpSpec
    const { removed, kept } = recipeChainChoice([own], [convert, rig], true)
    expect(removed).toEqual(['convert'])
    useDraft.setState({ selection: preset('character_humanoid'), chainKept: kept })
    expect(draftSteps([rig], useDraft.getState())).toEqual([own])
    useDraft.getState().setSelection(preset('creature_quadruped'))
    expect(draftSteps([rig], useDraft.getState())).toEqual([rig])
  })
})

it('keeps typed text over a restart', async () => {
  useDraft.getState().patch({ mode: 'text', prompt: '一把旧木椅', batchPrompts: '铁剑\n木箱' })
  vi.resetModules()
  const { useDraft: restarted } = await import('@/features/workspace/generate/store')
  expect(restarted.getState()).toMatchObject({ mode: 'text', prompt: '一把旧木椅', batchPrompts: '铁剑\n木箱' })
})

it('lists a typed name and a service other than the default one', () => {
  const input = { otherProvider: false, chain: [], rigByDefault: false, overrides: NO_PRESET_OVERRIDES, postprocess: true, targetAssetId: null, paramEdits: {}, extraEdits: {}, mode: 'image', negativePrompt: '', name: null, slug: null }
  expect(keptRows({ ...input, otherProvider: true })).toEqual([{ id: 'provider' }])
  expect(keptRows({ ...input, name: '铁剑' })).toEqual([{ id: 'name', name: '铁剑' }])
  expect(keptRows(input)).toEqual([])
})
