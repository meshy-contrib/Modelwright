// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, expect, it, vi } from 'vitest'
import type { VersionId } from '@shared/common'
import type { ExportRequest } from '@shared/ipc/contract'

const flags = { rigged: false, animated: false }
const version = { id: 'ver_a', assetId: 'ast_a', index: 1, modelFormat: 'glb', files: [{ role: 'model', format: 'glb' }], flags }
const asset = { id: 'ast_a', name: 'Robot', slug: 'Robot', flags }
const animated = { ...version, id: 'ver_b', flags: { rigged: true, animated: true } }
const lantern = { ...version, id: 'ver_c', modelFormat: 'obj', files: [{ role: 'model', format: 'obj' }, { role: 'texture', format: 'png' }], flags: { rigged: false, animated: false } }
const exports: ExportRequest[] = []

vi.mock('@/ipc/client', async (original) => ({
  ...(await original<typeof import('@/ipc/client')>()),
  invoke: (channel: string, request: unknown) => {
    if (channel === 'library:export') {
      exports.push(request as ExportRequest)
      return Promise.resolve({ files: ['D:\\Exports\\Robot.obj'], failed: [] })
    }
    return Promise.resolve(channel === 'library:versions' ? { versions: [{ asset, version }, { asset, version: animated }, { asset, version: lantern }] } : channel === 'library:get' ? { asset, versions: [version] } : null)
  },
  on: () => () => undefined
}))

import ExportDialog from '@/features/workspace/export/ExportDialog'

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  window.localStorage.setItem('modelwright.export.dest', 'D:\\Exports')
  flags.rigged = false
  exports.length = 0
})

it('offers OBJ for static models only', async () => {
  const exportable = async (rigged: boolean): Promise<boolean> => {
    flags.rigged = rigged
    const root = createRoot(document.createElement('div'))
    await act(async () => root.render(<ExportDialog versionIds={['ver_a' as VersionId]} onClose={() => undefined} />))
    const button = (label: string): HTMLButtonElement => [...document.querySelectorAll('button')].find((entry) => entry.textContent!.startsWith(label))!
    await act(async () => button('OBJ').click())
    const enabled = button('Export').getAttribute('aria-disabled') !== 'true'
    await act(async () => root.unmount())
    return enabled
  }
  expect(await exportable(false)).toBe(true)
  expect(await exportable(true)).toBe(false)
})

it('exports only the models it does not skip', async () => {
  const root = createRoot(document.createElement('div'))
  await act(async () => root.render(<ExportDialog versionIds={['ver_a', 'ver_b'] as VersionId[]} onClose={() => undefined} />))
  const button = (label: string): HTMLButtonElement => [...document.querySelectorAll('button')].find((entry) => entry.textContent!.startsWith(label))!
  await act(async () => button('OBJ').click())
  await act(async () => button('Export 1').click())
  expect(exports.map((request) => request.versionIds)).toEqual([['ver_a']])
  expect(document.body.textContent).toContain('1 model was skipped.')
  expect(document.body.textContent).not.toContain('could not be exported')
  await act(async () => root.unmount())
})

it('copies an OBJ with its pictures by default', async () => {
  const root = createRoot(document.createElement('div'))
  await act(async () => root.render(<ExportDialog versionIds={['ver_c'] as VersionId[]} onClose={() => undefined} />))
  expect(document.activeElement?.getAttribute('aria-checked')).toBe('true')
  await act(async () => [...document.querySelectorAll('button')].find((entry) => entry.textContent === 'Export')!.click())
  expect(exports).toMatchObject([{ versionIds: ['ver_c'], format: 'original', includeTextures: true }])
  await act(async () => root.unmount())
})
