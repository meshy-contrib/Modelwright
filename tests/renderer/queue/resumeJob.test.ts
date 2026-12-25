import { expect, it } from 'vitest'
import type { Job } from '@shared/domain/job'
import { runsOnInCloud, stoppedNote } from '@/features/queue/model'
import { nextStepsCost, resubmitCost } from '@/features/queue/retry'

const step = (status: string, op: string | null, estimated: number | null, handle: object | null = null, ahead?: number) => ({ status, op, handle, pendingSubmitAt: null, cost: { estimated, ahead } })
const stopped = (currentStep: number, ...steps: object[]) => ({ provider: 'meshy', status: 'waiting_stopped', attention: null, currentStep, cost: { estimate: { unit: 'credits' } }, steps }) as unknown as Job

it('prices the cloud steps left after a downloaded result', () => {
  const job = stopped(1, step('succeeded', 'text_to_3d', 20), step('pending', 'rig', 25), step('pending', null, null))
  expect(runsOnInCloud(job)).toBe(false)
  expect(stoppedNote(job)).toBe('row.waitingStoppedDone')
  expect(nextStepsCost(job)).toMatchObject({ max: 25 })
  expect(nextStepsCost({ ...job, steps: job.steps.slice(2) })).toBeNull()
})

it('prices the second stage while and after the first one runs', () => {
  const rig = step('pending', 'rig', 5)
  const running = stopped(0, step('waiting_stopped', 'text_to_3d', 30, {}, 10), rig)
  expect(stoppedNote(running)).toBe('row.waitingStoppedFirst')
  expect(nextStepsCost(running)).toMatchObject({ max: 15 })
  const finished = stopped(0, step('pending', 'text_to_3d', 30, {}, 10), rig)
  expect(runsOnInCloud(finished)).toBe(false)
  expect(stoppedNote(finished)).toBe('row.waitingStoppedStage')
  expect(nextStepsCost(finished)).toMatchObject({ max: 15 })
  const last = stopped(0, step('waiting_stopped', 'text_to_3d', 30, {}))
  expect(stoppedNote(last)).toBe('row.waitingStopped')
  expect(nextStepsCost(last)).toBeNull()
})

it('prices a resubmission by the stage or the whole step', () => {
  const asked = (type: string, ...rest: Parameters<typeof step>): Job => ({ ...stopped(0, { ...step(...rest), id: 's0' }), status: 'needs_attention', attention: { type, stepId: 's0' } }) as unknown as Job
  expect(resubmitCost(asked('submit_indeterminate', 'running', 'text_to_3d', 30))).toMatchObject({ max: 30 })
  expect(resubmitCost(asked('submit_indeterminate', 'running', 'text_to_3d', 30, {}, 10))).toMatchObject({ max: 10 })
  expect(resubmitCost(asked('task_lost', 'running', 'text_to_3d', 30, {}, 10))).toMatchObject({ max: 30 })
})
