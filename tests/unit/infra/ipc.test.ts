import { describe, expect, it } from 'vitest'
import { AppFailure, appError } from '@shared/common'
import type { Result } from '@shared/common'
import type { AppSettings } from '@shared/domain/settings'
import { IPC_EVENT, IPC_INVOKE } from '@shared/ipc/contract'
import { createIpcEventEmitter } from '@main/ipc/events'
import type { EventTargetLike } from '@main/ipc/events'
import { createSenderGuard, dispatchIpc, installIpcRouter } from '@main/ipc/router'
import type { InvokeEventLike, IpcHandlerTable, IpcMainLike, IpcRouterDeps, SenderFrameLike } from '@main/ipc/router'
import type { Services } from '@main/services'
import { defaultSettings } from '@main/settings/defaults'
import { testLogger } from './helpers'

const APP_ORIGIN = 'm3d-app://app'
const trustedFrame: SenderFrameLike = { url: `${APP_ORIGIN}/index.html#/workspace`, parent: null }
const eventFrom = (frame: SenderFrameLike | null, id = 7): InvokeEventLike => ({ sender: { id }, senderFrame: frame })

function fakeIpcMain(): IpcMainLike & { invoke(event: InvokeEventLike, ...args: unknown[]): Promise<unknown>; channels(): string[] } {
  const table = new Map<string, (event: InvokeEventLike, ...args: unknown[]) => Promise<unknown>>()
  return {
    handle: (channel, listener) => {
      if (table.has(channel)) throw new Error(`Attempted to register a second handler for '${channel}'`)
      table.set(channel, listener)
    },
    removeHandler: (channel) => void table.delete(channel),
    invoke: (event, ...args) => {
      const listener = table.get(IPC_INVOKE)
      if (!listener) return Promise.reject(new Error(`No handler registered for '${IPC_INVOKE}'`))
      return listener(event, ...args)
    },
    channels: () => [...table.keys()]
  }
}

function setup(handlers: Partial<IpcHandlerTable>): {
  deps: IpcRouterDeps
  ipcMain: ReturnType<typeof fakeIpcMain>
  log: ReturnType<typeof testLogger>
  services: Services
  call(channel: unknown, payload?: unknown, frame?: SenderFrameLike | null): Promise<Result<unknown>>
} {
  const ipcMain = fakeIpcMain()
  const log = testLogger()
  const services = { marker: 'services' } as unknown as Services
  const deps: IpcRouterDeps = {
    ipcMain,
    services,
    handlers,
    isTrustedSender: createSenderGuard({ appOrigin: APP_ORIGIN, devServerUrl: 'http://localhost:5173/' }),
    log
  }
  installIpcRouter(deps)
  return {
    deps,
    ipcMain,
    log,
    services,
    call: (channel, payload, frame = trustedFrame) => ipcMain.invoke(eventFrom(frame), channel, payload) as Promise<Result<unknown>>
  }
}

describe('installIpcRouter', () => {
  it('registers one handler and removes it again', () => {
    const ipcMain = fakeIpcMain()
    const uninstall = installIpcRouter({ ipcMain, services: {} as unknown as Services, handlers: {}, isTrustedSender: () => true, log: testLogger() })
    expect(ipcMain.channels()).toEqual(['m3d:invoke'])
    uninstall()
    expect(ipcMain.channels()).toEqual([])
  })
})

