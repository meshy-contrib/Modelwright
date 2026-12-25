// The scene record of an assembled product, and the header of a GLB file.

/** `frame` 1 = holders are the scene's root nodes, parts in their own units, +x forward, +y up. */
export interface AssemblyScene {
  frame: number | null
  baseVersionId: string | null
  baseSha256: string | null
}

export const ASSEMBLY_FRAME = 1

const MAGIC = 0x46546c67
const CHUNK_JSON = 0x4e4f534a

export const GLB_PREFIX_BYTES = 20

export function glbJsonLength(prefix: Uint8Array): number {
  if (prefix.byteLength < GLB_PREFIX_BYTES) throw new Error('Not a GLB file (too short)')
  const view = new DataView(prefix.buffer, prefix.byteOffset, prefix.byteLength)
  if (view.getUint32(0, true) !== MAGIC) throw new Error('Not a GLB file (no glTF magic)')
  if (view.getUint32(4, true) !== 2) throw new Error('Only GLB version 2 is read')
  if (view.getUint32(16, true) !== CHUNK_JSON) throw new Error('The GLB does not start with a JSON chunk')
  return view.getUint32(12, true)
}
