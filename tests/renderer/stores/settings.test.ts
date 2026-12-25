// The answer of a patch can arrive after a newer `settings:changed` event.

import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AppSettings } from '@shared/domain/settings'

const pending: Array<{ channel: string; resolve: (value: unknown) => void; reject: (reason: unknown) => void }> = []

vi.mock('@/ipc/client', () => ({
  invoke: (channel: string) =>
    new Promise((resolve, reject) => {
      pending.push({ channel, resolve, reject })
    })
}))

const { useSettingsStore } = await import('@/stores/settings')
const { resetAllStores } = await import('@/stores/registry')

function settings(onboardingCompleted: boolean, language = 'zh-CN'): AppSettings {
  return { language, ui: { onboardingCompleted } } as unknown as AppSettings
}

function answer(channel: string, value: AppSettings): void {
  const index = pending.findIndex((call) => call.channel === channel)
  if (index < 0) throw new Error(`no pending ${channel}`)
  pending.splice(index, 1)[0]!.resolve(value)
}

const completed = (): boolean | undefined => useSettingsStore.getState().settings?.ui.onboardingCompleted

afterEach(() => {
  pending.length = 0
  resetAllStores()
})

describe('settings store', () => {
  it('applies the answer of a patch', async () => {
    const done = useSettingsStore.getState().patch({ language: 'en' })
    answer('settings:patch', settings(false, 'en'))
    await expect(done).resolves.toMatchObject({ language: 'en' })
    expect(useSettingsStore.getState().settings?.language).toBe('en')
    expect(useSettingsStore.getState().status).toBe('ready')
  })

  it('drops a patch answer that is older than an event', async () => {
    const done = useSettingsStore.getState().patch({ language: 'en' })
    useSettingsStore.getState().apply(settings(false, 'en'))
    useSettingsStore.getState().apply(settings(true, 'en'))
    answer('settings:patch', settings(false, 'en'))
    await done
    expect(completed()).toBe(true)
  })

  it('drops a reset answer that is older than an event', async () => {
    useSettingsStore.getState().apply(settings(true))
    const done = useSettingsStore.getState().resetToDefaults()
    useSettingsStore.getState().apply(settings(true, 'zh-CN'))
    useSettingsStore.getState().apply(settings(true, 'en'))
    answer('settings:reset', settings(true, 'zh-CN'))
    await done
    expect(useSettingsStore.getState().settings?.language).toBe('en')
  })

  it('drops the loaded settings when an event came first', async () => {
    const loading = useSettingsStore.getState().load()
    useSettingsStore.getState().apply(settings(true))
    answer('settings:get', settings(false))
    await loading
    expect(completed()).toBe(true)
  })

  it('drops the loaded settings when a patch answer came first', async () => {
    const loading = useSettingsStore.getState().load()
    const done = useSettingsStore.getState().patch({ ui: { onboardingCompleted: true } })
    answer('settings:patch', settings(true))
    await done
    answer('settings:get', settings(false))
    await loading
    expect(completed()).toBe(true)
  })

  it('resolves an overtaken patch with its own answer', async () => {
    const done = useSettingsStore.getState().patch({ language: 'en' })
    useSettingsStore.getState().apply(settings(true, 'en'))
    answer('settings:patch', settings(false, 'en'))
    await expect(done).resolves.toMatchObject({ ui: { onboardingCompleted: false } })
  })
})
