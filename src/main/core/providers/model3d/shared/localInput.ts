import { realpath } from 'node:fs/promises'
import path from 'node:path'
import type { AppFailure } from '@shared/common'
import type { Model3dProviderId, ProviderInputRef } from '@shared/domain/provider'
import { sameOrInside } from '@main/pathInside'
import { sniffImage } from '../../image/shared/sniff'
import type { SniffedImage } from '../../image/shared/sniff'
import { fail } from './errors'

/** Real path of the file (links resolved), which has to lie inside one of `roots`. */
export async function trustedLocalPath(provider: Model3dProviderId, ref: ProviderInputRef, roots: readonly string[]): Promise<string> {
  const outside = (): AppFailure =>
    fail(provider, 'validation', 'The input file is not in the asset library. Choose it again', {
      messageZh: '输入文件不在资产库中，请重新选择',
      messageJa: '入力ファイルがアセットライブラリにありません。選び直してください'
    })
  if (ref.kind !== 'local' || !path.isAbsolute(ref.value) || ref.value.includes('\0')) throw outside()
  let real: string
  try {
    real = await realpath(ref.value)
  } catch (cause) {
    throw fail(provider, 'io', 'The input file could not be read from disk.', { messageZh: '无法读取输入文件。', messageJa: '入力ファイルを読み込めませんでした。', cause })
  }
  for (const root of roots) {
    if (!root || !path.isAbsolute(root)) continue
    const realRoot = await realpath(root).catch(() => null)
    if (realRoot !== null && sameOrInside(realRoot, real)) return real
  }
  throw outside()
}

export function imageMime(mime: string): string {
  const lower = mime.toLowerCase()
  return lower === 'image/jpg' ? 'image/jpeg' : lower
}

/** What the 3D services may get as a reference image. */
const SENDABLE: ReadonlySet<SniffedImage> = new Set(['png', 'jpeg', 'webp', 'gif', 'bmp'])

export function assertImageBytes(provider: Model3dProviderId, data: Uint8Array): void {
  const kind = sniffImage(data)
  if (kind !== null && SENDABLE.has(kind)) return
  throw fail(provider, 'invalid_input', 'The reference image is not an image file. Choose another one', {
    messageZh: '参考图不是图片文件，请重新选择',
    messageJa: '参考画像が画像ファイルではありません。選び直してください'
  })
}
