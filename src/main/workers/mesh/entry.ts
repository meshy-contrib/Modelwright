// Mesh worker process, an Electron utilityProcess: `process.parentPort` is a global there. No `electron` imports here.

import type { MeshWorkerRequest } from '@main/core/mesh/types'
import { createMeshWorkerHost } from './host'

interface ParentPortLike {
  on(event: 'message', listener: (event: { data: MeshWorkerRequest }) => void): void
  postMessage(message: unknown): void
}

const { parentPort } = process as unknown as { parentPort: ParentPortLike }

const host = createMeshWorkerHost((message) => parentPort.postMessage(message))
parentPort.on('message', (event) => void host.handle(event.data))

process.on('uncaughtException', (error) => {
  process.stderr.write(`mesh worker: uncaught ${error.stack ?? error.message}\n`)
  process.exit(1)
})
process.on('unhandledRejection', (reason) => {
  process.stderr.write(`mesh worker: unhandled rejection ${String(reason)}\n`)
  process.exit(1)
})

host.start().catch(() => {
  // let the posted message leave first
  setTimeout(() => process.exit(1), 50)
})
