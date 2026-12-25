import { describe, expect, it } from 'vitest'
import type { Asset, AssetVersion } from '@shared/domain/asset'
import { NO_POSTPROCESS_OVERRIDES } from '@shared/domain/postprocess'
import type { PostProcessOverrides } from '@shared/domain/postprocess'
import { regenerateRequest } from '@/features/workspace/frame/recipe'
import { formOverrides } from '@/features/workspace/panels/postprocessOutcome'

const BAKE: PostProcessOverrides = { ...NO_POSTPROCESS_OVERRIDES, motions: null, motionsOnly: true, motionsSha256: 'a' }

const asset = { name: 'Robot', category: 'characters', tags: [] } as unknown as Asset
const generated = {
  id: 'ver_1',
  index: 1,
  parentId: null,
  jobId: 'job_1',
  preset: null,
  recipe: { kind: 'cloud', request: { op: 'text_to_3d', provider: 'tripo', prompt: 'robot', negativePrompt: null, params: {} } }
} as unknown as AssetVersion
const processed = (index: number, overrides: PostProcessOverrides): AssetVersion =>
  ({ id: `ver_${index}`, index, parentId: `ver_${index - 1}`, jobId: 'job_1', preset: null, recipe: { kind: 'postprocess', overrides } }) as unknown as AssetVersion

describe('regenerateRequest', () => {
  it('leaves post-processing off when the job only baked motions', () => {
    const baked = processed(2, BAKE)
    expect(regenerateRequest(asset, baked, [generated, baked])?.postprocess).toBeNull()
  })

  it('repeats the post-processing settings of a job that also baked motions', () => {
    const made = { ...NO_POSTPROCESS_OVERRIDES, triangleTarget: 5000 }
    const versions = [generated, processed(2, made), processed(3, BAKE)]
    expect(regenerateRequest(asset, versions[2]!, versions)?.postprocess).toEqual({ overrides: made })
  })
})

describe('formOverrides', () => {
  it('keeps the form settings and the rig, drops the weight and motion steps', () => {
    const neuronRig = { resolution: 48, blendRings: 1, neurons: {}, clips: {} } as unknown as NonNullable<PostProcessOverrides['neuronRig']>
    expect(formOverrides({ ...BAKE, neuronRig, weightFix: null, triangleTarget: 5000, simplifyError: 0.05 })).toEqual({ ...NO_POSTPROCESS_OVERRIDES, neuronRig, triangleTarget: 5000, simplifyError: 0.05 })
  })
})
