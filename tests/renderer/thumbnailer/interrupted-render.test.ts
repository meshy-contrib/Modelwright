// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ThumbnailRequest } from '@shared/ipc/contract'

const RENDERING_KEY = 'modelwright.thumbnailer.rendering'
const SKIPPED_KEY = 'modelwright.thumbnailer.skipped'

const lab = vi.hoisted(() => {
  const webp = new Uint8Array(16)
  webp.set([0x52, 0x49, 0x46, 0x46], 0)
  webp.set([0x57, 0x45, 0x42, 0x50], 8)
  return {
    webp,
    invoke: vi.fn(),
    needed: null as ((request: unknown) => void) | null,
    renders: [] as Array<{ source: unknown; finish: (bytes: Uint8Array) => void; fail: (error: unknown) => void }>
  }
})
vi.mock('@/ipc/client', async (original) => ({
  ...(await original<typeof import('@/ipc/client')>()),
  invoke: lab.invoke,
  on: (_channel: string, listener: (request: unknown) => void) => {
    lab.needed = listener
    return () => {
      lab.needed = null
    }
  }
}))
vi.mock('@/stores', () => ({ logToMain: () => undefined }))
vi.mock('@/viewer', () => ({
  ViewerError: class ViewerError extends Error {},
  ThumbnailRenderer: class {
    render(source: unknown): Promise<Uint8Array> {
      return new Promise((finish, fail) => lab.renders.push({ source, finish, fail }))
    }
    dispose(): void {}
  }
}))
vi.mock('@/features/thumbnailer/turntable', () => ({
  TurntableRenderer: class {
    render(): Promise<Uint8Array> {
      return Promise.resolve(lab.webp)
    }
    dispose(): void {}
  }
}))

import { startThumbnailService } from '@/features/thumbnailer/service'

const request = (versionId: string): ThumbnailRequest =>
  ({ assetId: 'ast_a', versionId, modelUrl: `m3d-asset://lib/assets/ast_a/${versionId}/model.fbx`, format: 'fbx', size: 512, turntable: false, wantFacts: false }) as ThumbnailRequest

const sent = (channel: string): unknown[] => lab.invoke.mock.calls.filter(([name]) => name === channel).map(([, payload]) => payload as unknown)
const ask = (versionId: string): void => lab.needed?.(request(versionId))
const writtenDown = (): string | null => window.localStorage.getItem(RENDERING_KEY)

let stop: (() => void) | null = null
const start = (): void => {
  stop = startThumbnailService({ initialRequestDelayMs: 600_000 })
}

beforeEach(() => {
  lab.invoke.mockReset()
  lab.invoke.mockResolvedValue(undefined)
  lab.renders.length = 0
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => {
  stop?.()
  stop = null
  vi.restoreAllMocks()
  window.localStorage.clear()
})

describe('interrupted thumbnail renders', () => {
  it('records the version while it renders', async () => {
    start()
    expect(writtenDown()).toBeNull()
    ask('ver_a')
    await vi.waitFor(() => expect(lab.renders).toHaveLength(1))
    expect(writtenDown()).toBe('ver_a')
    lab.renders[0]!.finish(lab.webp)
    await vi.waitFor(() => expect(sent('library:setThumbnail')).toHaveLength(1))
    await vi.waitFor(() => expect(writtenDown()).toBeNull())

    ask('ver_b')
    await vi.waitFor(() => expect(lab.renders).toHaveLength(2))
    expect(writtenDown()).toBe('ver_b')
    lab.renders[1]!.fail(new Error('broken file'))
    await vi.waitFor(() => expect(sent('library:thumbnailFailed')).toEqual([{ versionId: 'ver_b', message: 'broken file' }]))
    await vi.waitFor(() => expect(writtenDown()).toBeNull())
    expect(window.localStorage.getItem(SKIPPED_KEY)).toBeNull()
  })

  it('skips a version that was rendering when the window stopped', async () => {
    window.localStorage.setItem(RENDERING_KEY, 'ver_a')
    start()
    const refused = { versionId: 'ver_a', message: expect.stringContaining('window stopped') }
    expect(sent('library:thumbnailFailed')).toEqual([refused])
    expect(writtenDown()).toBeNull()
    expect(JSON.parse(window.localStorage.getItem(SKIPPED_KEY) ?? 'null')).toEqual(['ver_a'])

    ask('ver_a')
    ask('ver_b')
    await vi.waitFor(() => expect(lab.renders).toHaveLength(1))
    expect(lab.renders[0]!.source).toContain('ver_b')
    expect(sent('library:thumbnailFailed')).toEqual([refused, refused])
    lab.renders[0]!.finish(lab.webp)
    await vi.waitFor(() => expect(sent('library:setThumbnail')).toHaveLength(1))
    await vi.waitFor(() => expect(writtenDown()).toBeNull())
    stop?.()

    lab.invoke.mockClear()
    lab.renders.length = 0
    start()
    expect(sent('library:thumbnailFailed')).toEqual([])
    ask('ver_a')
    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(lab.renders).toHaveLength(0)
    expect(sent('library:thumbnailFailed')).toEqual([refused])
    expect(writtenDown()).toBeNull()
  })

  it('forgets the version when the page or the service stops', async () => {
    start()
    ask('ver_a')
    await vi.waitFor(() => expect(lab.renders).toHaveLength(1))
    expect(writtenDown()).toBe('ver_a')
    window.dispatchEvent(new Event('pagehide'))
    expect(writtenDown()).toBeNull()
    stop?.()

    lab.invoke.mockClear()
    start()
    expect(sent('library:thumbnailFailed')).toEqual([])
    expect(window.localStorage.getItem(SKIPPED_KEY)).toBeNull()
    ask('ver_a')
    await vi.waitFor(() => expect(lab.renders).toHaveLength(2))
    expect(writtenDown()).toBe('ver_a')
    stop?.()
    expect(writtenDown()).toBeNull()
  })

  it('renders when the stored list is broken or storage fails', async () => {
    window.localStorage.setItem(SKIPPED_KEY, '{"ver_a":true')
    start()
    ask('ver_a')
    await vi.waitFor(() => expect(lab.renders).toHaveLength(1))
    lab.renders[0]!.finish(lab.webp)
    await vi.waitFor(() => expect(sent('library:setThumbnail')).toHaveLength(1))
    stop?.()

    const denied = (): never => {
      throw new Error('storage is not available')
    }
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(denied)
    expect(() => window.localStorage).toThrow('storage is not available')
    start()
    ask('ver_b')
    await vi.waitFor(() => expect(lab.renders).toHaveLength(2))
    lab.renders[1]!.finish(lab.webp)
    await vi.waitFor(() => expect(sent('library:setThumbnail')).toHaveLength(2))
  })
})
