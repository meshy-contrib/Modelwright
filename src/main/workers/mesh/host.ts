// Worker side of src/main/core/mesh/types.ts. The WASM modules share one heap: the client sends one request at a time.

import path from 'node:path'
import sharp from 'sharp'
import { appError } from '@shared/common'
import type { MeshWorkerMessage, MeshWorkerRequest } from '@main/core/mesh/types'
import { convertLocal } from './convert'
import { toWorkerError } from './errors'
import { analyzeDocument } from './inspect'
import { analyzeDocumentNeurons } from './neuron'
import { skeletonInputFromDocument } from './motion'
import { assembleParts } from './assemble'
import { reportPartNodes, reportPartPaint } from './parts'
import { getIO, readModel } from './io'
import { runPostProcess } from './pipeline'
import { gradeDocument } from './quality'
import { packForUnity } from './unity-pack'
import { validateModel } from './validate'

/** Id of an `error` that answers no request: the worker could not start. */
export const STARTUP_ERROR_ID = 0

export interface MeshWorkerHost {
  start(): Promise<void>
  handle(request: MeshWorkerRequest): Promise<void>
}

/** The WASM modules and sharp's native library load. */
async function smokeTest(): Promise<void> {
  await getIO()
  await sharp({ create: { width: 2, height: 2, channels: 3, background: { r: 255, g: 0, b: 0 } } }).png().toBuffer()
}

async function execute(request: MeshWorkerRequest, post: (message: MeshWorkerMessage) => void): Promise<MeshWorkerMessage> {
  const id = request.id
  switch (request.type) {
    case 'neuronAnalyze': {
      const loaded = await readModel(request.request.path)
      return { type: 'result', id, kind: 'neuronAnalyze', value: analyzeDocumentNeurons(loaded.doc, loaded.bytes.byteLength, request.request.resolution) }
    }
    case 'assemble': {
      return { type: 'result', id, kind: 'assemble', value: await assembleParts(request.request) }
    }
    case 'skeleton': {
      const loaded = await readModel(request.path)
      return { type: 'result', id, kind: 'skeleton', value: skeletonInputFromDocument(loaded.doc)?.input ?? null }
    }
    case 'partGeometry': {
      const loaded = await readModel(request.request.path)
      const nodes = reportPartNodes(loaded.doc)
      const paint = await reportPartPaint(loaded.doc)
      nodes.forEach((node, i) => {
        node.paint = paint[i] ?? null
      })
      return { type: 'result', id, kind: 'partGeometry', value: { nodes } }
    }
    case 'inspect': {
      const loaded = await readModel(request.request.path)
      const validator = await validateModel(loaded.bytes, loaded.isGlb, path.dirname(request.request.path))
      const analysis = analyzeDocument(loaded.doc, loaded.bytes.byteLength)
      const value = gradeDocument({ analysis, limits: request.request.limits, validator })
      return { type: 'result', id, kind: 'inspect', value }
    }
    case 'postProcess': {
      const value = await runPostProcess(request.request, (progress) => post({ type: 'progress', id, progress }))
      return { type: 'result', id, kind: 'postProcess', value }
    }
    case 'convertLocal':
      return { type: 'result', id, kind: 'convertLocal', value: await convertLocal(request.request) }
    case 'packForUnity':
      return { type: 'result', id, kind: 'packForUnity', value: await packForUnity(request.request) }
  }
}

export function createMeshWorkerHost(post: (message: MeshWorkerMessage) => void): MeshWorkerHost {
  return {
    async start() {
      try {
        await smokeTest()
        post({ type: 'ready' })
      } catch (cause) {
        const reason = cause instanceof Error ? cause.message : String(cause)
        post({
          type: 'error',
          id: STARTUP_ERROR_ID,
          error: appError('unsupported', `Local mesh processing could not start, so post-processing is not available: ${reason}`, { messageZh: '本地网格处理组件无法启动，后处理不可用', messageJa: 'ローカルのメッシュ処理を起動できないため、後処理を使えません' })
        })
        throw cause
      }
    },
    async handle(request) {
      try {
        post(await execute(request, post))
      } catch (cause) {
        post({ type: 'error', id: request.id, error: toWorkerError(cause) })
      }
    }
  }
}
