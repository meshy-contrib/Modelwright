// A two-stage task whose second stage is refused: where the provider can keep the first stage, it becomes the result.

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { appError } from '@shared/common'
import { World, generate } from './helpers/world'

let world: World

beforeEach(() => {
  world = new World()
  world.cloud.behaviours.text_to_3d = { stages: 2, durationMs: 4000 }
  world.cloud.keepStageEnabled = true
})

afterEach(() => {
  world.dispose()
})

async function runWith(refusal: ReturnType<typeof appError>) {
  world.cloud.creations.push({ type: 'ok' }, { type: 'reject', error: refusal })
  const run = await world.boot()
  const job = await run.engine.create(generate())
  return world.untilStatus(run, job.id, 'succeeded', 'failed', 'needs_attention')
}

describe('a refused next stage', () => {
  it('keeps the finished stage as an untextured version and says so', async () => {
    const done = await runWith(appError('invalid_input', 'ai_model is not a valid refine model'))
    expect(done.status).toBe('succeeded')
    expect(done.versionIds).toHaveLength(1)
    expect(world.cloud.sent().map((r) => r.kind)).toEqual(['submit', 'advance'])
    expect(done.notices).toEqual([expect.objectContaining({ type: 'stage_kept', taskId: 'task_1', error: expect.objectContaining({ kind: 'invalid_input' }) })])
    expect(world.library.getVersion(done.versionIds[0]!)?.flags).toMatchObject({ textured: false, pbr: false })
  })

  it('is not final when the refusal can be retried', async () => {
    const done = await runWith(appError('provider', 'Server busy', { retryable: true }))
    expect(done.status).toBe('failed')
    expect(world.cloud.kept.size).toBe(0)
  })

  it.each([
    ['auth', 'failed'],
    ['insufficient_credits', 'needs_attention']
  ] as const)('is not final after %s: the user can fix that and continue', async (kind, status) => {
    const done = await runWith(appError(kind, 'refused'))
    expect(done.status).toBe(status)
    expect(done.versionIds).toHaveLength(0)
    expect(world.cloud.kept.size).toBe(0)
  })
})
