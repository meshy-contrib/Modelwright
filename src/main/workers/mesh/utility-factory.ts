// Forks the bundled mesh worker as an Electron utility process. `workerPath` comes from
// `import meshWorkerPath from '../workers/mesh/entry?modulePath'` (electron-vite).

import { utilityProcess } from 'electron'
import type { MeshWorkerFactory, MeshWorkerMessage, MeshWorkerProcess, MeshWorkerRequest } from '@main/core/mesh/types'

export interface UtilityMeshWorkerOptions {
  onOutput?: (stream: 'stdout' | 'stderr', text: string) => void
}

/** Call after `app.whenReady()`, Electron cannot fork utility processes earlier. */
export function createUtilityMeshWorkerFactory(workerPath: string, options: UtilityMeshWorkerOptions = {}): MeshWorkerFactory {
  return (): MeshWorkerProcess => {
    const child = utilityProcess.fork(workerPath, [], { serviceName: 'Modelwright mesh', stdio: 'pipe' })
    const forward = options.onOutput
    child.stdout?.on('data', (chunk: Buffer) => forward?.('stdout', chunk.toString('utf8')))
    child.stderr?.on('data', (chunk: Buffer) => forward?.('stderr', chunk.toString('utf8')))
    return {
      postMessage(message: MeshWorkerRequest): void {
        child.postMessage(message)
      },
      onMessage(listener: (message: MeshWorkerMessage) => void): void {
        child.on('message', (message: MeshWorkerMessage) => listener(message))
      },
      onExit(listener: (code: number | null) => void): void {
        child.on('exit', (code: number) => listener(code))
      },
      kill(): void {
        // UtilityProcess.kill() is a no-op until the process has spawned
        if (child.pid === undefined) child.once('spawn', () => child.kill())
        else child.kill()
      }
    }
  }
}
