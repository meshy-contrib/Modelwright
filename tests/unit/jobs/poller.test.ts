import { expect, it } from 'vitest'
import { AppFailure, appError } from '@shared/common'
import type { TaskHandle } from '@shared/domain/provider'
import { createSharedPoller } from '@main/core/jobs/poller'
import type { Model3dProvider, ProviderContext } from '@main/core/providers/model3d/types'
import { memoryLogger } from '../providers-tripo/helpers'
import { FakeTime } from './helpers/clock'
import { FakeCloud } from './helpers/cloud'

function setup(onRequest: (handles: readonly TaskHandle[]) => void) {
  const time = new FakeTime()
  const clock = time.view()
  const cloud = new FakeCloud().provider()
  const adapter: Model3dProvider = {
    ...cloud,
    pollMany: async (handles, ctx) => {
      onRequest(handles)
      return Promise.all(handles.map((h) => cloud.poll(h, ctx)))
    }
  }
  const lifetime = new AbortController()
  const ctx = { clock, signal: lifetime.signal } as unknown as ProviderContext
  const poller = createSharedPoller({ providers: { model3d: () => adapter, context: () => ctx, status: async () => [] }, clock, log: memoryLogger(), lifetime: lifetime.signal })
  const poll = (taskId: string, region: string): Promise<string> => {
    const handle: TaskHandle = { provider: 'tripo', op: 'image_to_3d', taskId, region, expiresAt: null, data: {} }
    return poller.request('tripo', handle, 1000, lifetime.signal).then(
      (snapshot) => snapshot.status,
      (error: unknown) => (error as AppFailure).error.kind
    )
  }
  return { time, poll }
}

it('rejects only the tasks of a region that fails', async () => {
  const { time, poll } = setup((handles) => {
    if (handles.some((h) => h.region === 'global')) throw new AppFailure(appError('auth', 'No key for the global region'))
  })
  const answers = Promise.all([poll('g1', 'global'), poll('c1', 'cn'), poll('g2', 'global'), poll('c2', 'cn')])
  await time.advance(1000)
  // the fake reports tasks it does not know as lost
  expect(await answers).toEqual(['auth', 'lost', 'auth', 'lost'])
})

it('asks for at most 100 tasks in one request', async () => {
  const sizes: number[] = []
  const { time, poll } = setup((handles) => void sizes.push(handles.length))
  const answers = Promise.all(Array.from({ length: 101 }, (_, i) => poll(`t${i}`, 'cn')))
  await time.advance(1000)
  await answers
  expect(sizes).toEqual([100, 1])
})
