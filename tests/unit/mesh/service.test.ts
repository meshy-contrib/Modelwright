import { expect, it } from 'vitest'
import { createMeshService } from '@main/core/mesh'
import type { MeshWorkerMessage, MeshWorkerProcess } from '@main/core/mesh/types'
import { silentLog } from '../presets/fakes'

function readyWorker(): MeshWorkerProcess {
  let send: (message: MeshWorkerMessage) => void
  return {
    postMessage: (request) => send({ type: 'result', id: request.id, kind: 'skeleton', value: null }),
    onMessage(listener) {
      send = listener
      queueMicrotask(() => listener({ type: 'ready' }))
    },
    onExit: () => undefined,
    kill: () => undefined
  }
}

it('starts the worker again for the next request after three failed starts', async () => {
  let starts = 0
  const service = createMeshService({
    log: silentLog,
    timings: { retryDelayMs: 0 },
    workerFactory: () => {
      if (++starts <= 3) throw new Error('blocked by the virus scanner')
      return readyWorker()
    }
  })
  await expect(service.skeleton('a.glb')).rejects.toMatchObject({ error: { kind: 'unsupported' } })
  expect(await service.skeleton('a.glb')).toBeNull()
})
