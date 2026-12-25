import { describe, expect, it } from 'vitest'
import { failure } from '@shared/common'
import type { ConnectedEditor, ConnectProgress, UnityProject } from '@shared/domain/engine'
import { createConnector } from '@main/core/unity/connect'
import type { ConnectorDeps } from '@main/core/unity/connect'

const silent = { debug() {}, info() {}, warn() {}, error() {}, child() {
  return silent
} } as unknown as ConnectorDeps['log']

const PROJECT = 'D:\\我的游戏\\作品\\第一次练习'

function project(patch: Partial<UnityProject> = {}): UnityProject {
  return {
    path: PROJECT,
    name: '第一次练习',
    editor: { raw: '6000.6.4f1', major: 6000, minor: 6, patch: 4, type: 'f', build: 1, china: false, revision: null, tuanjieVersion: null, flavor: 'unity' },
    supported: true,
    openState: 'closed',
    gltfImporter: { id: 'none', version: null, recommendedGltfast: '6.20.0' },
    plugin: { installed: false, version: null, mode: null, bundledVersion: '0.1.34', state: 'not_installed', fileVersion: null },
    ...patch
  } as unknown as UnityProject
}

function editor(patch: Partial<ConnectedEditor> = {}): ConnectedEditor {
  return { editorId: 'e1', projectPath: PROJECT, pluginVersion: '0.1.34', gltfImporter: 'com.unity.cloud.gltfast', ...patch } as unknown as ConnectedEditor
}

function world(options: { project?: UnityProject | null; live?: ConnectedEditor | null; exe?: string | null; timing?: ConnectorDeps['timing']; saveFails?: boolean } = {}) {
  const calls: string[] = []
  const emitted: ConnectProgress[] = []
  let register: (e: ConnectedEditor) => void = () => undefined
  let failWait: (e: unknown) => void = () => undefined
  let exit: (code: number | null) => void = () => undefined
  const waits: Array<(e: ConnectedEditor) => boolean> = []
  const deps: ConnectorDeps = {
    inspect: async () => {
      calls.push('inspect')
      return options.project === undefined ? project() : options.project
    },
    installPlugin: async () => {
      calls.push('installPlugin')
      return {} as never
    },
    installGltf: async () => {
      calls.push('installGltf')
      return { state: 'pending_restart' }
    },
    focusEditor: async () => {
      calls.push('focus')
      return true
    },
    findEditor: () => options.live ?? null,
    waitForEditor: (_p, predicate) =>
      new Promise((resolve, reject) => {
        calls.push('wait')
        waits.push(predicate)
        register = (e) => (predicate(e) ? resolve(e) : undefined)
        failWait = reject
      }),
    findExecutable: async () => {
      calls.push('findExe')
      return options.exe === undefined ? 'C:\\Program Files\\Unity\\Hub\\Editor\\6000.6.4f1\\Editor\\Unity.exe' : options.exe
    },
    launch: () => {
      calls.push('launch')
      return { exited: new Promise((resolve) => (exit = resolve)) }
    },
    saveAsDefault: async (p) => {
      calls.push(`save:${p}`)
      if (options.saveFails === true) throw new Error('settings could not be written')
      return true
    },
    remember: async (p) => {
      calls.push(`remember:${p}`)
    },
    choice: () => '1',
    claim: () => '1',
    now: () => Date.parse('2026-11-20T00:00:00Z'),
    emit: (p) => emitted.push(p),
    log: silent,
    ...(options.timing ? { timing: options.timing } : {})
  }
  const connector = createConnector(deps)
  const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))
  const until = async (step: string): Promise<void> => {
    for (let i = 0; i < 50 && connector.state(PROJECT)?.step !== step; i++) await tick()
  }
  return { connector, calls, emitted, register: (e: ConnectedEditor) => register(e), failWait: (e: unknown) => failWait(e), exit: (code: number | null) => exit(code), until, waits }
}

