import { describe, expect, it } from 'vitest'
import { sameText } from '@shared/common'
import type { Job } from '@shared/domain/job'
import type { PartModel, PartsPlan } from '@shared/domain/parts'
import { newPartEntry, newPartsPlan } from '@shared/domain/parts'
import { partModelAfterJob, partModelLost, regenerationKept } from '@/features/workspace/parts/generate'

const JOB = 'job_lost'

function planWith(model: Partial<PartModel>): PartsPlan {
  const entry = newPartEntry({ id: 'hair', role: 'hair', label: sameText('hair'), draw: sameText('hair'), faceShare: 0.1, maxShells: 1, nests: [] })
  return newPartsPlan({
    id: 'pln_generatetest' as PartsPlan['id'],
    assetId: 'ast_generatetest' as PartsPlan['assetId'],
    assetType: 'character_humanoid',
    style: 'anime_toon',
    source: { sheetImageId: null, views: {} },
    baseVersionId: null,
    verdict: { route: 'parts', reasons: [] },
    parts: [{ ...entry, model: { ...entry.model, ...model } as PartModel }],
    now: '2026-12-25T00:00:00.000Z'
  })
}

it('resets a part when its job is cancelled', () => {
  const plan = planWith({ status: 'generating', jobId: JOB as PartModel['jobId'] })
  const after = (status: Job['status']): PartsPlan => partModelAfterJob(plan, 'hair', { id: JOB, status } as unknown as Job, null, 20_000, null)
  expect(after('cancelled').parts[0]!.model.status).toBe('pending')
  expect(after('failed').parts[0]!.model.status).toBe('failed')
})

describe('partModelLost', () => {
  it('marks a part without an earlier model as failed', () => {
    const plan = partModelLost(planWith({ status: 'generating', jobId: JOB as PartModel['jobId'] }), 'hair', JOB)
    expect(plan.parts[0]!.model.status).toBe('failed')
    expect(plan.log.at(-1)).toMatchObject({ event: 'part_failed', partId: 'hair' })
  })

  it('restores the earlier model of a regeneration', () => {
    const previous = { jobId: null, assetId: 'ast_hair', versionId: 'ver_hair', geometry: null, mould: null } as PartModel['previous']
    const plan = partModelLost(planWith({ status: 'generating', jobId: JOB as PartModel['jobId'], previous }), 'hair', JOB)
    expect(plan.parts[0]!.model).toMatchObject({ status: 'ready', versionId: 'ver_hair' })
    expect(regenerationKept(plan, 'hair')).toBe(true)
  })

  it('leaves a part of another job alone', () => {
    const plan = planWith({ status: 'generating', jobId: 'job_other' as PartModel['jobId'] })
    expect(partModelLost(plan, 'hair', JOB)).toBe(plan)
  })
})
