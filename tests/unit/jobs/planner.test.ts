import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AppFailure, appError } from '@shared/common'
import type { VersionId } from '@shared/common'
import type { JobRequest } from '@shared/domain/job'
import { CLOUD_STEP_KINDS } from '@shared/domain/job'
import { NO_POSTPROCESS_OVERRIDES } from '@shared/domain/postprocess'
import type { ProviderConfigStatus } from '@shared/domain/provider'
import { createJobPlanner } from '@main/core/jobs/planner'
import type { EnginePlanner } from '@main/core/jobs/planner'
import { ANIMATE, CONVERT_FBX, DELIVERY_OPTIONS, PRESET, PROJECT, RIG, TEXTURE, World, generate, oneClick } from './helpers/world'

let world: World
let status: ProviderConfigStatus[] | null
let planner: EnginePlanner

beforeEach(() => {
  world = new World()
  status = null
  planner = createJobPlanner({
    library: world.library,
    providers: {
      model3d: (id) => {
        if (id !== world.cloud.id) throw new AppFailure(appError('unsupported', `Unknown provider ${id}`))
        return world.cloud.provider()
      }
    },
    providerStatus: () => status
  })
})

afterEach(() => {
  world.dispose()
})

function kinds(request: JobRequest): string[] {
  return planner.plan(request).steps.map((s) => s.kind)
}

function expectFailure(run: () => unknown, kind: string): void {
  try {
    run()
  } catch (error) {
    expect(error).toBeInstanceOf(AppFailure)
    expect((error as AppFailure).error.kind).toBe(kind)
    expect((error as AppFailure).error.messageZh).toBeTruthy()
    return
  }
  throw new Error(`expected a ${kind} failure`)
}

async function generatedVersion(): Promise<VersionId> {
  const run = await world.boot()
  const job = await run.engine.create(generate())
  const done = await world.untilStatus(run, job.id, 'succeeded')
  await run.engine.stop()
  const id = done.versionIds[0]
  if (id === undefined) throw new Error('no version')
  return id
}

