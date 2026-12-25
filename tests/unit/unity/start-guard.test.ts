import { describe, expect, it } from 'vitest'
import type { ConnectProgress, UnityProject } from '@shared/domain/engine'
import { createConnector } from '@main/core/unity/connect'
import type { ConnectorDeps } from '@main/core/unity/connect'
import { CONFIRMED_PROJECTS_MAX, confirmedProjects, createStartGuard } from '@main/core/unity/startGuard'

function guard(options: { hub?: string[]; own?: string[]; answer?: boolean; stored?: string | null } = {}) {
  const asked: string[] = []
  let stored: string | null = options.stored ?? null
  const mayStart = createStartGuard({
    ownFolders: () => options.own ?? [],
    hubProjects: async () => options.hub ?? [],
    confirmed: confirmedProjects({ read: () => stored, write: (value) => (stored = value) }),
    ask: async (projectPath) => {
      asked.push(projectPath)
      return options.answer ?? false
    }
  })
  return { mayStart, asked, stored: () => stored }
}

describe('start guard', () => {
  it('allows a project listed in Unity Hub', async () => {
    const g = guard({ hub: ['D:\\Games\\First'] })
    expect(await g.mayStart('d:/games/first/')).toBe('yes')
    expect(g.asked).toEqual([])
  })

  it('asks about other folders and remembers a yes', async () => {
    const no = guard({ answer: false })
    expect(await no.mayStart('\\\\host\\share\\Proj')).toBe('no')
    expect(await no.mayStart('\\\\host\\share\\Proj')).toBe('no')
    expect(no.asked).toHaveLength(2)
    expect(no.stored()).toBeNull()

    const yes = guard({ answer: true })
    expect(await yes.mayStart('E:\\Work\\Proj')).toBe('yes')
    expect(await yes.mayStart('e:\\work\\proj')).toBe('yes')
    expect(yes.asked).toEqual(['E:\\Work\\Proj'])
  })

  it('refuses folders inside the app folders', async () => {
    const own = ['C:\\Users\\u\\AppData\\Roaming\\Modelwright', 'D:\\Library\\assets']
    const g = guard({ own, hub: ['D:\\Library\\assets\\ast_1\\Proj'], answer: true })
    expect(await g.mayStart('D:\\Library\\assets\\ast_1\\Proj')).toBe('refused')
    expect(await g.mayStart('C:\\Users\\u\\AppData\\Roaming\\Modelwright')).toBe('refused')
    expect(await g.mayStart('D:\\Library\\Projects\\Mine')).toBe('yes')
    expect(g.asked).toEqual(['D:\\Library\\Projects\\Mine'])
  })

  it('recovers from a damaged list and limits its length', async () => {
    const g = guard({ stored: '{not json', answer: true })
    expect(await g.mayStart('E:\\A')).toBe('yes')
    expect(JSON.parse(g.stored() ?? '[]')).toHaveLength(1)

    let stored: string | null = null
    const list = confirmedProjects({ read: () => stored, write: (value) => (stored = value) })
    for (let i = 0; i < CONFIRMED_PROJECTS_MAX + 5; i++) list.add(`E:\\P${i}`)
    expect(JSON.parse(stored ?? '[]')).toHaveLength(CONFIRMED_PROJECTS_MAX)
    expect(list.has('E:\\P0')).toBe(false)
    expect(list.has(`E:\\P${CONFIRMED_PROJECTS_MAX + 4}`)).toBe(true)
  })
})

const silent = { debug() {}, info() {}, warn() {}, error() {}, child() {
  return silent
} } as unknown as ConnectorDeps['log']

const PROJECT = 'D:\\Games\\First'

function connectorWith(verdict: 'yes' | 'no' | 'refused', openState: 'closed' | 'open' = 'closed') {
  const calls: string[] = []
  const emitted: ConnectProgress[] = []
  const deps: ConnectorDeps = {
    inspect: async () =>
      ({
        path: PROJECT,
        name: 'First',
        editor: { raw: '6000.6.4f1' },
        supported: true,
        openState,
        gltfImporter: { id: 'none', version: null },
        plugin: { installed: false, version: null, mode: null, bundledVersion: '1.0.0', state: 'not_installed', fileVersion: null }
      }) as unknown as UnityProject,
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
    findEditor: () => null,
    waitForEditor: () => new Promise(() => undefined),
    findExecutable: async () => 'C:\\Unity\\Unity.exe',
    launch: () => {
      calls.push('launch')
      return { exited: new Promise(() => undefined) }
    },
    mayStart: async (projectPath) => {
      calls.push(`mayStart:${projectPath}`)
      return verdict
    },
    saveAsDefault: async () => true,
    remember: async () => undefined,
    choice: () => '1',
    claim: () => '1',
    now: () => 0,
    emit: (progress) => emitted.push(progress),
    log: silent
  }
  const connector = createConnector(deps)
  const settle = async (): Promise<ConnectProgress | null> => {
    for (let i = 0; i < 50; i++) {
      const state = connector.state(PROJECT)
      if (state !== null && (state.step === 'failed' || calls.includes('launch') || calls.includes('focus'))) return state
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    return connector.state(PROJECT)
  }
  return { connector, calls, settle }
}

describe('connector with start guard', () => {
  it('stops before any change for an unconfirmed folder', async () => {
    const w = connectorWith('no')
    await w.connector.connect(PROJECT, 'once')
    const state = await w.settle()
    expect(state?.step).toBe('failed')
    expect(state?.problem?.code).toBe('not_confirmed')
    expect(w.calls).toEqual([`mayStart:${PROJECT}`])
  })

  it('reports a refused folder as not allowed', async () => {
    const w = connectorWith('refused')
    await w.connector.connect(PROJECT, 'once')
    const state = await w.settle()
    expect(state?.problem?.code).toBe('not_allowed')
    expect(w.calls).toEqual([`mayStart:${PROJECT}`])
  })

  it('installs the plugin and starts Unity for an allowed folder', async () => {
    const w = connectorWith('yes')
    await w.connector.connect(PROJECT, 'once')
    await w.settle()
    expect(w.calls).toEqual([`mayStart:${PROJECT}`, 'installPlugin', 'installGltf', 'launch'])
  })

  it('does not ask when the project is open in Unity', async () => {
    const w = connectorWith('no', 'open')
    await w.connector.connect(PROJECT, 'once')
    await w.settle()
    expect(w.calls).toEqual(['installPlugin', 'focus'])
  })
})