describe('dispatch', () => {
  it('passes payload, services and context and wraps the result', async () => {
    const calls: unknown[] = []
    const settings: AppSettings = defaultSettings('L')
    const { call, services } = setup({
      'settings:patch': (req, s, ctx) => {
        calls.push([req, s, ctx])
        return Promise.resolve(settings)
      }
    })
    const result = await call('settings:patch', { language: 'en', junk: 1 })
    expect(result).toEqual({ ok: true, data: settings })
    expect(calls).toHaveLength(1)
    expect(calls[0]).toEqual([{ language: 'en', junk: 1 }, services, { senderId: 7 }])
  })

  it('strips keys the schema does not know', async () => {
    const calls: unknown[] = []
    const { call } = setup({
      'engine:projects': (req) => {
        calls.push(req)
        return Promise.resolve({ projects: [], missing: [] })
      }
    })
    expect(await call('engine:projects', { refresh: true, junk: 1 })).toEqual({ ok: true, data: { projects: [], missing: [] } })
    expect(calls).toEqual([{ refresh: true }])
  })

  it('accepts synchronous handlers and requests without payload', async () => {
    const { call } = setup({ 'settings:get': () => defaultSettings('L') })
    const result = await call('settings:get')
    expect(result.ok).toBe(true)
    const withPayload = await call('settings:get', { unexpected: true })
    expect(withPayload).toMatchObject({ ok: false, error: { kind: 'validation' } })
  })

  it('rejects an invalid payload before the handler runs', async () => {
    let called = false
    const { call } = setup({
      'secrets:set': () => {
        called = true
        throw new Error('must not run')
      }
    })
    const result = await call('secrets:set', { slot: 'not-a-slot', value: 'tsk_SUPER_SECRET_VALUE', region: null })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.kind).toBe('validation')
    expect(result.error.retryable).toBe(false)
    expect(result.error.details).toMatchObject({ channel: 'secrets:set', issues: [{ path: 'slot' }] })
    expect(called).toBe(false)
    expect(JSON.stringify(result)).not.toContain('SUPER_SECRET')
  })

  it('rejects unknown channels', async () => {
    const { call } = setup({})
    for (const channel of ['nope:channel', '__proto__', 'constructor', 42, null, undefined, { toString: () => 'settings:get' }]) {
      const result = await call(channel)
      expect(result).toMatchObject({ ok: false, error: { kind: 'validation' } })
    }
  })

  it('answers unsupported for a channel without a handler', async () => {
    const { call } = setup({})
    expect(await call('settings:get')).toMatchObject({ ok: false, error: { kind: 'unsupported' } })
  })

  it('returns the error of an AppFailure unchanged', async () => {
    const error = appError('auth', 'Key rejected', { messageZh: '密钥无效', details: { slot: 'tripo' } })
    const { call, log } = setup({
      'settings:reset': () => {
        throw new AppFailure(error)
      }
    })
    expect(await call('settings:reset')).toEqual({ ok: false, error })
    expect(log.lines.some((l) => l.level === 'warn' && l.message.includes('settings:reset'))).toBe(true)
  })

  it('logs an unknown error and answers internal', async () => {
    const { call, log } = setup({ 'settings:reset': () => Promise.reject(new TypeError('x is not a function')) })
    const result = await call('settings:reset')
    expect(result).toEqual({ ok: false, error: { kind: 'internal', message: 'x is not a function', retryable: false } })
    expect(log.lines.some((l) => l.level === 'error' && l.message.includes('settings:reset'))).toBe(true)
  })

  it('answers canceled for an AbortError without logging', async () => {
    const { call, log } = setup({ 'settings:reset': () => Promise.reject(new DOMException('aborted', 'AbortError')) })
    expect(await call('settings:reset')).toMatchObject({ ok: false, error: { kind: 'cancelled' } })
    expect(log.lines).toHaveLength(0)
  })

  it('keeps request payloads out of the log', async () => {
    const { call, log } = setup({
      'secrets:set': () => {
        throw new Error('disk full')
      }
    })
    await call('secrets:set', { slot: 'tripo', value: 'tsk_SUPER_SECRET_VALUE', region: null })
    expect(JSON.stringify(log.lines)).not.toContain('SUPER_SECRET')
  })

  it('resolves when the handler throws a string', async () => {
    const { deps } = setup({
      'settings:get': () => {
        throw 'a string'
      }
    })
    await expect(dispatchIpc(deps, eventFrom(trustedFrame), 'settings:get', undefined)).resolves.toMatchObject({
      ok: false,
      error: { kind: 'internal', message: 'a string' }
    })
  })
})

