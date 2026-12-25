import { describe, expect, it } from 'vitest'
import { STYLE_PROFILES } from '@shared/data/presets'
import type { Folder } from '@shared/domain/asset'
import type { GenerateJobRequest } from '@shared/domain/job'
import { NO_POSTPROCESS_OVERRIDES } from '@shared/domain/postprocess'
import type { PreflightAcks, PreflightReport } from '@shared/domain/preflight'
import { NO_PRESET_TABLE_OVERRIDES } from '@shared/domain/preset'
import type { Model3dProviderCatalog } from '@shared/domain/provider'
import type { PreflightInput } from '@main/core/preflight/types'
import { fakeSettings, params, plainCatalog, selection, tripoLikeCatalog } from '../presets/fakes'
import { asset, generateRequest, harness, modelOpRequest, PROJECT, row, version } from './helpers'

const RIGHTS: PreflightAcks = { costAmount: null, contentRights: true }

function input(request: PreflightInput['request'], patch: Partial<PreflightInput> = {}): PreflightInput {
  return { request, imageFindings: [], director: null, ...patch }
}

const failing = (report: PreflightReport): string[] => report.checks.filter((c) => c.status === 'fail').map((c) => `${c.id}:${c.severity}`)

function oneClick(patch: Partial<ReturnType<typeof fakeSettings>['defaults']> = {}): ReturnType<typeof fakeSettings> {
  const base = fakeSettings()
  return { ...base, defaults: { ...base.defaults, contentRightsAcknowledged: true, confirmCostAboveCredits: 200, ...patch } }
}

/** Low-poly mode without a numeric face control (like Hunyuan LowPoly), with a rig op. */
function uncontrolledWithRig(): Model3dProviderCatalog {
  const base = plainCatalog()
  const rig = tripoLikeCatalog().opCaps.rig!
  return {
    ...base,
    ops: [...base.ops, 'rig'],
    opCaps: { ...base.opCaps, rig: { ...rig, models: [], skeletons: ['provider'], source: { ...rig.source, taskOps: ['text_to_3d', 'image_to_3d', 'multiview_to_3d', 'texture'] } } }
  }
}

const textPrompt = (prompt: string): GenerateJobRequest['input'] => ({ mode: 'text', prompt, negativePrompt: null })

function fixedPrompt(report: PreflightReport): string {
  const fixed = report.fixedRequest
  return fixed.kind === 'generate' && fixed.input.mode === 'text' ? fixed.input.prompt : ''
}

describe('submission checks', () => {
  it('accepts a request that only has a warning', async () => {
    const h = harness({ settings: oneClick() })
    const request = generateRequest(h, null, { params: params('hd-2.5', { targetFaces: 30_000 }) })
    const report = await h.preflight.run(input(request))
    expect(failing(report)).toEqual(['PF-CFG-06:warn'])
    expect(report.blocking).toBe(0)
    await expect(h.preflight.assertSubmittable(request)).resolves.toBeUndefined()
  })

  it('rejects failed checks, unconfirmed cost and missing rights', async () => {
    const h = harness({ settings: oneClick() })
    await expect(h.preflight.assertSubmittable(generateRequest(h, null, { params: params('latest') }))).rejects.toMatchObject({
      error: { kind: 'validation', details: { checks: ['param:model_unknown'] } }
    })
    const pricey = harness({ settings: oneClick({ confirmCostAboveCredits: 10 }) })
    await expect(pricey.preflight.assertSubmittable(generateRequest(pricey))).rejects.toMatchObject({ error: { kind: 'validation', details: { checks: ['PF-ACC-03'] } } })
    await expect(pricey.preflight.assertSubmittable(generateRequest(pricey, undefined, { acks: { costAmount: 50, contentRights: false } }))).resolves.toBeUndefined()
    const fresh = harness({ settings: oneClick({ contentRightsAcknowledged: false }) })
    await expect(fresh.preflight.assertSubmittable(generateRequest(fresh))).rejects.toMatchObject({ error: { kind: 'validation', details: { checks: ['PF-ACC-04'] } } })
    await expect(fresh.preflight.assertSubmittable(generateRequest(fresh, undefined, { acks: RIGHTS }))).resolves.toBeUndefined()
  })
})