describe('Unity connector', () => {
  it('installs the plugin, starts Unity and saves the default', async () => {
    const w = world()
    await w.connector.connect(PROJECT, 'default')
    await w.until('waiting')
    expect(w.calls).toEqual(['inspect', 'installPlugin', 'installGltf', `remember:${PROJECT}`, 'findExe', 'launch', 'wait'])
    expect(w.connector.state(PROJECT)).toMatchObject({ step: 'waiting', launched: true, connected: false, savedAsDefault: false })
    w.register(editor({ pluginVersion: '0.1.20' }))
    expect(w.connector.state(PROJECT)?.connected).toBe(false)
    w.register(editor())
    const end = await w.connector.settled(PROJECT)
    expect(end).toMatchObject({ step: 'ready', connected: true, savedAsDefault: true, problem: null })
    expect(w.calls.filter((c) => c.startsWith('save:'))).toEqual([`save:${PROJECT}`])
  })

  it('is ready at once for a connected project', async () => {
    const w = world({ live: editor(), project: project({ openState: 'open', plugin: { installed: true, version: '0.1.34', mode: 'embedded', bundledVersion: '0.1.34', state: 'up_to_date', fileVersion: '0.1.34' } }) })
    await w.connector.connect(PROJECT, 'default')
    expect(await w.connector.settled(PROJECT)).toMatchObject({ step: 'ready', connected: true, launched: false })
    expect(w.calls).toEqual(['inspect', `remember:${PROJECT}`, `save:${PROJECT}`])
  })

  it('focuses Unity when the project is already open', async () => {
    const w = world({ project: project({ openState: 'open' }) })
    await w.connector.connect(PROJECT, 'default')
    await w.until('waiting')
    expect(w.calls).toEqual(['inspect', 'installPlugin', `remember:${PROJECT}`, 'focus', 'wait'])
    w.register(editor())
    expect(await w.connector.settled(PROJECT)).toMatchObject({ step: 'ready', launched: false })
  })

  it('lists the project and fails without an editor of its version', async () => {
    const w = world({ exe: null })
    await w.connector.connect(PROJECT, 'default')
    const end = await w.connector.settled(PROJECT)
    expect(end).toMatchObject({ step: 'failed', problem: { code: 'no_editor' }, editorVersion: '6000.6.4f1' })
    expect(end?.problem?.message.zh).toContain('Unity 6000.6.4f1')
    expect(w.calls).toContain(`remember:${PROJECT}`)
    expect(w.calls).not.toContain('launch')
    expect(w.calls.some((c) => c.startsWith('save:'))).toBe(false)
  })

  it('stays connected when the default cannot be saved', async () => {
    const w = world({ saveFails: true })
    await w.connector.connect(PROJECT, 'default')
    await w.until('waiting')
    w.register(editor())
    expect(await w.connector.settled(PROJECT)).toMatchObject({ step: 'ready', connected: true, savedAsDefault: false, problem: null })
  })

  it('fails when Unity quits before it connects', async () => {
    const w = world()
    await w.connector.connect(PROJECT, 'default')
    await w.until('waiting')
    w.exit(1)
    expect(await w.connector.settled(PROJECT)).toMatchObject({ step: 'failed', problem: { code: 'editor_exited' }, savedAsDefault: false })
    expect(w.calls.some((c) => c.startsWith('save:'))).toBe(false)
  })

  it('fails when Unity.exe cannot be started', async () => {
    const w = world()
    await w.connector.connect(PROJECT, 'default')
    await w.until('waiting')
    w.exit(-1)
    expect(await w.connector.settled(PROJECT)).toMatchObject({ step: 'failed', problem: { code: 'launch_failed' } })
  })

  it('saves no default after a cancel', async () => {
    const w = world()
    await w.connector.connect(PROJECT, 'default')
    await w.until('waiting')
    w.connector.cancel(PROJECT)
    expect(await w.connector.settled(PROJECT)).toMatchObject({ step: 'cancelled', savedAsDefault: false })
    expect(w.calls.some((c) => c.startsWith('save:'))).toBe(false)
  })

  it('reports a timeout while waiting for Unity', async () => {
    const w = world()
    await w.connector.connect(PROJECT, 'default')
    await w.until('waiting')
    w.failWait(Object.assign(new Error('timeout'), { error: { kind: 'timeout' } }))
    expect(await w.connector.settled(PROJECT)).toMatchObject({ step: 'failed', problem: { code: 'timeout' } })
  })

  it('keeps waiting for Unity after a restart of the bridge', async () => {
    const w = world()
    await w.connector.connect(PROJECT, 'default')
    await w.until('waiting')
    w.failWait(failure('cancelled', 'stopped', '', '', { details: { reason: 'stopped' } }))
    await new Promise((resolve) => setTimeout(resolve, 0))
    w.register(editor())
    expect(await w.connector.settled(PROJECT)).toMatchObject({ step: 'ready', connected: true, problem: null })
  })

  it('leaves the default alone for a one-time connection', async () => {
    const w = world()
    await w.connector.connect(PROJECT, 'once')
    await w.until('waiting')
    w.register(editor())
    expect(await w.connector.settled(PROJECT)).toMatchObject({ step: 'ready', savedAsDefault: false })
    expect(w.calls.some((c) => c.startsWith('save:'))).toBe(false)
    expect(w.calls).toContain(`remember:${PROJECT}`)
  })

  it('joins a running connection instead of starting another', async () => {
    const w = world()
    await w.connector.connect(PROJECT, 'default')
    await w.connector.connect(PROJECT, 'default')
    await w.connector.connect(PROJECT.toUpperCase(), 'default')
    await w.until('waiting')
    expect(w.calls.filter((c) => c === 'inspect')).toHaveLength(1)
    expect(w.calls.filter((c) => c === 'launch')).toHaveLength(1)
  })

  it('turns a running one-time connection into the default', async () => {
    const w = world()
    await w.connector.connect(PROJECT, 'once')
    await w.until('waiting')
    const joined = await w.connector.connect(PROJECT, 'default')
    expect(joined.purpose).toBe('default')
    expect(w.calls.filter((c) => c === 'launch')).toHaveLength(1)
    w.register(editor())
    const end = await w.connector.settled(PROJECT)
    expect(end).toMatchObject({ step: 'ready', purpose: 'default', savedAsDefault: true })
    expect(w.calls.filter((c) => c.startsWith('save:'))).toEqual([`save:${PROJECT}`])
    const after = w.emitted.slice(w.emitted.findIndex((p) => p.purpose === 'default'))
    expect(after.every((p) => p.purpose === 'default')).toBe(true)
  })

  it('keeps a running default connection the default', async () => {
    const w = world()
    await w.connector.connect(PROJECT, 'default')
    await w.until('waiting')
    expect((await w.connector.connect(PROJECT, 'once')).purpose).toBe('default')
    w.register(editor())
    expect(await w.connector.settled(PROJECT)).toMatchObject({ purpose: 'default', savedAsDefault: true })
  })

  it('waits for the GLB importer and reports its failure', async () => {
    const ok = world({ live: null })
    await ok.connector.connect(PROJECT, 'default')
    await ok.until('waiting')
    ok.register(editor({ gltfImporter: 'none' }))
    await ok.until('importer')
    ok.register(editor())
    expect(await ok.connector.settled(PROJECT)).toMatchObject({ step: 'ready', problem: null })

    const bad = world()
    await bad.connector.connect(PROJECT, 'default')
    await bad.until('waiting')
    bad.register(editor({ gltfImporter: 'none' }))
    await bad.until('importer')
    bad.failWait(new Error('Unity could not reach its package server'))
    expect(await bad.connector.settled(PROJECT)).toMatchObject({ step: 'ready', connected: true, savedAsDefault: true, problem: { code: 'importer_failed' } })
  })

  it('changes no files of an invalid or unsupported project', async () => {
    const none = world({ project: null })
    await none.connector.connect(PROJECT, 'default')
    expect(await none.connector.settled(PROJECT)).toMatchObject({ step: 'failed', problem: { code: 'not_a_project' } })
    const old = world({ project: project({ supported: false }) })
    await old.connector.connect(PROJECT, 'default')
    expect(await old.connector.settled(PROJECT)).toMatchObject({ step: 'failed', problem: { code: 'unsupported' } })
    expect([...none.calls, ...old.calls].filter((c) => c !== 'inspect')).toEqual([])
  })

  it('marks a long wait as slow', async () => {
    const w = world({ timing: { connectTimeoutMs: 60_000, slowAfterMs: 5, importerTimeoutMs: 60_000 } })
    await w.connector.connect(PROJECT, 'default')
    await w.until('waiting')
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(w.connector.state(PROJECT)?.slow).toBe(true)
    w.register(editor())
    expect((await w.connector.settled(PROJECT))?.slow).toBe(false)
  })
})
