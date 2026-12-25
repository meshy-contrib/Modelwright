// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import type { AppSettings, SecretStatus } from '@shared/domain/settings'

const invoke = vi.hoisted(() => vi.fn())
vi.mock('@/ipc/client', async (original) => ({ ...(await original<typeof import('@/ipc/client')>()), invoke }))

import { en, ja, zh } from '@/features/settings/messages/network'
import { NetworkScreen } from '@/features/settings/network/NetworkScreen'
import { useSecretsStore, useSettingsStore } from '@/stores'

const password = (updatedAt: string): SecretStatus[] => [{ slot: 'proxy.password', present: true, hint: '1234', updatedAt, valid: null, lastTestedAt: null, region: null, needsReentry: false }]

it('marks the test results as outdated once another proxy password is saved', async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  invoke.mockResolvedValue({ results: [{ url: 'https://api.example.com', ok: false, ms: 5, httpStatus: null, resolvedProxy: 'PROXY 10.0.0.1:8080', error: null }] })
  const proxy = { mode: 'manual', scheme: 'http', host: '10.0.0.1', port: 8080, username: 'me', bypass: null }
  useSettingsStore.setState({ settings: { proxy, network: { plainHttpHosts: [] } } as unknown as AppSettings })
  useSecretsStore.setState({ statuses: password('2026-01-01T00:00:00.000Z') })
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => root.render(<NetworkScreen />))
  const outdated = (): boolean => [zh, en, ja].some((texts) => host.textContent.includes(texts.probe.stale))

  const run = [...host.querySelectorAll('button')].find((button) => [zh, en, ja].some((texts) => button.textContent === texts.probe.run))
  await act(async () => run!.click())
  expect(host.textContent).toContain('https://api.example.com')
  expect(outdated()).toBe(false)
  await act(async () => useSecretsStore.setState({ statuses: password('2026-01-02T00:00:00.000Z') }))
  expect(outdated()).toBe(true)
  await act(async () => root.unmount())
})

it('keeps a user name typed while the proxy address is saved', async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const proxy = { mode: 'manual', scheme: 'http', host: '10.0.0.1', port: 8080, username: null, bypass: null }
  let finish = (): void => undefined
  const patch = (): Promise<void> =>
    new Promise((resolve) => {
      finish = () => {
        useSettingsStore.setState((state) => ({ settings: { ...state.settings!, proxy: { ...proxy, host: '10.0.0.2' } as AppSettings['proxy'] } }))
        resolve()
      }
    })
  useSettingsStore.setState({ settings: { proxy, network: { plainHttpHosts: [] } } as unknown as AppSettings, patch: patch as never })
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => root.render(<NetworkScreen />))
  const address = [...host.querySelectorAll('input')].find((input) => input.value === '10.0.0.1')!
  const type = (input: HTMLInputElement, text: string): Promise<void> =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
  const user = [...host.querySelectorAll('input')].at(-1)!
  await type(address, '10.0.0.2')
  await act(async () => void address.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
  await type(user, 'me')
  await act(async () => finish())
  expect(user.value).toBe('me')
  await act(async () => root.unmount())
})
