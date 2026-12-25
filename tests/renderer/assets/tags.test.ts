import { beforeEach, expect, it, vi } from 'vitest'
import type { Asset } from '@shared/domain/asset'
import type * as Ui from '@/ui'

const lab = vi.hoisted(() => ({ update: vi.fn(async () => undefined), success: vi.fn(), error: vi.fn() }))
vi.mock('@/stores', async (original) => ({ ...(await original<typeof import('@/stores')>()), useLibraryStore: { getState: () => ({ updateAsset: lab.update }) } }))
vi.mock('@/ui', async (original) => ({ ...(await original<typeof Ui>()), toast: { success: lab.success, error: lab.error } }))

const { addTags } = await import('@/features/assets/actions')

const asset = (id: string, tags: number): Asset => ({ id, tags: Array.from({ length: tags }, (_, index) => `t${index}`) }) as unknown as Asset

beforeEach(() => vi.clearAllMocks())

it('reports the assets whose tags would exceed the limit', async () => {
  expect(await addTags([asset('a', 2), asset('b', 31)], ['forest', 'stone'])).toBe(false)
  expect(lab.update).toHaveBeenCalledTimes(1)
  expect(lab.update).toHaveBeenCalledWith('a', { tags: ['t0', 't1', 'forest', 'stone'] })
  expect(lab.error).toHaveBeenCalledTimes(1)
})
