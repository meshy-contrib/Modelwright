// @vitest-environment happy-dom

import { act } from 'react'
import type { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { sameText } from '@shared/common'
import type { Job } from '@shared/domain/job'
import { newPartEntry, newPartsPlan } from '@shared/domain/parts'
import type { PartModel, PartsPlan } from '@shared/domain/parts'
import type { Shown } from '@/features/workspace/frame/useShown'

const lab = vi.hoisted(() => ({ plan: null as unknown, channels: [] as string[], geometry: vi.fn() }))
vi.mock('@/ipc/client', async (original) => ({
  ...(await original<typeof import('@/ipc/client')>()),
  invoke: async (channel: string, request: { plan?: unknown }) => {
    lab.channels.push(channel)
    if (channel === 'library:partsPlan') return lab.plan
    if (channel === 'library:setPartsPlan') return (lab.plan = request.plan)
    if (channel === 'library:deletePartsPlan') return (lab.plan = null)
    if (channel === 'library:partGeometry') return lab.geometry()
    return { images: [] }
  }
}))
vi.mock('@/features/workspace/panels/PanelShell', () => ({
  PanelShell: ({ children, footer }: { children: ReactNode; footer?: ReactNode }) => [children, footer],
  NoModelPanel: () => null
}))
vi.mock('@/features/workspace/panels/usePreset', () => ({
  usePresetBase: () => ({ selection: { assetType: 'character_humanoid', style: 'anime_toon', platform: 'pc' } }),
  useResolvedPreset: () => undefined
}))
vi.mock('@/features/workspace/panels/usePartsReference', () => ({ usePartsReference: () => ({ status: 'ready', reference: { status: 'none' } }) }))
vi.mock('@/features/workspace/panels/PartsSheets', () => ({ PartsSheets: () => null }))
vi.mock('@/features/workspace/panels/PartsAssembly', () => ({ PartsAssembly: () => null }))

import { PartsModels } from '@/features/workspace/panels/PartsModels'
import { PartsPanel } from '@/features/workspace/panels/PartsPanel'
import { IpcError } from '@/ipc/client'
import { useJobsStore } from '@/stores/jobs'
import { useSettingsStore } from '@/stores/settings'
import type { AppSettings } from '@shared/domain/settings'

const JOB = 'job_hair' as Job['id']
const ASSET = 'ast_panels' as PartsPlan['assetId']
const shown = { asset: { name: 'robot', tags: [] }, version: { id: 'ver_a', assetId: ASSET, inputImageIds: [] }, versions: [] } as unknown as Shown

function planWith(model: Partial<PartModel>): PartsPlan {
  const entry = newPartEntry({ id: 'hair', role: 'hair', label: sameText('hair'), draw: sameText('hair'), faceShare: 0.1, maxShells: 1, nests: [] })
  return newPartsPlan({
    id: 'pln_panels' as PartsPlan['id'],
    assetId: ASSET,
    assetType: 'character_humanoid',
    style: 'anime_toon',
    source: { sheetImageId: null, views: {} },
    baseVersionId: null,
    verdict: { route: 'parts', reasons: [] },
    parts: [{ ...entry, enabled: true, model: { ...entry.model, ...model } as PartModel }],
    now: '2026-12-25T00:00:00.000Z'
  })
}

let host: HTMLElement
let root: Root
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  lab.channels = []
  useSettingsStore.setState({ settings: { model3d: { defaultProvider: 'tripo' } } as AppSettings })
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

const button = (label: string): HTMLButtonElement => [...document.querySelectorAll('button')].filter((entry) => entry.textContent === label).at(-1)!

it('asks before it discards a plan with models', async () => {
  lab.plan = planWith({ status: 'ready' })
  await act(async () => root.render(<PartsPanel shown={shown} />))
  await act(async () => button('Discard the parts plan').click())
  expect(lab.channels).not.toContain('library:deletePartsPlan')
  await act(async () => button('Discard the parts plan').click())
  expect(lab.channels).toContain('library:deletePartsPlan')
})

it('gives a plan saved after a discarded one a new id', async () => {
  lab.plan = null
  await act(async () => root.render(<PartsPanel shown={shown} />))
  await act(async () => button('Save the parts plan').click())
  const first = (lab.plan as unknown as PartsPlan).id
  await act(async () => button('Discard the parts plan').click())
  await act(async () => button('Save the parts plan').click())
  expect((lab.plan as unknown as PartsPlan).id).not.toBe(first)
})

it('marks a part whose finished model was deleted as failed', async () => {
  const plan = planWith({ status: 'generating', jobId: JOB })
  lab.plan = plan
  lab.geometry.mockRejectedValue(new IpcError({ kind: 'not_found', message: 'gone', retryable: false }))
  useJobsStore.setState({ jobs: { [JOB]: { id: JOB, status: 'succeeded', versionIds: ['ver_hair'], assetId: 'ast_hair', progress: 100 } as unknown as Job } })
  const models = (ceiling: number | null): ReactNode => <PartsModels plan={plan} onPlan={() => undefined} provider="tripo" ceiling={ceiling} characterName="robot" />
  await act(async () => root.render(models(null)))
  expect(lab.geometry).not.toHaveBeenCalled()
  await act(async () => root.render(models(20_000)))
  expect((lab.plan as PartsPlan).parts[0]!.model.status).toBe('failed')
})

it('keeps a finished model that cannot be measured', async () => {
  const plan = planWith({ status: 'generating', jobId: JOB })
  lab.plan = plan
  lab.geometry.mockRejectedValue(new IpcError({ kind: 'unsupported', message: 'no mesh process', retryable: false }))
  useJobsStore.setState({ jobs: { [JOB]: { id: JOB, status: 'succeeded', versionIds: ['ver_hair'], assetId: 'ast_hair', progress: 100 } as unknown as Job } })
  await act(async () => root.render(<PartsModels plan={plan} onPlan={() => undefined} provider="tripo" ceiling={20_000} characterName="robot" />))
  expect((lab.plan as PartsPlan).parts[0]!.model).toMatchObject({ status: 'ready', versionId: 'ver_hair', geometry: null })
})
