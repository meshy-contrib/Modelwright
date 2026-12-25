import { clipboard, nativeImage } from 'electron'
import type { FileBytes } from '@shared/ipc/contract'
import { fetchRemoteImage } from '../../core/providers/image/intake'
import { sniffImage } from '../../core/providers/image/shared/sniff'
import type { DomainHandlers } from '../../services'

/**
 * PNG bytes, or null without an image. Electron 44's clipboard is async like the W3C API, `read()` yields items with
 * MIME types. Chromium offers a copied bitmap as `image/png`, other types are re-encoded.
 */
async function readClipboardImage(): Promise<FileBytes | null> {
  const items = await clipboard.read()
  for (const item of items) {
    const type = item.types.find((t) => t === 'image/png') ?? item.types.find((t) => t.startsWith('image/'))
    if (type === undefined) continue
    const payload: unknown = await item.getType(type)
    if (!(payload instanceof Blob)) continue
    const bytes = new Uint8Array(await payload.arrayBuffer())
    if (bytes.byteLength === 0) continue
    if (sniffImage(bytes) === 'png') return { name: 'clipboard.png', mime: 'image/png', bytes }
    const decoded = nativeImage.createFromBuffer(Buffer.from(bytes))
    if (!decoded.isEmpty()) return { name: 'clipboard.png', mime: 'image/png', bytes: new Uint8Array(decoded.toPNG()) }
  }
  return null
}

export const imagesHandlers: DomainHandlers<'images'> = {
  'images:readClipboard': () => readClipboardImage(),

  'images:fetchRemote': (req, services) => fetchRemoteImage(req.url, services.net.fetch),

  'images:store': (req, services) => services.library.storeImage(req),

  'images:get': (req, services) => ({ images: services.library.getImages(req.ids) }),

  'images:list': (req, services) => services.library.listImages(req.kind, req.offset, req.limit),

  'images:delete': (req, services) => services.library.deleteImages(req.ids),

  'images:generate': (req, services) =>
    services.images.generate(req, (progress) => services.events.emit('images:progress', progress)),

  'images:estimate': (req, services) => services.images.estimate(req),

  'images:cancel': (req, services) => services.images.cancel(req.requestId),

  'images:tasks': (_req, services) => ({ tasks: services.images.listTasks() }),
  'images:task': (req, services) => services.images.task(req.requestId),
  'images:resume': (req, services) => services.images.resume(req.requestId, (progress) => services.events.emit('images:progress', progress)),
  'images:dismissTask': (req, services) => services.images.dismissTask(req.requestId)
}