describe('PF-CFG-02 triangle budget', () => {
  it('only informs when a rigged model takes no face count', async () => {
    const loose = harness({ catalog: uncontrolledWithRig(), settings: oneClick() })
    const rigged = generateRequest(loose, selection('character_humanoid', 'mobile_mid', 'realistic', { quad: false }))
    expect(rigged.postprocess).toEqual({ overrides: NO_POSTPROCESS_OVERRIDES })
    const report = await loose.preflight.run(input(rigged))
    expect(row(report, 'PF-CFG-02')).toMatchObject({ status: 'fail', severity: 'info', value: null, autoFix: null })
    const unrigged = generateRequest(loose, selection('character_humanoid', 'mobile_mid', 'realistic', { quad: false, rig: false }))
    expect(row(await loose.preflight.run(input(unrigged)), 'PF-CFG-02').status).toBe('pass')

    // 5000 quads = 10 000 triangles, budget 15 000
    const tight = harness({ settings: oneClick() })
    const hero = generateRequest(tight, selection('character_humanoid', 'mobile_mid', 'realistic'))
    expect(hero.chain.map((c) => c.op)).toEqual(['rig'])
    expect(row(await tight.preflight.run(input(hero)), 'PF-CFG-02')).toMatchObject({ status: 'pass', value: 10000 })
  })
})

describe('PF-CFG-04 real-world size', () => {
  it('warns when the model cannot estimate a size', async () => {
    const h = harness({ catalog: plainCatalog(), settings: oneClick() })
    const auto = selection('building', 'pc_console', 'realistic', { sizeSource: 'provider_auto' })
    const request = generateRequest(h, auto)
    expect(request.params.autoSize).toBe(false)
    expect(row(await h.preflight.run(input(request)), 'PF-CFG-04')).toMatchObject({ status: 'fail', severity: 'warn', autoFix: { kind: 'navigate', target: 'preset' } })
    const typed = { ...request, postprocess: { overrides: { ...NO_POSTPROCESS_OVERRIDES, sizeMeters: 9 } } }
    expect(row(await h.preflight.run(input(typed)), 'PF-CFG-04')).toMatchObject({ status: 'pass', value: 9 })
    const capable = harness({ settings: oneClick() })
    const estimated = generateRequest(capable, selection('prop_medium', 'mobile_mid', 'stylized', { sizeSource: 'provider_auto' }))
    expect(estimated.params.autoSize).toBe(true)
    expect(row(await capable.preflight.run(input(estimated)), 'PF-CFG-04').status).toBe('pass')
  })

  it('checks the size typed for post-processing', async () => {
    const h = harness({ settings: oneClick() })
    const request = generateRequest(h, undefined, { postprocess: { overrides: { ...NO_POSTPROCESS_OVERRIDES, sizeMeters: 40 } } })
    expect(row(await h.preflight.run(input(request)), 'PF-CFG-04')).toMatchObject({ status: 'fail', severity: 'warn', value: 40 })
  })

  it('accepts the size of an existing version', async () => {
    const h = harness({ versions: [version()], settings: oneClick() })
    const op = { op: 'rig', rigType: 'biped', skeleton: 'provider', outFormat: 'fbx', heightMeters: null, model: 'rig-2.5', extra: {} } as const
    const stage = { preset: selection('character_humanoid', 'mobile_mid', 'realistic', { sizeSource: 'provider_auto' }), overrides: NO_POSTPROCESS_OVERRIDES }
    const report = await h.preflight.run(input(modelOpRequest(op, { postprocess: stage })))
    expect(row(report, 'PF-CFG-04').status).toBe('pass')
  })
})

