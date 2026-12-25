// @vitest-environment happy-dom

import { act } from 'react'
import type { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { sameText } from '@shared/common'
import type { VersionId } from '@shared/common'
import type { Job } from '@shared/domain/job'
import { newPartEntry, newPartsPlan } from '@shared/domain/parts'
import type { PartModel, PartsPlan } from '@shared/domain/parts'
import { ASSEMBLED_ASSET_TAG } from '@shared/domain/postprocess'
import type { Shown } from '@/features/workspace/frame/useShown'

const lab = vi.hoisted(() => ({ plan: null as unknown, jobs: [] as Array<{ naming: unknown; assetType: unknown }> }))
vi.mock('@/ipc/client', async (original) => ({
  ...(await original<typeof import('@/ipc/client')>()),
  invoke: async (channel: string, request: { plan?: unknown; request?: { naming: unknown; assetType: unknown } }) => {
    if (channel === 'library:partsPlan') return lab.plan
    if (channel === 'library:setPartsPlan') return (lab.plan = request.plan)
    if (channel === 'library:get') return { asset: { name: '机器人', assetType: 'prop_medium' }, versions: [{ id: 'ver_base', index: 1, modelFormat: 'glb' }] }
    if (channel === 'library:assembleParts') return { filePath: 'D:/ver_base-1.glb', result: { fits: [], sources: [], baseSha256: 'a' } }
    if (channel === 'jobs:create') {
      lab.jobs.push(request.request!)
      return { job: { id: `job_${lab.jobs.length}` } }
    }
    return {}
  }
}))
vi.mock('@/features/workspace/panels/PanelShell', () => ({ PanelShell: ({ children }: { children: ReactNode }) => children, NoModelPanel: () => null }))

import { AssemblyPanel } from '@/features/workspace/panels/AssemblyWorkbench'
import { hasUnsavedDraft } from '@/features/workspace/panels/unsavedDrafts'
import { useHistories } from '@/lib/history'
import { useJobsStore } from '@/stores/jobs'
import { useActiveViewer } from '@/stores/viewer'
import { TooltipProvider } from '@/ui'
import type { PartNodeTransform, Viewer } from '@/viewer'

const HAIR: PartNodeTransform = { name: 'hair', position: [0, 0.6, 0], scale: 1, yawDegrees: 0, pitchDegrees: 0, rollDegrees: 0, sourceVersionId: 'ver_hair' }
const OLD = 'ver_old' as VersionId
const DRAFT = 'parts-manual:ver_old'
const open = vi.fn()

let host: HTMLElement
let root: Root
beforeEach(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const entry = newPartEntry({ id: 'hair', role: 'hair', label: sameText('hair'), draw: sameText('hair'), faceShare: 0.1, maxShells: 1, nests: [] })
  lab.jobs = []
  lab.plan = newPartsPlan({
    id: 'pln_bench' as PartsPlan['id'],
    assetId: 'ast_robot' as PartsPlan['assetId'],
    assetType: 'character_humanoid',
    style: 'anime_toon',
    source: { sheetImageId: null, views: {} },
    baseVersionId: null,
    verdict: { route: 'parts', reasons: [] },
    parts: [{ ...entry, enabled: true, model: { ...entry.model, status: 'ready', versionId: 'ver_hair' } as PartModel }],
    now: '2026-12-25T00:00:00.000Z'
  })
  const viewer = {
    assemblyScene: () => ({ frame: 1, baseVersionId: 'ver_base', baseSha256: 'a' }),
    listPartNodes: () => [HAIR],
    listPartBounds: () => [{ name: 'hair', visible: true, min: [0, 0, 0], max: [1, 1, 1] }],
    on: () => () => undefined,
    setPartTransform: () => undefined,
    setPartEditing: () => undefined,
    setPartGizmoMode: () => undefined,
    setPartSnapping: () => undefined
  } as unknown as Viewer
  useActiveViewer.getState().set(viewer, OLD)
  useJobsStore.setState({ status: 'ready', jobs: {} })
  useHistories.setState({ docs: {} })
  open.mockClear()
  const version = { id: OLD, assetId: 'ast_old', parentId: null, kind: 'static', recipe: { kind: 'import' } }
  const shown = { asset: { id: 'ast_old', name: 'robot', tags: [ASSEMBLED_ASSET_TAG, 'part-of:ast_robot'] }, version, current: version, versions: [version], open } as unknown as Shown
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  await act(async () =>
    root.render(
      <TooltipProvider>
        <AssemblyPanel shown={shown} />
      </TooltipProvider>
    )
  )
  await act(async () => useHistories.getState().set(DRAFT, { present: [{ ...HAIR, yawDegrees: 90 }], origin: [HAIR], past: [{ label: 'turn', before: [HAIR], after: [], key: null, at: 0 }], future: [], savedIndex: 0 }))
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

const assemble = (): Promise<void> => act(async () => [...host.querySelectorAll('button')].find((button) => button.textContent === 'Assemble as placed')!.click())
const settle = (id: string, status: Job['status']): Promise<void> =>
  act(async () => useJobsStore.setState((s) => ({ jobs: { ...s.jobs, [id]: { id, status, assetId: status === 'succeeded' ? `ast_${id}` : null, versionIds: [`ver_${id}`], error: null } as unknown as Job } })))

it('opens the assembly made on the bench once it is imported', async () => {
  await assemble()
  expect(lab.jobs).toMatchObject([{ naming: { slug: 'JiQiRenAssembled' }, assetType: 'character_humanoid' }])
  expect(hasUnsavedDraft([OLD])).toBe(true)
  expect(open).not.toHaveBeenCalled()

  await settle('job_1', 'succeeded')
  expect(open).toHaveBeenCalledWith({ assetId: 'ast_job_1', versionId: null, module: 'assemble' })
  expect(useHistories.getState().docs[DRAFT]!.present).toEqual([HAIR])
  expect(hasUnsavedDraft([OLD])).toBe(false)
})

it('keeps the moved parts when the import fails', async () => {
  await assemble()
  await settle('job_1', 'failed')
  expect(open).not.toHaveBeenCalled()
  expect(hasUnsavedDraft([OLD])).toBe(true)
})
