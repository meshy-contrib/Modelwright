// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'

const invoke = vi.hoisted(() => vi.fn())
vi.mock('@/ipc/client', async (original) => ({ ...(await original<typeof import('@/ipc/client')>()), invoke, on: () => () => undefined }))

import { useDeliveryHistory } from '@/features/engine/components/useDeliveryHistory'

let history: ReturnType<typeof useDeliveryHistory>
function Probe() {
  history = useDeliveryHistory(null, '')
  return null
}

it('shows loading while a failed first load is retried', async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const root = createRoot(document.createElement('div'))
  invoke.mockRejectedValueOnce(new Error('busy'))
  await act(async () => root.render(<Probe />))
  expect(history.status).toBe('error')

  let answer: (page: unknown) => void = () => undefined
  invoke.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
  await act(async () => history.reload())
  expect(history).toMatchObject({ status: 'loading', error: null })
  await act(async () => answer({ deliveries: [], total: 0 }))
  expect(history.status).toBe('ready')
  await act(async () => root.unmount())
})