describe('PF-CFG-05 delivery path', () => {
  it('counts the library folder of the asset', async () => {
    const settings = oneClick()
    const naming = { ...settings.naming, folderPattern: '{Folder}/{Slug}', maxPathLength: 80 }
    const folder: Folder = { id: 'fld_00000000000000000001', name: null, slug: 'LongFolderName'.repeat(4), system: null, coverImageId: null, coverUrl: null, count: 1, createdAt: '2026-10-04T08:00:00.000Z', updatedAt: '2026-10-04T08:00:00.000Z' }
    const inFolder = asset({ folderId: folder.id })
    const h = harness({ settings: { ...settings, naming }, folders: [folder], assets: [inFolder] })
    const request = generateRequest(h, undefined, { deliver: { projectPath: PROJECT, options: settings.unity.delivery } })
    expect(row(await h.preflight.run(input(request)), 'PF-CFG-05').status).toBe('pass')
    const again = { ...request, targetAssetId: inFolder.id }
    expect(row(await h.preflight.run(input(again)), 'PF-CFG-05').status).toBe('fail')
  })

  it('counts the engine name when the folder pattern comes out empty', async () => {
    const settings = oneClick()
    const naming = { ...settings.naming, folderPattern: '{Folder}', maxPathLength: 60 }
    const h = harness({ settings: { ...settings, naming } })
    const request = generateRequest(h, undefined, { deliver: { projectPath: PROJECT, options: settings.unity.delivery } })
    expect(row(await h.preflight.run(input(request)), 'PF-CFG-05')).toMatchObject({ status: 'fail', value: 'Assets/Modelwright/WoodenBarrel/WoodenBarrel.modelwright.json.meta'.length })
  })
})

describe('PF-ACC-03 cost estimate', () => {
  const broken = {
    cost: () => {
      throw new Error('price table lookup failed')
    }
  }

  it('blocks a failed estimate until the user confirms', async () => {
    const h = harness({ settings: oneClick(), provider: broken })
    const report = await h.preflight.run(input(generateRequest(h)))
    expect(report.cost).toBeNull()
    expect(row(report, 'PF-ACC-03')).toMatchObject({ status: 'fail', severity: 'block', autoFix: { kind: 'acknowledge' } })
    expect(report.blocking).toBe(1)
    await expect(h.preflight.assertSubmittable(generateRequest(h))).rejects.toMatchObject({ error: { kind: 'validation', details: { checks: ['PF-ACC-03'] } } })

    const confirmed = generateRequest(h, undefined, { acks: { costAmount: 0, contentRights: false } })
    const again = await h.preflight.run(input(confirmed))
    expect(row(again, 'PF-ACC-03').status).toBe('pass')
    expect(again.blocking).toBe(0)
    await expect(h.preflight.assertSubmittable(confirmed)).resolves.toBeUndefined()
  })
})

describe('PF-ACC-01 account balance', () => {
  it('blocks a rejected key unless the provider reports a balance', async () => {
    const silent = harness({ catalog: plainCatalog(), settings: oneClick(), keyRejected: true })
    const report = await silent.preflight.run(input(generateRequest(silent)))
    expect(row(report, 'PF-ACC-01')).toMatchObject({ status: 'fail', autoFix: { target: 'settings.keys' } })
    await expect(silent.preflight.assertSubmittable(generateRequest(silent))).rejects.toMatchObject({ error: { kind: 'auth' } })

    const answering = harness({ settings: oneClick(), keyRejected: true })
    expect(row(await answering.preflight.run(input(generateRequest(answering))), 'PF-ACC-01').status).toBe('pass')
  })

  it('caches a sufficient balance for 60 s and a low one for 15 s', async () => {
    let balance = 20
    const h = harness({ settings: oneClick(), provider: { balance: () => balance } })
    const request = generateRequest(h)
    expect(row(await h.preflight.run(input(request)), 'PF-ACC-01')).toMatchObject({ status: 'fail', value: 20 })
    await h.preflight.run(input(request))
    expect(h.calls.balance).toBe(1)
    balance = 500
    h.clock.advance(16_000)
    expect(row(await h.preflight.run(input(request)), 'PF-ACC-01')).toMatchObject({ status: 'pass', value: 500 })
    expect(h.calls.balance).toBe(2)
    h.clock.advance(45_000)
    await h.preflight.run(input(request))
    expect(h.calls.balance).toBe(2)
    h.clock.advance(16_000)
    await h.preflight.run(input(request))
    expect(h.calls.balance).toBe(3)
  })

  it('forgetBalance refreshes the balance on the next run', async () => {
    let balance = 5000
    const h = harness({ settings: oneClick(), provider: { balance: () => balance } })
    const request = generateRequest(h)
    const first = await h.preflight.run(input(request))
    expect(first.balance?.available).toBe(5000)
    balance = 4960
    h.clock.advance(5_000)
    const stale = await h.preflight.run(input(request))
    expect([stale.balance?.available, h.calls.balance]).toEqual([5000, 1])
    h.preflight.forgetBalance(request.provider)
    const fresh = await h.preflight.run(input(request))
    expect([fresh.balance?.available, h.calls.balance]).toEqual([4960, 2])
    expect(fresh.balanceAfter).toBe(4960 - fresh.cost!.max)
    h.preflight.forgetBalance('meshy')
    await h.preflight.run(input(request))
    expect(h.calls.balance).toBe(2)
  })
})

