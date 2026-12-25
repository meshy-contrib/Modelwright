// Renderer side of a job's FBX → GLB conversion (main: core/jobs/convertBroker.ts).
//
//   jobs:convertNeeded {token} → jobs:convertClaim(token) → task, or null when another window has it
//   → loadModel → exportAnimatedGlb (geometry as loaded, FBX unit as node scale on the root)
//   → jobs:convertDone {bytes, report} or jobs:convertFailed {message}

import * as THREE from 'three'
import type { ConvertTask } from '@shared/ipc/contract'
import { errorMessage } from '@/i18n'
import { IpcError, invoke, on } from '@/ipc/client'
import { asAppError } from '@/lib/errors'
import { logToMain } from '@/stores'
import { ViewerError, disposeObjectTree, loadModel } from '@/viewer'
import { exportAnimatedGlb } from '@/viewer/glbExport'

/** Main drops a claim after two minutes without renewal. */
const RENEW_MS = 15_000

export function startConvertService(): () => void {
  const waiting: string[] = []
  let busy = false
  let stopped = false

  const note = (message: string): void => {
    console.warn(`[convert] ${message}`)
    logToMain('warn', 'convert', message)
  }

  const convertOne = async (task: ConvertTask): Promise<void> => {
    const renew = setInterval(() => {
      void invoke('jobs:convertRenew', { token: task.token }).catch(() => undefined)
    }, RENEW_MS)
    let renderer: THREE.WebGLRenderer | null = null
    try {
      // for compressed glTF textures
      renderer = new THREE.WebGLRenderer({ canvas: document.createElement('canvas') })
      const loaded = await loadModel(task.modelUrl, renderer, { format: task.format })
      try {
        if (loaded.failedResources.length > 0) {
          await invoke('jobs:convertDone', { token: task.token, glb: new Uint8Array(0), report: { failedResources: loaded.failedResources, skinnedMeshes: 0 } })
          return
        }
        const exported = await exportAnimatedGlb(loaded.root, loaded.animations)
        if (stopped) return
        await invoke('jobs:convertDone', {
          token: task.token,
          glb: new Uint8Array(exported.bytes),
          report: { failedResources: [], skinnedMeshes: exported.skinnedMeshes }
        })
      } finally {
        disposeObjectTree(loaded.root)
      }
    } catch (thrown) {
      const message = thrown instanceof ViewerError || thrown instanceof IpcError ? errorMessage(asAppError(thrown)) : thrown instanceof Error ? thrown.message : String(thrown)
      note(`could not convert ${task.modelUrl}: ${message}`)
      await invoke('jobs:convertFailed', { token: task.token, message: message.slice(0, 4000) }).catch(() => undefined)
    } finally {
      clearInterval(renew)
      renderer?.dispose()
      renderer?.forceContextLoss()
    }
  }

  const pump = async (): Promise<void> => {
    if (busy || stopped) return
    busy = true
    try {
      while (!stopped && waiting.length > 0) {
        const token = waiting.shift()!
        let task: ConvertTask | null = null
        try {
          task = await invoke('jobs:convertClaim', { token })
        } catch (thrown) {
          note(`could not claim a conversion: ${thrown instanceof Error ? thrown.message : String(thrown)}`)
        }
        if (task !== null) await convertOne(task)
      }
    } finally {
      busy = false
    }
  }

  const enqueue = (token: string): void => {
    if (!waiting.includes(token)) waiting.push(token)
    void pump()
  }
  const stopListening = on('jobs:convertNeeded', ({ token }) => enqueue(token))
  invoke('jobs:convertPending')
    .then(({ tokens }) => tokens.forEach(enqueue))
    .catch(() => undefined)

  return () => {
    stopped = true
    stopListening()
    waiting.length = 0
  }
}
