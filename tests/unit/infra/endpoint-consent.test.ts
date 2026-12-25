import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AppSettings, SettingsPatch } from '@shared/domain/settings'
import { toAppError } from '@shared/common'
import { installConsent } from '@main/ipc/consent'
import type { EndpointQuestion } from '@main/ipc/consent'
import { addressesToConfirm, catalogOrigins } from '@main/ipc/endpointConsent'
import { settingsHandlers } from '@main/ipc/handlers/settings'
import type { IpcCallContext, Services } from '@main/services'
import { createSettingsStore } from '@main/settings'
import { tempDirs, testLogger } from './helpers'

const dirs = tempDirs('m3d-endpoint-consent-')
afterEach(() => dirs.cleanup())

const CATALOGS = {
  model3d: [{ id: 'tripo', regions: [{ id: 'cn', baseUrl: 'https://api.tripo3d.com/v3' }, { id: 'global', baseUrl: 'https://openapi.tripo3d.ai/v3' }] }],
  image: [{ id: 'openai-compat', profiles: [{ id: 'dashscope', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1' }] }],
  llm: [{ id: 'openai-compat', profiles: [{ id: 'ollama', baseUrl: 'http://127.0.0.1:11434/v1' }, { id: 'deepseek', baseUrl: 'https://api.deepseek.com/v1' }] }]
}

function fresh(): { settings: ReturnType<typeof createSettingsStore>; current: AppSettings } {
  const dir = dirs.make()
  const settings = createSettingsStore({ paths: { data: dir, defaultLibraryRoot: 'L' }, log: testLogger() })
  return { settings, current: settings.get() }
}

const hostsOf = (current: AppSettings, patch: SettingsPatch): string[] =>
  addressesToConfirm(current, patch, catalogOrigins(CATALOGS)).map((entry) => `${entry.kind}:${entry.host}`)

describe('addressesToConfirm', () => {
  it('collects the origins of the catalogs', () => {
    expect([...catalogOrigins(CATALOGS)].sort()).toEqual([
      'http://127.0.0.1:11434',
      'https://api.deepseek.com:443',
      'https://api.tripo3d.com:443',
      'https://dashscope.aliyuncs.com:443',
      'https://openapi.tripo3d.ai:443'
    ])
  })

  it('asks once per custom host', () => {
    const { current } = fresh()
    expect(hostsOf(current, { model3d: { providers: { tripo: { baseUrl: 'https://relay.example.com/v3' } } } } as SettingsPatch)).toEqual(['service:relay.example.com'])
    expect(
      hostsOf(current, {
        image: { openaiCompat: { baseUrl: 'https://relay.example.com/v1' } },
        llm: { openaiCompat: { baseUrl: 'https://relay.example.com/v1' }, anthropic: { baseUrl: 'https://other.example.net:8443' } }
      } as SettingsPatch)
    ).toEqual(['service:relay.example.com', 'service:other.example.net:8443'])
  })

  it('skips catalog, local, official and unchanged hosts', () => {
    const { current } = fresh()
    expect(hostsOf(current, { image: { openaiCompat: { baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1' } } } as SettingsPatch)).toEqual([])
    expect(hostsOf(current, { llm: { openaiCompat: { baseUrl: 'http://localhost:1234/v1' } } } as SettingsPatch)).toEqual([])
    expect(hostsOf(current, { model3d: { providers: { tripo: { baseUrl: null } } } } as SettingsPatch)).toEqual([])
    expect(hostsOf(current, { language: 'en' })).toEqual([])
    const moved = { ...current, llm: { ...current.llm, anthropic: { ...current.llm.anthropic, baseUrl: 'https://relay.example.com/a' } } }
    expect(hostsOf(moved, { llm: { anthropic: { baseUrl: 'https://relay.example.com/b' } } } as SettingsPatch)).toEqual([])
    expect(hostsOf(moved, { llm: { anthropic: { baseUrl: 'https://relay.example.org/a' } } } as SettingsPatch)).toEqual(['service:relay.example.org'])
  })

  it('skips addresses the settings store rejects', () => {
    const { current } = fresh()
    expect(hostsOf(current, { llm: { openaiCompat: { baseUrl: 'http://relay.example.com/v1' } } } as SettingsPatch)).toEqual([])
    expect(hostsOf(current, { llm: { openaiCompat: { baseUrl: 'not an address' } } } as SettingsPatch)).toEqual([])
  })

  it('asks about a remote proxy with a user name', () => {
    const { current } = fresh()
    const manual = (host: string, username: string | null, port = 8080): SettingsPatch => ({ proxy: { mode: 'manual', scheme: 'http', host, port, username, bypass: null } })
    expect(hostsOf(current, manual('proxy.example.com', 'me'))).toEqual(['proxy:proxy.example.com:8080'])
    expect(hostsOf(current, manual('127.0.0.1', 'me', 7890))).toEqual([])
    expect(hostsOf(current, manual('proxy.example.com', null))).toEqual([])
    const staged = { ...current, proxy: { mode: 'manual', scheme: 'http', host: 'proxy.example.com', port: 8080, username: null, bypass: null } } as AppSettings
    expect(hostsOf(staged, manual('proxy.example.com', 'me'))).toEqual(['proxy:proxy.example.com:8080'])
    const kept = { ...current, proxy: { mode: 'manual', scheme: 'http', host: 'Proxy.Example.com', port: 8080, username: 'me', bypass: null } } as AppSettings
    expect(hostsOf(kept, manual('proxy.example.com', 'me2'))).toEqual([])
  })
})

describe('settings:patch', () => {
  const ctx: IpcCallContext = { senderId: 7 } as IpcCallContext

  function services(settings: ReturnType<typeof createSettingsStore>, setMeta = vi.fn(async () => undefined)): Services {
    return { settings, secrets: { setMeta }, providers: { catalogs: () => CATALOGS }, unity: { noteTargetChoice: () => undefined }, log: { warn: () => undefined } } as unknown as Services
  }

  it('saves a new address only after confirmation', async () => {
    const { settings } = fresh()
    const asked: EndpointQuestion[] = []
    let answer = false
    installConsent({
      relocation: async () => true,
      projectStart: async () => true,
      endpoint: async (question) => {
        asked.push(question)
        return answer
      }
    })
    const patch = { model3d: { providers: { tripo: { baseUrl: 'https://relay.example.com/v3' } } } } as SettingsPatch
    const refused = await Promise.resolve()
      .then(() => settingsHandlers['settings:patch'](patch, services(settings), ctx))
      .then(
        () => null,
        (thrown: unknown) => toAppError(thrown)
      )
    expect(refused?.kind).toBe('cancelled')
    expect(refused?.details).toMatchObject({ reason: 'not_confirmed' })
    expect(asked).toEqual([{ kind: 'service', hosts: ['relay.example.com'], senderId: 7 }])
    expect(settings.get().model3d.providers.tripo.baseUrl ?? null).toBeNull()

    answer = true
    const saved = await settingsHandlers['settings:patch'](patch, services(settings), ctx)
    expect(saved.model3d.providers.tripo.baseUrl).toBe('https://relay.example.com/v3')

    await settingsHandlers['settings:patch']({ language: 'en' }, services(settings), ctx)
    await settingsHandlers['settings:patch']({ model3d: { providers: { tripo: { baseUrl: null } } } } as SettingsPatch, services(settings), ctx)
    expect(asked).toHaveLength(2)
  })

  it('marks a key as untested when its address changes', async () => {
    const { settings } = fresh()
    const setMeta = vi.fn(async () => undefined)
    const untested = { valid: null, lastTestedAt: null }
    await settingsHandlers['settings:patch']({ llm: { openaiCompat: { profile: 'ollama', baseUrl: 'http://127.0.0.1:11434/v1' } } } as SettingsPatch, services(settings, setMeta), ctx)
    expect(setMeta.mock.calls).toEqual([['llm.openai-compat', untested]])
    await settingsHandlers['settings:patch']({ model3d: { providers: { tripo: { region: 'global' } } } } as SettingsPatch, services(settings, setMeta), ctx)
    expect(setMeta).toHaveBeenCalledTimes(1)
    await settingsHandlers['settings:reset'](undefined, services(settings, setMeta), ctx)
    expect(setMeta).toHaveBeenCalledTimes(2)
  })

  it('saves a new address while the key file is locked', async () => {
    const { settings } = fresh()
    const locked = vi.fn(() => Promise.reject(new Error('EBUSY')))
    const saved = await settingsHandlers['settings:patch']({ llm: { openaiCompat: { profile: 'ollama', baseUrl: 'http://127.0.0.1:11434/v1' } } } as SettingsPatch, services(settings, locked), ctx)
    expect(locked).toHaveBeenCalledTimes(1)
    expect(saved.llm.openaiCompat.profile).toBe('ollama')
  })
})
