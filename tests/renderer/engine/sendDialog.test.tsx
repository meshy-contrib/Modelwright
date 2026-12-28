// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VersionId } from '@shared/common'
import type { DeliveryPlan, MissingProject, UnityProject } from '@shared/domain/engine'
import type { AppSettings } from '@shared/domain/settings'
import { resetAllStores } from '@/stores/registry'

const projectAt = (path: string, name: string, patch: Partial<UnityProject> = {}): UnityProject =>
  ({
    path,
    name,
    supported: true,
    editor: null,
    problems: [],
    plugin: { state: 'not_installed', installed: false, version: null, bundledVersion: '0.1.39' },
    gltfImporter: { id: 'gltfast', version: '6.14.1', recommendedGltfast: '6.14.1' },
    renderPipeline: 'urp',
    openState: 'closed',
    connectedEditorId: null,
    lastDeliveryAt: null,
    prefs: { pinned: false, format: 'auto', importRoot: null },
    ...patch
  }) as unknown as UnityProject
const OTHER = projectAt('D:\\Games\\Other', 'Other')
const MOVED = projectAt('E:\\Games\\Main', 'Main', { prefs: { pinned: true, format: 'auto', importRoot: null } as UnityProject['prefs'] })
const LOST: MissingProject = { path: 'D:\\Games\\Main', name: 'Main', pinned: true, oneClick: false }
const PLAN = { serviceLevel: 'A0', targetDir: 'Assets/Modelwright/Chair', redelivery: false, sentBefore: false, warnings: [], files: [], decision: { action: 'deliver', format: 'glb', source: 'glb', reason: { zh: '', en: '', ja: '' } } } as unknown as DeliveryPlan

const invoke = vi.hoisted(() => vi.fn())
vi.mock('@/ipc/client', async (original) => ({ ...(await original<typeof import('@/ipc/client')>()), invoke, on: () => () => undefined }))

import SendToUnityDialog from '@/features/engine/send/SendToUnityDialog'
import { JobActionsProvider } from '@/features/queue'
import { useEngineStore, useSettingsStore } from '@/stores'
import { TooltipProvider } from '@/ui'

let root: Root
let answers: Record<string, unknown>
const onClose = vi.fn()

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  answers = { 'engine:projects': { projects: [OTHER], missing: [LOST] }, 'engine:planDelivery': PLAN, 'library:versions': { versions: [] } }
  invoke.mockImplementation((channel: string) => Promise.resolve(answers[channel] ?? null))
  useSettingsStore.setState({ settings: { unity: { delivery: { format: 'auto', collider: 'auto' } }, defaults: { oneClick: { projectPath: null } }, ui: { advanced: false } } as unknown as AppSettings })
  useEngineStore.setState({ projects: [OTHER], missingProjects: [LOST], projectsStatus: 'ready' })
  root = createRoot(document.createElement('div'))
})
afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
  invoke.mockReset()
  onClose.mockReset()
  resetAllStores()
})

const open = (): Promise<void> =>
  act(async () => {
    root.render(
      <TooltipProvider>
        <MemoryRouter>
          <JobActionsProvider>
            <SendToUnityDialog versionIds={['ver_a' as VersionId]} onClose={onClose} projectPath={null} projectName={null} projectMissing={false} deliveryNotFound={false} fromDelivery={null} />
          </JobActionsProvider>
        </MemoryRouter>
      </TooltipProvider>
    )
  })
const button = (name: string): HTMLButtonElement => {
  const found = [...document.querySelectorAll('button')].find((b) => b.textContent === name)
  if (found === undefined) throw new Error(`no button ${name}: ${document.body.textContent}`)
  return found
}
const selected = (): string | null | undefined => document.querySelector('[role="radio"][aria-checked="true"]')?.textContent

describe('SendToUnityDialog', () => {
  it('chooses no project while the default one is missing', async () => {
    await open()
    expect(selected()).toBeUndefined()
    answers['app:pickFolder'] = { path: MOVED.path }
    answers['engine:findProjects'] = { folder: MOVED.path, found: [MOVED], complete: true, insideProject: MOVED.path, registered: [] }
    answers['engine:relocateProject'] = MOVED
    answers['engine:projects'] = { projects: [OTHER, MOVED], missing: [] }
    await act(async () => button('Find it again').click())
    expect(selected()).toContain('Main')
  })

  it('rescans on opening and reports a default project that was moved meanwhile', async () => {
    useEngineStore.setState({ projects: [OTHER, { ...MOVED, path: LOST.path }], missingProjects: [] })
    invoke.mockImplementation((channel: string, req?: { refresh?: boolean }) =>
      Promise.resolve(channel === 'engine:projects' && req?.refresh !== true ? { projects: [OTHER, { ...MOVED, path: LOST.path }], missing: [] } : (answers[channel] ?? null))
    )
    await open()
    expect(selected()).toBeUndefined()
    expect(button('Find it again')).toBeDefined()
  })

  it('selects the only project once it is relocated', async () => {
    useEngineStore.setState({ projects: [{ ...MOVED, path: LOST.path }], missingProjects: [] })
    answers['engine:projects'] = { projects: [], missing: [LOST] }
    await open()
    answers['app:pickFolder'] = { path: MOVED.path }
    answers['engine:findProjects'] = { folder: MOVED.path, found: [MOVED], complete: true, insideProject: MOVED.path, registered: [] }
    answers['engine:relocateProject'] = MOVED
    answers['engine:projects'] = { projects: [MOVED], missing: [] }
    await act(async () => button('Find it again').click())
    expect(selected()).toContain('Main')
  })

  it('sends on Enter, and not on an Enter that is held down', async () => {
    useEngineStore.setState({ projects: [OTHER], missingProjects: [] })
    answers['engine:projects'] = { projects: [OTHER], missing: [] }
    // the attempt is what counts here
    invoke.mockImplementation((channel: string) => (channel === 'jobs:create' ? Promise.reject(new Error('refused')) : Promise.resolve(answers[channel] ?? null)))
    await open()
    expect(selected()).toContain('Other')
    // the plan is asked for a moment after the project is chosen
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 200))
    })
    expect(button('Send').getAttribute('aria-disabled')).not.toBe('true')
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!
    const sent = (): number => invoke.mock.calls.filter(([channel]) => channel === 'jobs:create').length
    await act(async () => void dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true })))
    expect(sent()).toBe(0)
    await act(async () => void dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
    expect(sent()).toBe(1)
  })

  it('sends to none of the projects the connection card has found until one is chosen', async () => {
    useEngineStore.setState({ projects: [], missingProjects: [] })
    answers['engine:projects'] = { projects: [], missing: [] }
    await open()
    answers['engine:projects'] = { projects: [OTHER, MOVED], missing: [] }
    await act(async () => window.dispatchEvent(new Event('focus')))
    expect(selected()).toBeUndefined()
    expect(button('Send').getAttribute('aria-disabled')).toBe('true')
    await act(async () => document.querySelector<HTMLElement>('[role="radio"]')?.click())
    expect(selected()).toContain('Main')
  })
})