describe('sender check', () => {
  const guard = createSenderGuard({ appOrigin: APP_ORIGIN, devServerUrl: 'http://localhost:5173/' })

  it('trusts top-level frames of the app and the dev server', () => {
    expect(guard({ url: 'm3d-app://app/index.html', parent: null })).toBe(true)
    expect(guard({ url: 'm3d-app://app', parent: null })).toBe(true)
    expect(guard({ url: 'http://localhost:5173/', parent: null })).toBe(true)
    expect(guard({ url: 'http://localhost:5173/src/main.tsx', parent: null })).toBe(true)
    expect(guard({ url: 'm3d-app://app/index.html', parent: {} })).toBe(false)
  })

  it('rejects other origins and a missing frame', () => {
    for (const url of [
      'm3d-app://app.evil/index.html',
      'm3d-app://application/index.html',
      'm3d-asset://lib/assets/x.html',
      'http://localhost:51730/',
      'http://localhost:5173.evil.example/',
      'https://localhost:5173/',
      'file:///C:/index.html',
      'about:blank',
      'data:text/html,<script>1</script>',
      ''
    ]) {
      expect(guard({ url, parent: null }), url).toBe(false)
    }
    expect(guard(null)).toBe(false)
  })

  it('rejects the dev server in production', () => {
    const production = createSenderGuard({ appOrigin: APP_ORIGIN, devServerUrl: null })
    expect(production({ url: 'http://localhost:5173/', parent: null })).toBe(false)
    expect(production({ url: 'm3d-app://app/index.html', parent: null })).toBe(true)
  })

  it('refuses untrusted frames before the handler runs', async () => {
    let called = 0
    const { call, deps } = setup({ 'settings:get': () => (called++, defaultSettings('L')) })
    expect(await call('settings:get', undefined, { url: 'https://evil.example/', parent: null })).toMatchObject({ ok: false, error: { kind: 'validation' } })
    expect(await call('settings:get', undefined, null)).toMatchObject({ ok: false, error: { kind: 'validation' } })
    expect(await call('settings:get', undefined, { url: 'm3d-app://app/index.html', parent: { url: 'x' } })).toMatchObject({ ok: false })
    // destroyed WebContents
    const exploding = { sender: { id: 1 } } as InvokeEventLike
    Object.defineProperty(exploding, 'senderFrame', {
      get: () => {
        throw new Error('Render frame was disposed')
      }
    })
    expect(await dispatchIpc(deps, exploding, 'settings:get', undefined)).toMatchObject({ ok: false, error: { kind: 'validation' } })
    expect(called).toBe(0)
  })
})

describe('event emitter', () => {
  function target(destroyed = false): EventTargetLike & { sent: unknown[][] } {
    const sent: unknown[][] = []
    return { sent, isDestroyed: () => destroyed, send: (...args) => void sent.push(args) }
  }

  it('sends events to every open window', () => {
    const a = target()
    const b = target()
    const gone = target(true)
    const emitter = createIpcEventEmitter({ targets: () => [a, gone, b], log: testLogger() })
    const settings = defaultSettings('L')
    emitter.emit('settings:changed', settings)
    emitter.emit('app:notice', { level: 'info', message: { zh: '你好', en: 'hello', ja: 'hello' } })
    expect(a.sent).toEqual([
      [IPC_EVENT, 'settings:changed', settings],
      [IPC_EVENT, 'app:notice', { level: 'info', message: { zh: '你好', en: 'hello', ja: 'hello' } }]
    ])
    expect(b.sent).toHaveLength(2)
    expect(gone.sent).toHaveLength(0)
  })

  it('continues when one window throws', () => {
    const good = target()
    const bad: EventTargetLike = {
      isDestroyed: () => false,
      send: () => {
        throw new Error('Object has been destroyed')
      }
    }
    const log = testLogger()
    createIpcEventEmitter({ targets: () => [bad, good], log }).emit('secrets:changed', [])
    expect(good.sent).toHaveLength(1)
    expect(log.lines.some((l) => l.level === 'warn')).toBe(true)
  })

  it('reads the window list on every emit', () => {
    const list: Array<ReturnType<typeof target>> = []
    const emitter = createIpcEventEmitter({ targets: () => list, log: testLogger() })
    emitter.emit('secrets:changed', [])
    const late = target()
    list.push(late)
    emitter.emit('secrets:changed', [])
    expect(late.sent).toHaveLength(1)
  })
})