describe('generate jobs', () => {
  it('plans text generation without an upload', () => {
    const planned = planner.plan(generate())
    expect(planned.steps.map((s) => s.kind)).toEqual(['generate', 'download', 'thumbnail'])
    expect(planned.title).toBe('Wooden Chair')
    expect(planned.cost).toMatchObject({ amount: 20, unit: 'credits', basis: 'list_price' })
    expect(planned.steps[0]?.estimatedCredits).toBe(20)
    expect(planned.steps[0]?.cloud?.request).toMatchObject({ op: 'text_to_3d', prompt: 'a wooden chair', provider: 'tripo' })
  })

  it('adds an upload for image and multiview inputs', () => {
    const front = world.library.addImage('front')
    const back = world.library.addImage('back')
    const image = planner.plan(generate({ input: { mode: 'image', imageId: front.id } }))
    expect(image.steps.map((s) => s.kind)).toEqual(['upload', 'generate', 'download', 'thumbnail'])
    expect(image.steps[1]?.cloud?.request).toMatchObject({ op: 'image_to_3d', image: { kind: 'library', imageId: front.id } })
    const multiview = planner.plan(generate({ input: { mode: 'multiview', views: { front: front.id, back: back.id } } }))
    expect(multiview.steps[1]?.cloud?.request).toMatchObject({
      op: 'multiview_to_3d',
      views: { front: { kind: 'library', imageId: front.id }, back: { kind: 'library', imageId: back.id } }
    })
  })

  it('plans a download after every cloud step', () => {
    const planned = planner.plan(oneClick({ chain: [TEXTURE, RIG, ANIMATE, CONVERT_FBX] }))
    const steps = planned.steps
    expect(steps.map((s) => s.kind)).toEqual([
      'generate',
      'download',
      'texture',
      'download',
      'rig',
      'download',
      'animate',
      'download',
      'convert',
      'download',
      'postprocess',
      'thumbnail',
      'deliver'
    ])
    steps.forEach((step, i) => {
      if ((CLOUD_STEP_KINDS as readonly string[]).includes(step.kind)) {
        expect(steps[i + 1]?.kind).toBe('download')
        expect(step.cloud).not.toBeNull()
      } else {
        expect(step.cloud).toBeNull()
      }
    })
    for (const step of steps.slice(2)) {
      const request = step.cloud?.request
      if (request !== undefined && 'source' in request) expect(request.source).toEqual({ kind: 'previous' })
    }
    expect(planned.cost?.amount).toBe(20 + 10 + 25 + 10 + 5)
    expect(planned.cost?.lines).toHaveLength(5)
    const rules = world.cloud.validateCalls.map((c) => [c.request.op, c.upstream?.op ?? null, c.upstream?.rigged ?? null])
    expect(rules).toEqual([
      ['text_to_3d', null, null],
      ['texture', 'text_to_3d', false],
      ['rig', 'texture', false],
      ['animate', 'rig', true],
      ['convert', 'animate', true]
    ])
  })

  it('plans the request as the provider validated it', () => {
    world.cloud.validateWith = (request) =>
      request.op === 'text_to_3d'
        ? {
            ok: true,
            request: { ...request, params: { ...request.params, targetFaces: 20_000 } },
            issues: [
              {
                code: 'faces_clamped',
                severity: 'info',
                path: 'params.targetFaces',
                message: { zh: '面数已调整为 20000', en: 'Face count clamped to 20000', ja: 'Face count clamped to 20000' },
                fix: { from: 500_000, to: 20_000 }
              }
            ]
          }
        : null
    const planned = planner.plan(generate({ params: { ...generate().params, targetFaces: 500_000 } }))
    expect(planned.steps[0]?.cloud?.request).toMatchObject({ params: { targetFaces: 20_000 } })
  })

  it('rejects blocked requests, unknown providers and missing access', () => {
    world.cloud.validateWith = (request) => ({
      ok: false,
      request,
      issues: [{ code: 'parts_excludes_texture', severity: 'block', path: 'params.parts', message: { zh: '分件生成不能同时生成贴图', en: 'Parts cannot be combined with texture', ja: 'Parts cannot be combined with texture' }, fix: null }]
    })
    try {
      planner.plan(generate())
      throw new Error('expected a failure')
    } catch (error) {
      expect(error).toBeInstanceOf(AppFailure)
      expect((error as AppFailure).error).toMatchObject({ kind: 'validation', message: 'Parts cannot be combined with texture', messageZh: '分件生成不能同时生成贴图' })
    }
    world.cloud.validateWith = null

    expectFailure(() => planner.plan(generate({ provider: 'meshy' })), 'validation')

    const ref = { family: 'model3d', id: 'tripo' } as const
    const base = { ref, label: { zh: 'x', en: 'x', ja: 'x' }, keyRejected: false, credentials: ['key'], keyHint: null, region: null, baseUrl: null }
    status = [{ ...base, configured: false, ops: [], models: null }]
    expectFailure(() => planner.plan(generate()), 'auth')
    status = [{ ...base, configured: true, ops: ['text_to_3d', 'image_to_3d'], models: null }]
    expect(kinds(generate())).toEqual(['generate', 'download', 'thumbnail'])
    expectFailure(() => planner.plan(generate({ chain: [RIG] })), 'auth')
    status = [{ ...base, configured: true, ops: null, models: ['other-model'] }]
    expectFailure(() => planner.plan(generate()), 'auth')
  })
})

