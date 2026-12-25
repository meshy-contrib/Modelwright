// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Asset, AssetVersion } from '@shared/domain/asset'
import type { Shown } from '@/features/workspace/frame/useShown'
import type { SelectProps } from '@/ui'

const lab = vi.hoisted(() => ({
  invoke: vi.fn(),
  listeners: new Set<(event: unknown) => void>(),
  error: vi.fn(),
  select: null as unknown
}))
vi.mock('@/ipc/client', async (original) => ({
  ...(await original<typeof import('@/ipc/client')>()),
  invoke: lab.invoke,
  on: (channel: string, listener: (event: unknown) => void) => {
    if (channel === 'library:changed') lab.listeners.add(listener)
    return () => lab.listeners.delete(listener)
  }
}))
vi.mock('@/lib/present-error', () => ({ presentError: lab.error }))
vi.mock('@/ui', async (original) => ({
  ...(await original<typeof import('@/ui')>()),
  Select: (props: SelectProps) => {
    lab.select = props
    return null
  }
}))

import { ModelPicker } from '@/features/playground/ModelPicker'
import { pickFor, usePlayground } from '@/features/playground/store'

/** Names of the library, each with one version `<name>-v1`. */
let library: string[]
const version = (name: string) => ({
  id: `${name}-v1`,
  assetId: name,
  index: 1,
  label: null,
  modelPath: `assets/${name}/${name}.glb`,
  modelFormat: 'glb',
  flags: { animated: false },
  stats: null,
  preset: { resolved: { assetType: 'character_humanoid', style: name === 'crate' ? 'realistic' : 'anime_toon' } }
})
const asset = (name: string) => ({ id: name, name, currentVersionId: `${name}-v1` })
const own = { asset: asset('robot') as unknown as Asset, version: version('robot') as unknown as AssetVersion, shown: { versions: [version('robot')], current: version('robot') } as unknown as Shown }

function Picker() {
  const pick = usePlayground((state) => state.pick)
  const setPick = usePlayground((state) => state.setPick)
  return <ModelPicker {...own} pick={pick} setPick={setPick} errorId="pick" />
}

const select = (): SelectProps => lab.select as SelectProps
const choose = (value: string) => act(async () => select().onValueChange?.(value))
const libraryBecomes = (names: string[]) =>
  act(async () => {
    library = names
    for (const listener of [...lab.listeners]) listener({ assetIds: [], versionIds: [], reason: 'deleted' })
  })

let root: Root
beforeEach(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  library = ['robot', 'crate', 'chair']
  lab.invoke.mockImplementation(async (channel: string, request: { versionIds: string[] }) => {
    if (channel === 'library:query') return { items: library.map(asset), total: library.length }
    return { versions: library.filter((name) => request.versionIds.includes(`${name}-v1`)).map((name) => ({ asset: asset(name), version: version(name) })) }
  })
  root = createRoot(document.createElement('div'))
  await act(async () => root.render(<Picker />))
})
afterEach(async () => {
  await act(async () => root.unmount())
  usePlayground.getState().setPick(null)
  vi.clearAllMocks()
})

it('offers the models of the library after a change', async () => {
  await libraryBecomes(['robot', 'chair', 'barrel'])
  expect(select().options.map((option) => ('value' in option ? option.value : null))).toEqual(['follow', 'robot-v1', 'chair', 'barrel'])
})

it('follows the workspace after the chosen model is deleted', async () => {
  await choose('crate')
  expect(usePlayground.getState().pick?.versionId).toBe('crate-v1')
  await libraryBecomes(['robot', 'chair'])
  expect(usePlayground.getState().pick).toBeNull()
  await choose('chair')
  expect(usePlayground.getState().pick?.versionId).toBe('chair-v1')
})

it('shows the chosen model only while its asset is open', async () => {
  await choose('crate')
  const { pick } = usePlayground.getState()
  expect(pickFor(pick, own.asset.id)?.versionId).toBe('crate-v1')
  expect(pickFor(pick, 'chair' as Asset['id'])).toBeNull()
})

it('reports a chosen model that no longer exists', async () => {
  library = ['robot', 'chair']
  await choose('crate')
  expect(usePlayground.getState().pick).toBeNull()
  expect(lab.error).toHaveBeenCalledWith(expect.objectContaining({ kind: 'not_found' }), expect.objectContaining({ id: 'pick' }))
})

it('keeps the face smoothing that the preset of the chosen model asks for', async () => {
  await choose('chair')
  expect(usePlayground.getState().pick?.faceSmoothing).toBe(true)
  await choose('crate')
  expect(usePlayground.getState().pick?.faceSmoothing).toBe(false)
})
