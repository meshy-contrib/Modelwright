// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import type { AssetId, JobId, VersionId } from '@shared/common'
import type { Job } from '@shared/domain/job'
import type { Shown } from '@/features/workspace/frame/useShown'

const lab = vi.hoisted(() => ({ invoke: vi.fn(async (_channel: string, _request: unknown): Promise<unknown> => ({ asset: { deletedAt: null } })) }))
vi.mock('@/ipc/client', async (original) => ({ ...(await original<typeof import('@/ipc/client')>()), on: () => () => undefined, invoke: lab.invoke }))

import { useTrackedJob } from '@/features/workspace/frame/useTrackedJob'
import { useWorkspace } from '@/features/workspace/store'
import { useJobsStore } from '@/stores'

const job = { id: 'job', assetId: 'dinosaur', versionIds: ['v1', 'v2'], steps: [] } as unknown as Job

/** Opens the workspace at this URL while the job is followed. Returns the navigations of the hook. */
async function arriveAt(assetId: string | null, versionId: string | null, row: Job = job, followed = true): Promise<unknown[]> {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  useJobsStore.setState({ status: 'ready', jobs: { job: row }, order: ['job' as JobId] })
  useWorkspace.getState().trackJob(followed ? ('job' as JobId) : null)
  const setWhere = vi.fn()
  const shown = { assetId: assetId as AssetId | null, urlVersionId: versionId as VersionId | null, urlModule: null, setWhere } as unknown as Shown
  function Probe() {
    useTrackedJob(shown)
    return null
  }
  const root = createRoot(document.createElement('div'))
  await act(async () => root.render(<Probe />))
  await act(async () => root.unmount())
  return setWhere.mock.calls.map((call) => call[0])
}

it('follows a generation that still runs after a restart', async () => {
  await arriveAt(null, null, { ...job, kind: 'generate', batchId: null, status: 'running', assetId: null, versionIds: [] }, false)
  expect(useWorkspace.getState().trackedJobId).toBe('job')
})

it('returns to the last model when the followed job failed', async () => {
  useWorkspace.getState().rememberShown({ assetId: 'robot' as AssetId, versionId: null })
  expect(await arriveAt(null, null, { ...job, status: 'failed', assetId: null, versionIds: [] })).toEqual([{ assetId: 'robot', versionId: null }])
})

it('stays on another asset after the followed job has finished', async () => {
  expect(await arriveAt('robot', null)).toEqual([])
  expect(useWorkspace.getState().followTracked).toBe(false)
})

it('stays on an earlier version of the followed asset', async () => {
  expect(await arriveAt('dinosaur', 'v1')).toEqual([])
})

it('shows the newest version when the URL names only the followed asset', async () => {
  expect(await arriveAt('dinosaur', null)).toEqual([{ assetId: 'dinosaur', versionId: 'v2' }])
})
