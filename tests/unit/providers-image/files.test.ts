import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { saveResultBytes } from '@main/core/providers/image/shared/files'
import { makeImage, scratch } from './helpers'

let dir: string
let cleanup: () => Promise<void>
beforeEach(async () => {
  ;({ dir, cleanup } = await scratch())
})
afterEach(() => cleanup())

describe('image results', () => {
  it('tells a failed write from an unreadable image', async () => {
    await mkdir(join(dir, 'image-1.png', 'taken'), { recursive: true })
    await expect(saveResultBytes(await makeImage(), dir, 'image-1', null, 'Tripo')).rejects.toMatchObject({ error: { kind: 'io' } })
    await expect(saveResultBytes(Buffer.from('not a picture'), dir, 'image-2', null, 'Tripo')).rejects.toMatchObject({ error: { kind: 'provider' } })
  })
})
