import { describe, expect, it } from 'vitest'
import { IMAGE_AUTOFIX_IDS } from '@shared/domain/image'
import type { InputImage } from '@shared/domain/image'
import { ipcSchemas } from '@shared/ipc/schemas'
import { imageRows } from '@main/core/preflight/images'
import type { ImageTarget } from '@main/core/preflight/images'
import { createHunyuanProvider } from '@main/core/providers/model3d/hunyuan'
import { IMG_FRONT, finding, generateRequest, harness, image } from './helpers'

describe('PF-IMG-02 provider limits', () => {
  it('checks a texture reference against its own formats', () => {
    const webp = image(IMG_FRONT, { mime: 'image/webp' })
    const statusFor = (role: ImageTarget['role']): string | undefined =>
      imageRows({
        mode: role === 'input' ? 'image' : 'none',
        targets: [{ imageId: IMG_FRONT, view: null, role }],
        findings: [],
        reviews: null,
        catalog: createHunyuanProvider().catalog(),
        rigWanted: false,
        getImage: () => webp
      }).find((row) => row.id === 'PF-IMG-02')?.status
    expect(statusFor('aux')).toBe('fail')
    expect(statusFor('input')).toBe('pass')
  })
})

describe('PF-IMG-01 image size', () => {
  it('says when the measured picture is the prepared one', () => {
    const detail = (prep: InputImage['prep']): string | undefined =>
      imageRows({
        mode: 'image',
        targets: [{ imageId: IMG_FRONT, view: null, role: 'input' }],
        findings: [],
        reviews: null,
        catalog: createHunyuanProvider().catalog(),
        rigWanted: false,
        getImage: () => image(IMG_FRONT, { width: 392, height: 392, prep })
      }).find((row) => row.id === 'PF-IMG-01')?.detail?.zh
    expect(detail(null)).toMatch(/^图片短边 392 像素/)
    expect(detail({} as InputImage['prep'])).toMatch(/^处理后的图片短边 392 像素/)
  })
})

describe('preflight:run request', () => {
  it('accepts image findings with every automatic fix', () => {
    const imageFindings = IMAGE_AUTOFIX_IDS.map((autofix) => finding('multiview.same_side', 'warn', { view: 'left', autofix }))
    const parsed = ipcSchemas['preflight:run'].safeParse({ request: generateRequest(harness()), imageFindings, director: null })
    expect(parsed.error?.issues ?? []).toEqual([])
  })
})
