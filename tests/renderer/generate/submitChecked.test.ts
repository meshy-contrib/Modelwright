import { expect, it, vi } from 'vitest'
import type { PreflightReport } from '@shared/domain/preflight'

const lab = vi.hoisted(() => ({ invoke: vi.fn() }))
vi.mock('@/ipc/client', async (original) => ({ ...(await original<typeof import('@/ipc/client')>()), invoke: lab.invoke }))

import { submitChecked } from '@/features/flows/oneClick'
import { IpcError } from '@/ipc/client'

const report = (id: string): PreflightReport => ({ checks: [{ id, status: 'fail', severity: 'block' }], blocking: 1, fixedRequest: {} }) as unknown as PreflightReport

it('asks for a confirmation when only the cost is refused', async () => {
  lab.invoke.mockRejectedValue(new IpcError({ kind: 'validation', message: 'refused', retryable: false, details: { checks: ['PF-ACC-03'] } }))
  expect(await submitChecked(report('PF-ACC-03'))).toMatchObject({ status: 'needs_confirmation', cost: true, rights: false })
})

it('sends nothing when another check blocks', async () => {
  lab.invoke.mockReset()
  expect(await submitChecked(report('PF-IMG-01'))).toMatchObject({ status: 'blocked' })
  expect(lab.invoke).not.toHaveBeenCalled()
})
