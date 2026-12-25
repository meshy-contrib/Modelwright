// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { PlacementField } from '@/features/workspace/panels/PlacementField'

it('ignores an emptied field and shows the value again on blur', async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const onValue = vi.fn()
  await act(async () => root.render(<PlacementField label="x" value={12.5} step="0.5" onValue={onValue} />))
  const input = host.querySelector('input')!
  const type = (value: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
  await type('')
  expect(onValue).not.toHaveBeenCalled()
  await act(async () => void input.dispatchEvent(new FocusEvent('focusout', { bubbles: true })))
  expect(input.value).toBe('12.5')
  await type('3')
  expect(onValue).toHaveBeenCalledWith(3)
  await act(async () => root.unmount())
  host.remove()
})