describe('prompt checks', () => {
  it('removes emoji and keeps other symbols', async () => {
    const h = harness({ settings: oneClick() })
    const cp = String.fromCodePoint
    const family = cp(0x1f468, 0x200d, 0x1f469, 0x200d, 0x1f467)
    const heartOnFire = cp(0x2764, 0xfe0f, 0x200d, 0x1f525)
    const england = cp(0x1f3f4, 0xe0067, 0xe0062, 0xe0065, 0xe006e, 0xe0067, 0xe007f)
    const prompt = `Acme${cp(0xa9)} crate${cp(0x2122)} ${family} ${heartOnFire} ${england} no. 2${cp(0xfe0f, 0x20e3)} ${cp(0x2192)} 10 kg`
    const report = await h.preflight.run(input(generateRequest(h, undefined, { input: textPrompt(prompt) })))
    expect(fixedPrompt(report)).toBe(`Acme${cp(0xa9)} crate${cp(0x2122)} no. 2 ${cp(0x2192)} 10 kg`)
    expect(row(report, 'PF-TXT-02')).toMatchObject({ status: 'pass', autoFix: { kind: 'param' } })

    const plain = generateRequest(h, undefined, { input: textPrompt(`a wooden barrel ${cp(0xa9)} 2026, 100% oak`) })
    expect((await h.preflight.run(input(plain))).fixedRequest).toEqual(plain)

    // block reserved for future emoji (U+1FC00–U+1FFFD)
    const future = await h.preflight.run(input(generateRequest(h, undefined, { input: textPrompt(`a crate ${cp(0x1fc00)}${cp(0x1fffd)} of oak`) })))
    expect(fixedPrompt(future)).toBe('a crate of oak')
  })

  it('recognises the style fragment in both languages', async () => {
    const h = harness({ settings: oneClick() })
    const lowPoly = selection('prop_medium', 'mobile_mid', 'lowpoly_flat')
    const style = async (hh: typeof h, prompt: string, sel = lowPoly): Promise<string> => row(await hh.preflight.run(input(generateRequest(hh, sel, { input: textPrompt(prompt) }))), 'PF-TXT-03').status
    expect(await style(h, '一个木桶，低多边形，平面着色')).toBe('pass')
    expect(await style(h, 'a barrel, Low Poly, flat shaded')).toBe('pass')
    expect(await style(h, 'a wooden barrel')).toBe('fail')
    expect(await style(h, 'a barrel, voxel art')).toBe('fail')

    const stylized = STYLE_PROFILES.find((s) => s.id === 'stylized')!
    const edited = harness({
      settings: {
        ...oneClick(),
        presetOverrides: { ...NO_PRESET_TABLE_OVERRIDES, styles: { stylized: { ...stylized, promptEn: 'claymation, soft studio light', promptZh: '黏土动画风格，柔和棚拍光' } } }
      }
    })
    const clay = selection('prop_medium', 'mobile_mid', 'stylized')
    expect(await style(edited, 'a barrel, claymation, soft studio light', clay)).toBe('pass')
    expect(await style(edited, '一个木桶，黏土动画风格', clay)).toBe('pass')
    expect(await style(h, 'a barrel, claymation', clay)).toBe('fail')
  })
})
