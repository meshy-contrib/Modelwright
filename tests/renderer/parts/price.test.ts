import { expect, it, vi } from 'vitest'

const lab = vi.hoisted(() => ({ submit: vi.fn() }))
vi.mock('@/ipc/client', () => ({ invoke: async () => ({ asset: { deletedAt: null } }) }))
vi.mock('@/features/flows/oneClick', () => ({
  blockingChecks: () => [],
  buildGenerateRequest: async () => ({ request: { chain: [], params: {} } }),
  runPreflight: async () => ({ cost: { amount: 30, max: 30 }, checks: [{ id: 'PF-ACC-04', status: 'fail' }] }),
  submitChecked: lab.submit
}))

import { generatePart } from '@/features/workspace/parts/generate'

it('asks with the estimate before a part model is paid at Meshy', async () => {
  const sheet = { status: 'approved', views: { front: 'img_front' } }
  const part = { spec: { id: 'head', label: { zh: '头' } }, sheets: { geometry: sheet, texture: sheet } }
  const input = { plan: { assetId: 'ast_rider' }, part, provider: 'meshy', acks: null } as unknown as Parameters<typeof generatePart>[0]
  expect(await generatePart(input)).toMatchObject({ status: 'needs_confirmation', cost: { amount: 30 }, rights: true })
  expect(lab.submit).not.toHaveBeenCalled()
})
