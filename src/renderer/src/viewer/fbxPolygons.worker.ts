import { extractFbxPolygons } from './fbxPolygons'
import type { FbxPolygonData } from './fbxPolygons'

export type PolygonWorkerReply = { ok: true; data: FbxPolygonData } | { ok: false; message: string }

const scope = self as unknown as DedicatedWorkerGlobalScope

scope.onmessage = (event: MessageEvent<ArrayBuffer>): void => {
  let reply: PolygonWorkerReply
  const transfer = new Set<ArrayBuffer>()
  try {
    const data = extractFbxPolygons(event.data)
    for (const mesh of data.meshes) {
      transfer.add(mesh.positions.buffer as ArrayBuffer)
      transfer.add(mesh.edges.buffer as ArrayBuffer)
    }
    reply = { ok: true, data }
  } catch (error) {
    reply = { ok: false, message: error instanceof Error ? error.message : String(error) }
  }
  scope.postMessage(reply, [...transfer])
}
