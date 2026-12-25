import { expect, it, vi } from 'vitest'
import type { Job } from '@shared/domain/job'

const lab = vi.hoisted(() => ({ create: vi.fn() }))
vi.mock('@/ipc/client', async (original) => ({
  ...(await original<typeof import('@/ipc/client')>()),
  invoke: (channel: string) => (channel === 'app:demoModels' ? Promise.resolve({ models: [{ tier: 'lowpoly', name: { zh: '木箱', en: 'Crate', ja: '木箱' } }] }) : lab.create())
}))

import { startDemoImport, useDemoImport } from '@/features/home/gallery/demoImport'
import { useJobsStore } from '@/stores'

it('says why no demo model could be queued', async () => {
  const error = { kind: 'io', message: 'disk full', retryable: false }
  lab.create.mockRejectedValue(error)
  await startDemoImport()
  expect(useDemoImport.getState()).toMatchObject({ status: 'idle', error })
})

it('starts again only after the last import has ended', async () => {
  const job = { id: 'job_a', status: 'running' } as unknown as Job
  lab.create.mockReset().mockResolvedValue({ job })
  await startDemoImport()
  await startDemoImport()
  expect(lab.create).toHaveBeenCalledTimes(1)
  useJobsStore.setState({ jobs: { [job.id]: { ...job, status: 'failed' } } })
  await startDemoImport()
  expect(lab.create).toHaveBeenCalledTimes(2)
})
