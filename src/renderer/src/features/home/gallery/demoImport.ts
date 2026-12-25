// 导入演示资产: one `import` job per low-poly demo model.

import { create } from 'zustand'
import { toSlug } from '@shared/common'
import type { AppError, JobId } from '@shared/common'
import { isJobSettled } from '@shared/domain/job'
import type { Job } from '@shared/domain/job'
import { pickText } from '@/i18n'
import { invoke } from '@/ipc/client'
import { asAppError } from '@/lib/errors'
import { onJobTransition, useJobsStore } from '@/stores'
import { registerReset } from '@/stores/registry'
import { toast } from '@/ui'

interface DemoImportState {
  status: 'idle' | 'starting' | 'running'
  total: number
  jobIds: JobId[]
  error: AppError | null
  /** Outcome of jobs that ended, also after they left the queue. */
  ended: Partial<Record<JobId, 'succeeded' | 'failed'>>
}

const initial: DemoImportState = { status: 'idle', total: 0, jobIds: [], error: null, ended: {} }

export const useDemoImport = create<DemoImportState>()(() => initial)

let stopQuiet: (() => void) | null = null
let stopWatch: (() => void) | null = null

function release(): void {
  stopQuiet?.()
  stopQuiet = null
  stopWatch?.()
  stopWatch = null
}

function noteEnded(jobs: Readonly<Record<string, Job>>): void {
  const state = useDemoImport.getState()
  let ended: DemoImportState['ended'] | null = null
  for (const id of state.jobIds) {
    const job = jobs[id]
    if (job === undefined || !isJobSettled(job.status) || state.ended[id] !== undefined) continue
    ended ??= { ...state.ended }
    ended[id] = job.status === 'succeeded' ? 'succeeded' : 'failed'
  }
  if (ended !== null) useDemoImport.setState({ ended })
}

registerReset(() => {
  release()
  useDemoImport.setState(initial)
})

/** `arrived` = in the library, thumbnail may still render. `done` = job over or gone from the queue. */
export function demoImportProgress({ jobIds, ended }: DemoImportState, jobs: Readonly<Record<string, Job>>): { arrived: number; done: number; failed: number } {
  let arrived = 0
  let done = 0
  let failed = 0
  for (const id of jobIds) {
    const job = jobs[id]
    const settled = job === undefined || isJobSettled(job.status)
    if (settled) done++
    if (settled || job.assetId !== null) arrived++
    if (job === undefined ? ended[id] === 'failed' : settled && job.status !== 'succeeded') failed++
  }
  return { arrived, done, failed }
}

/** Until the last job of the run has ended. */
export function demoImportBusy({ status, jobIds, ended }: DemoImportState): boolean {
  return status === 'starting' || jobIds.some((id) => ended[id] === undefined)
}

export function clearDemoImport(): void {
  if (useDemoImport.getState().status === 'starting') return
  release()
  useDemoImport.setState(initial)
}

export async function startDemoImport(): Promise<void> {
  if (demoImportBusy(useDemoImport.getState())) return
  useDemoImport.setState({ status: 'starting', total: 0, jobIds: [], error: null, ended: {} })
  try {
    const { models } = await invoke('app:demoModels')
    const wanted = models.filter((model) => model.tier === 'lowpoly')
    useDemoImport.setState({ total: wanted.length })

    // dismiss the shell's "done" toasts, failures keep theirs
    const mine = new Set<JobId>()
    release()
    stopQuiet = onJobTransition((job) => {
      if (job.status === 'succeeded' && mine.has(job.id)) queueMicrotask(() => toast.dismiss(`job-${job.id}`))
    })
    stopWatch = useJobsStore.subscribe((state) => noteEnded(state.jobs))

    let failure: AppError | null = null
    for (const model of wanted) {
      try {
        const { job } = await invoke('jobs:create', {
          request: {
            kind: 'import',
            filePath: model.filePath,
            naming: { name: pickText(model.name), slug: toSlug(model.name.en), category: model.category, tags: ['demo'] },
            assetType: model.assetType,
            postprocess: null
          }
        })
        mine.add(job.id)
        useDemoImport.setState((state) => ({ jobIds: [...state.jobIds, job.id] }))
        noteEnded(useJobsStore.getState().jobs)
      } catch (thrown) {
        failure = asAppError(thrown)
      }
    }
    if (mine.size === 0) {
      release()
      useDemoImport.setState({ ...initial, error: failure })
      return
    }
    useDemoImport.setState({ status: 'running', error: failure })
  } catch (thrown) {
    release()
    useDemoImport.setState({ ...initial, error: asAppError(thrown) })
  }
}
