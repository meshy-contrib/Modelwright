import type { InputImage } from '@shared/domain/image'
import { planSourceStore } from '@/features/flows'
import { getImagePrepEngine } from '@/features/imageprep/engine'
import { invoke } from '@/ipc/client'

export const REFERENCE_IMAGE_ACCEPT = '.png,.jpg,.jpeg,.webp'

/** Stores PNG, JPEG and WebP as they are, other formats and reduced pictures as the worker encoded them. */
export async function storeReferenceImage(file: File): Promise<InputImage> {
  const engine = getImagePrepEngine()
  const original = new Uint8Array(await file.arrayBuffer())
  const image = await engine.decode(original, file.name, { keep: true })
  try {
    const plan = planSourceStore(original, image)
    const stored = plan.store === 'worker' ? await engine.encodeSource(image.id) : { bytes: original, mime: plan.mime, width: image.width, height: image.height, hasAlpha: image.hasAlpha }
    return await invoke('images:store', {
      kind: 'source',
      bytes: stored.bytes,
      mime: stored.mime,
      width: stored.width,
      height: stored.height,
      hasAlpha: stored.hasAlpha,
      origin: { type: 'file', name: file.name },
      prep: null
    })
  } finally {
    void engine.release(image.id).catch(() => undefined)
  }
}
