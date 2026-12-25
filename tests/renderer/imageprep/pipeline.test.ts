import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { InputImage } from '@shared/domain/image'
import { frameLayout } from '@/workers/image/frame-math'

const lab = vi.hoisted(() => ({ open: vi.fn() }))
vi.mock('@/features/imageprep/session', () => ({ PrepSession: { open: lab.open } }))
const image = { size: 1024, maxSide: null, foregroundRatio: 0.85, maxBytes: 6000, maxBase64Bytes: 8000 }
vi.mock('@/stores', () => ({
  useProvidersStore: {
    getState: () => ({
      catalogs: { model3d: [{ id: 'meshy', image, multiview: null }, { id: 'hunyuan', image, multiview: { max: 8, maxTotalBytes: 6000, maxTotalBase64Bytes: 8000 } }] }
    })
  }
}))
vi.mock('@/lib/asset-url', () => ({ resolveAssetUrl: (url: string) => url }))

const { applyStoredFix, limitsOf, prepareStoredImage, sessionFor } = await import('@/features/imageprep/pipeline')

afterEach(() => vi.unstubAllGlobals())

const stored = { id: 'img', kind: 'concept', url: 'x', width: 2048, height: 1536, origin: { type: 'clipboard' } } as unknown as InputImage

beforeEach(() => {
  vi.stubGlobal('fetch', async () => new Response(new Uint8Array([1])))
  lab.open.mockReset().mockRejectedValue(new Error('stop'))
})

it('prepares a stored picture at its own size', async () => {
  await expect(prepareStoredImage(stored, 'meshy')).rejects.toThrow('stop')
  expect(lab.open.mock.calls[0]?.[2]).toMatchObject({ frame: { size: 2048 } })
})

it('gives each picture of a view set its share of the total size limit', async () => {
  await expect(prepareStoredImage(stored, 'hunyuan', {}, 4)).rejects.toThrow('stop')
  expect(lab.open.mock.calls[0]?.[3]).toMatchObject({ image: { maxBytes: 1500, maxBase64Bytes: 2000 } })
})

it('reopens a narrow sheet view at the scale of its sheet', async () => {
  const prep = { options: { matting: {}, frame: { allowUpscale: false } }, foregroundRatio: 0.34, background: 'white' }
  const prepared = { ...stored, kind: 'prepared', origin: { type: 'sheet_split', sourceImageId: 'sheet', view: 'left' }, prep } as unknown as InputImage
  await expect(sessionFor({ source: null, prepared }, 'meshy')).rejects.toThrow('stop')
  const options = lab.open.mock.calls[0]?.[2]
  expect(frameLayout({ x: 0, y: 0, w: 340, h: 200 }, options.frame, { minSide: 1, maxSide: null }).window.w).toBeCloseTo(1000)
})

it('stores no new picture when a fix changes nothing', async () => {
  const session = { matte: vi.fn(), autoLevels: async () => null, prepare: vi.fn(), options: {} }
  lab.open.mockResolvedValue(session)
  expect(await applyStoredFix({ source: stored, prepared: { ...stored, prep: null }, findings: [], maskSource: null, review: null }, 'auto-levels', 'meshy')).toBeNull()
  expect(session.prepare).not.toHaveBeenCalled()
  expect(await sessionFor({ source: stored, prepared: stored }, 'meshy')).toMatchObject({ session, resumed: true })
})

it('gives a picture of one view slot its share of a full set', async () => {
  expect(await limitsOf('hunyuan', true)).toMatchObject({ image: { maxBytes: 750, maxBase64Bytes: 1000 } })
  expect(await limitsOf('hunyuan')).toMatchObject({ image: { maxBytes: 6000, maxBase64Bytes: 8000 } })
  expect(await limitsOf('meshy', true)).toMatchObject({ image: { maxBytes: 6000, maxBase64Bytes: 8000 } })
})
