import { expect, it, vi } from 'vitest'

const lab = vi.hoisted(() => ({ channels: [] as string[], submit: vi.fn() }))
vi.mock('@/ipc/client', () => ({
  invoke: async (channel: string) => {
    lab.channels.push(channel)
    return { asset: { deletedAt: '2026-12-25T00:00:00.000Z' } }
  }
}))
vi.mock('@/features/flows/oneClick', () => ({ buildGenerateRequest: async () => ({ request: { chain: [], params: {} } }), runPreflight: async () => ({}), submitChecked: lab.submit }))

import { generatePart } from '@/features/workspace/parts/generate'
import { drawSheet } from '@/features/workspace/parts/run'

const plan = { assetId: 'ast_rider' }

it('draws no sheet for a deleted character', async () => {
  const input = { plan, prepared: { partId: 'head', kind: 'geometry', attempt: 1 } } as unknown as Parameters<typeof drawSheet>[0]
  expect(await drawSheet(input)).toBeNull()
  expect(lab.channels).toEqual(['library:get'])
})

it('submits no part model for a deleted character', async () => {
  const sheet = { status: 'approved', views: { front: 'img_front' } }
  const part = { spec: { id: 'head', label: { zh: '头' } }, sheets: { geometry: sheet, texture: sheet } }
  expect(await generatePart({ plan, part } as unknown as Parameters<typeof generatePart>[0])).toBeNull()
  expect(lab.submit).not.toHaveBeenCalled()
})
