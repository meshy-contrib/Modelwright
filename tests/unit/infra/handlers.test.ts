import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { appHandlers } from '@main/ipc/handlers/app'
import { engineHandlers } from '@main/ipc/handlers/engine'
import { libraryHandlers } from '@main/ipc/handlers/library'
import { secretsHandlers } from '@main/ipc/handlers/secrets'
import { appError } from '@shared/common'
import type { AssetId } from '@shared/common'
import type { Services } from '@main/services'
import { defaultSettings } from '@main/settings/defaults'

const saveDialog = vi.hoisted(() => vi.fn())
vi.mock('electron', () => ({
  app: { getPath: () => tmpdir() },
  BrowserWindow: { fromWebContents: () => null },
  webContents: { fromId: () => null },
  dialog: { showSaveDialog: saveDialog },
  protocol: {},
  shell: {}
}))

const ctx = { senderId: 1 }

describe('saving a key', () => {
  function setup(outcome = { ok: false, failure: 'network' }) {
    const settings = defaultSettings('C:/library')
    settings.model3d.providers.tripo.region = 'global'
    const patch = vi.fn(async () => settings)
    const setMeta = vi.fn(async () => undefined)
    const testKey = vi.fn(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5))
      return outcome
    })
    const services = {
      clock: { now: () => 0 },
      log: { warn: () => undefined },
      settings: { get: () => settings, patch },
      secrets: { set: async () => undefined, statusOf: async (slot: string) => ({ slot, present: true, needsReentry: false, updatedAt: '2026-01-01T00:00:00.000Z', hint: 'abcd' }), setMeta },
      providers: { model3d: () => ({ testKey }), context: () => ({}) }
    } as unknown as Services
    return { services, setMeta, testKey }
  }

  it('leaves the region of the key to the test when another region is selected', async () => {
    const { services, setMeta, testKey } = setup()
    await secretsHandlers['secrets:set']({ slot: 'tripo', value: 'tsk_1', region: 'global' }, services, ctx)
    await secretsHandlers['secrets:test']({ slot: 'tripo' }, services, ctx)
    expect(testKey).toHaveBeenCalledTimes(1)
    expect(setMeta).not.toHaveBeenCalled()
  })

  it('tests a Meshy key', async () => {
    const { services, setMeta, testKey } = setup({ ok: false, failure: 'auth' })
    await secretsHandlers['secrets:set']({ slot: 'meshy', value: 'msy_1', region: null }, services, ctx)
    await vi.waitFor(() => expect(setMeta).toHaveBeenCalledWith('meshy', expect.objectContaining({ valid: false })))
    expect(testKey).toHaveBeenCalledTimes(1)
  })

  it('shares the running test with the page', async () => {
    const { services, testKey } = setup()
    await secretsHandlers['secrets:set']({ slot: 'tripo', value: 'tsk_1', region: 'auto' }, services, ctx)
    expect(await secretsHandlers['secrets:test']({ slot: 'tripo' }, services, ctx)).toMatchObject({ slot: 'tripo', failure: 'network' })
    expect(testKey).toHaveBeenCalledTimes(1)
  })
})

describe('GLB export', () => {
  it('names the reason when the file cannot be written', async () => {
    saveDialog.mockResolvedValue({ canceled: false, filePath: path.join(tmpdir(), 'm3d-no-such-folder', 'Rider.glb') })
    const services = { db: { get: () => undefined, migrate: () => undefined } } as unknown as Services
    await expect(appHandlers['app:saveBytes']({ name: 'Rider', kind: 'glb', bytes: new ArrayBuffer(4) }, services, ctx)).rejects.toMatchObject({
      error: { kind: 'io', messageZh: '文件或文件夹不存在', details: { code: 'ENOENT' } }
    })
  })
})

describe('deleting a character', () => {
  it('cancels its part models that wait in the queue', async () => {
    const job = (id: string, handle: object | null) => ({ id, status: 'queued', steps: [{ op: 'multiview_to_3d', handle, pendingSubmitAt: null }] })
    const stopJob = vi.fn()
    let plan: object | null = { parts: ['job_waiting', 'job_sent'].map((jobId) => ({ model: { status: 'generating', jobId } })) }
    const deleteAssets = async (): Promise<void> => {
      plan = null
    }
    const services = {
      library: { deleteAssets, readPartsPlan: async () => plan },
      jobs: { snapshot: () => ({ jobs: [job('job_waiting', null), job('job_sent', {}), job('job_other', null)] }), stopJob }
    } as unknown as Services
    await libraryHandlers['library:delete']({ assetIds: ['ast_rider' as AssetId], permanent: true }, services, ctx)
    expect(stopJob.mock.calls).toEqual([['job_waiting']])
  })
})

describe('bridge restart', () => {
  it('reports why the bridge did not start', async () => {
    const restartBridge = vi.fn(async () => undefined)
    const bridge = { status: () => ({ running: false, port: null, error: appError('io', 'no free port') }) }
    const services = { bridge, restartBridge } as unknown as Services
    await expect(Promise.resolve().then(() => engineHandlers['engine:restartBridge'](undefined, services, ctx))).rejects.toMatchObject({ error: { kind: 'io' } })
    expect(restartBridge).toHaveBeenCalledTimes(1)
  })
})