describe('other job kinds', () => {
  it('plans a model op with the facts of its version', async () => {
    const versionId = await generatedVersion()
    world.cloud.validateCalls = []
    const planned = planner.plan({
      kind: 'modelOp',
      provider: 'tripo',
      versionId,
      op: RIG,
      postprocess: { preset: null, overrides: NO_POSTPROCESS_OVERRIDES },
      deliver: { projectPath: PROJECT, options: DELIVERY_OPTIONS },
      acks: null
    })
    expect(planned.steps.map((s) => s.kind)).toEqual(['upload', 'rig', 'download', 'postprocess', 'thumbnail', 'deliver'])
    expect(planned.steps[1]?.cloud?.request).toMatchObject({ op: 'rig', provider: 'tripo', source: { kind: 'version', versionId } })
    expect(planned.cost?.amount).toBe(25)
    expect(planned.title).toBe('Wooden Chair')
    expect(world.cloud.validateCalls[0]?.upstream).toMatchObject({ op: 'text_to_3d', textured: true, rigged: false })

    expectFailure(() => planner.plan({ kind: 'modelOp', provider: 'tripo', versionId: 'ver_00000000000000000000', op: RIG, postprocess: null, deliver: null, acks: null }), 'validation')
    // animate takes a rig task of the same provider and has no upload
    expectFailure(() => planner.plan({ kind: 'modelOp', provider: 'tripo', versionId, op: ANIMATE, postprocess: null, deliver: null, acks: null }), 'validation')
  })

  it('plans post-processing, delivery and import', async () => {
    const versionId = await generatedVersion()
    expect(kinds({ kind: 'postprocess', versionId, stage: { preset: null, overrides: NO_POSTPROCESS_OVERRIDES }, deliver: null })).toEqual(['postprocess', 'thumbnail'])
    expect(
      kinds({ kind: 'postprocess', versionId, stage: { preset: PRESET, overrides: NO_POSTPROCESS_OVERRIDES }, deliver: { projectPath: PROJECT, options: DELIVERY_OPTIONS } })
    ).toEqual(['postprocess', 'thumbnail', 'deliver'])

    const stage = { projectPath: PROJECT, options: DELIVERY_OPTIONS }
    expect(kinds({ kind: 'deliver', versionId, stage, formatChoice: null })).toEqual(['deliver'])
    expect(kinds({ kind: 'deliver', versionId, stage, formatChoice: 'local-obj' })).toEqual(['deliver'])
    const fbx = planner.plan({ kind: 'deliver', versionId, stage, formatChoice: 'cloud-fbx' })
    expect(fbx.steps.map((s) => s.kind)).toEqual(['upload', 'convert', 'download', 'deliver'])
    expect(fbx.steps[1]?.cloud?.request).toMatchObject({ op: 'convert', format: 'fbx', textureFormat: 'png', source: { kind: 'version', versionId } })
    expect(fbx.cost?.amount).toBe(5)
    expectFailure(() => planner.plan({ kind: 'deliver', versionId, stage: { ...stage, projectPath: ' ' }, formatChoice: null }), 'validation')
    expectFailure(() => planner.plan({ kind: 'deliver', versionId: 'ver_00000000000000000000', stage, formatChoice: null }), 'validation')

    const naming = { name: '', slug: null, category: null, tags: [] }
    const imported = planner.plan({ kind: 'import', filePath: 'C:\\Models\\Old Barrel.FBX', naming, assetType: null, postprocess: { preset: null, overrides: NO_POSTPROCESS_OVERRIDES } })
    expect(imported.steps.map((s) => s.kind)).toEqual(['import', 'postprocess', 'thumbnail'])
    expect(imported.title).toBe('Old Barrel.FBX')
    expect(imported.cost).toBeNull()
    expect(kinds({ kind: 'import', filePath: '/tmp/rock.gltf', naming, assetType: null, postprocess: null })).toEqual(['import', 'thumbnail'])
    expectFailure(() => planner.plan({ kind: 'import', filePath: '/tmp/rock.blend', naming, assetType: null, postprocess: null }), 'validation')
  })

  it('names a link import after the last path segment', () => {
    const naming = { name: '', slug: null, category: null, tags: [] }
    const titleOf = (sourceUrl: string): string => planner.plan({ kind: 'import', filePath: '', sourceUrl, naming, assetType: null, postprocess: null }).title
    expect(titleOf('https://models.example.com/%E6%9C%A8%E6%A1%B6.glb')).toBe('木桶')
    expect(titleOf('https://models.example.com/%C4%A3%D0%CD.glb')).toBe('%C4%A3%D0%CD')
  })

  it('plans a cloud FBX conversion for a version', async () => {
    const versionId = await generatedVersion()
    const plan = planner.planCloudFbx(versionId)
    expect(plan.steps.map((s) => s.kind)).toEqual(['convert', 'download'])
    expect(plan.cost?.amount).toBe(5)
    expectFailure(() => planner.planCloudFbx('ver_00000000000000000000'), 'validation')
  })
})
