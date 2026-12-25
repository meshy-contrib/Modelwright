// @vitest-environment happy-dom

import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TextSetting } from '@/features/settings/components/TextSetting'
import { useBackNavigation } from '@/features/shell/back'

let root: Root
let host: HTMLElement
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
})

const input = (): HTMLInputElement => host.querySelector('input')!
const type = (text: string): Promise<void> =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input(), text)
    input().dispatchEvent(new Event('input', { bubbles: true }))
  })
const enter = (): Promise<void> => act(async () => void input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))

it('keeps text typed while a text setting is saved', async () => {
  let finish = (): void => undefined
  function Setting() {
    const [value, setValue] = useState('old')
    const commit = (next: string): Promise<boolean> =>
      new Promise((resolve) => {
        finish = () => {
          setValue(next)
          resolve(true)
        }
      })
    return <TextSetting value={value} onCommit={commit} />
  }
  await act(async () => root.render(<Setting />))
  await type('new')
  await enter()
  await type('newer')
  await act(async () => finish())
  expect(input().value).toBe('newer')
})

it('saves the focused text setting when a shortcut goes back', async () => {
  const commit = vi.fn(() => true)
  let goBack = (): void => undefined
  function Page() {
    goBack = useBackNavigation().goBack
    return <TextSetting value="old" onCommit={commit} />
  }
  window.history.replaceState({ idx: 1 }, '')
  await act(async () =>
    root.render(
      <MemoryRouter>
        <Page />
      </MemoryRouter>
    )
  )
  input().focus()
  await type('new')
  await act(async () => goBack())
  expect(commit).toHaveBeenCalledWith('new')
})
