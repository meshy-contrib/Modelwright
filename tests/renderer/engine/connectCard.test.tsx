// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ConnectedEditor, ConnectProgress, EngineState, UnityProject } from '@shared/domain/engine'
import { resetAllStores } from '@/stores/registry'

const PROJECT = 'D:\\Games\\Robots'
const project = { path: PROJECT, name: 'Robots', supported: true, problems: [], plugin: { pendingReload: false }, connectedEditorId: null, hub: null } as unknown as UnityProject
const failed = {
  projectPath: PROJECT,
  projectName: 'Robots',
  purpose: 'once',
  step: 'failed',
  editorVersion: null,
  problem: { code: 'no_editor', message: { zh: '', en: '', ja: '' } },
  startedAt: '2026-01-01T00:00:00.000Z'
} as unknown as ConnectProgress

const invoke = vi.hoisted(() => vi.fn())
vi.mock('@/ipc/client', async (original) => ({ ...(await original<typeof import('@/ipc/client')>()), invoke }))
const presentError = vi.hoisted(() => vi.fn())
vi.mock('@/lib/present-error', async (original) => ({ ...(await original<typeof import('@/lib/present-error')>()), presentError }))

import { ConnectUnityCard } from '@/features/engine/connect/ConnectUnityCard'
import { en, ja, zh } from '@/features/engine/i18n'
import { useEngineStore } from '@/stores'

let root: Root
let host: HTMLElement
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const answers: Record<string, unknown> = { 'engine:projects': { projects: [project], missing: [] }, 'engine:connectProject': failed, 'engine:connectState': null }
  invoke.mockImplementation((channel: string) => Promise.resolve(answers[channel]))
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
  invoke.mockReset()
  resetAllStores()
})

const connects = (): unknown[] => invoke.mock.calls.filter(([channel]) => channel === 'engine:connectProject').map(([, request]) => request as unknown)
const editorOpens = (editorId: string): Promise<void> =>
  act(async () => useEngineStore.getState().applyState({ editors: [{ editorId, projectPath: PROJECT } as ConnectedEditor] } as EngineState))

describe('ConnectUnityCard', () => {
  it('connects again when Unity opens after a failed run', async () => {
    await act(async () => root.render(<ConnectUnityCard purpose="once" />))
    await act(async () => host.querySelector('button')!.click())
    expect(connects()).toHaveLength(1)
    await editorOpens('ed_a')
    expect(connects()).toEqual([
      { path: PROJECT, purpose: 'once' },
      { path: PROJECT, purpose: 'once' }
    ])
    await editorOpens('ed_a')
    expect(connects()).toHaveLength(2)
  })

  it('waits until an open Unity has loaded the installed plugin', async () => {
    await act(async () => root.render(<ConnectUnityCard purpose="once" />))
    await editorOpens('ed_a')
    await act(async () => useEngineStore.getState().applyProject({ ...project, plugin: { ...project.plugin, pendingReload: true } }))
    await act(async () => host.querySelector('button')!.click())
    expect(connects()).toHaveLength(1)
    await act(async () => useEngineStore.getState().applyProject(project))
    expect(connects()).toHaveLength(2)
  })

  it('shows why searching a folder again failed', async () => {
    const answers: Record<string, () => unknown> = {
      'engine:projects': () => ({ projects: [], missing: [] }),
      'app:pickFolder': () => ({ path: 'D:\\Games' }),
      'engine:findProjects': () => ({ folder: 'D:\\Games', found: [], complete: true, insideProject: null, registered: [] })
    }
    invoke.mockImplementation(async (channel: string) => answers[channel]?.())
    const press = (key: 'browse' | 'searchAgain'): Promise<void> =>
      act(async () => [...host.querySelectorAll('button')].find((button) => [zh, en, ja].some((texts) => button.textContent === texts.connect[key]))!.click())
    await act(async () => root.render(<ConnectUnityCard purpose="once" />))
    await press('browse')
    const gone = new Error('gone')
    answers['engine:findProjects'] = () => {
      throw gone
    }
    await press('searchAgain')
    expect(presentError).toHaveBeenCalledWith(gone, expect.objectContaining({ id: 'connect-search' }))
  })
})
