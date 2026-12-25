// @vitest-environment happy-dom

import { act } from 'react'
import type { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { setLanguage } from '@/i18n'
import { IpcError } from '@/ipc/client'
import type { Shown } from '@/features/workspace/frame/useShown'

const lab = vi.hoisted(() => {
  const load = vi.fn()
  class Game {
    load = load
    dispose(): void {}
    setTraining(): void {}
  }
  return { invoke: vi.fn(), load, Game }
})
vi.mock('@/ipc/client', async (original) => ({ ...(await original<typeof import('@/ipc/client')>()), invoke: lab.invoke }))
vi.mock('@/features/playground/engine', () => ({ PlaygroundGame: lab.Game }))
vi.mock('@/features/range/game', () => ({ RangeGame: lab.Game, RANGE_ROLES: [] }))
vi.mock('@/features/playground/ModelPicker', () => ({ ModelPicker: () => null }))
vi.mock('@/features/workspace/panels/PanelShell', () => ({ PanelShell: ({ children }: { children: ReactNode }) => children, NoModelPanel: () => null }))

import { PlaygroundPanel } from '@/features/playground/PlaygroundPanel'
import { PlaygroundStage } from '@/features/playground/PlaygroundStage'
import { RangePanel } from '@/features/range/RangePanel'
import { RangeStage } from '@/features/range/RangeStage'
import { usePlayground } from '@/features/playground/store'
import type { PlaygroundStats } from '@/features/playground/engine'
import { useSettingsStore } from '@/stores/settings'
import type { AppSettings } from '@shared/domain/settings'

const shown = { asset: { name: 'robot' }, version: { id: 'v1', modelPath: 'assets/robot/robot.glb', modelFormat: 'glb' } } as unknown as Shown

it.each([
  { page: 'playground', Stage: PlaygroundStage, Panel: PlaygroundPanel },
  { page: 'range', Stage: RangeStage, Panel: RangePanel }
])('shows in the current language why the $page has no saved motions', async ({ Stage, Panel }) => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  lab.invoke.mockRejectedValue(new IpcError({ kind: 'validation', message: 'motions damaged', messageZh: '动作文件已损坏', messageJa: 'モーション破損', retryable: false }))
  useSettingsStore.setState({ settings: { ui: { range: { bots: false, invincible: true } } } as AppSettings })
  const host = document.createElement('div')
  const root = createRoot(host)
  await act(async () => root.render(<><Stage shown={shown} /><Panel shown={shown} /></>))
  expect(lab.load).toHaveBeenLastCalledWith(expect.stringContaining('robot.glb'), 'glb', null)
  for (const [locale, reason] of [['zh-CN', '动作文件已损坏'], ['en', 'motions damaged'], ['ja', 'モーション破損']] as const) {
    await act(async () => setLanguage(locale))
    expect(host.textContent).toContain(reason)
  }
  await act(async () => root.unmount())
})

it.each([
  { rigged: true, module: 'motion' },
  { rigged: false, module: 'rig' }
])('leads a model without motions to $module when rigged is $rigged', async ({ rigged, module }) => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  useSettingsStore.setState({ settings: { ui: { advanced: false } } as AppSettings })
  usePlayground.setState({ stats: { ready: true, clips: [] } as unknown as PlaygroundStats, motionsError: null })
  const setWhere = vi.fn()
  const host = document.createElement('div')
  const root = createRoot(host)
  await act(async () => root.render(<PlaygroundPanel shown={{ ...shown, version: { ...shown.version, flags: { rigged } }, setWhere } as unknown as Shown} />))
  await act(async () => host.querySelector('button')!.click())
  expect(setWhere).toHaveBeenCalledWith({ module })
  await act(async () => root.unmount())
})

it('opens the model picked for the playground', async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  useSettingsStore.setState({ settings: { ui: { advanced: false } } as AppSettings })
  usePlayground.setState({ stats: { ready: true, clips: [] } as unknown as PlaygroundStats, motionsError: null, pick: { forAsset: 'ast_robot', assetId: 'ast_other', versionId: 'ver_other', rigged: true } as never })
  const open = vi.fn()
  const host = document.createElement('div')
  const root = createRoot(host)
  await act(async () => root.render(<PlaygroundPanel shown={{ ...shown, asset: { id: 'ast_robot', name: 'robot' }, version: { ...shown.version, flags: { rigged: false } }, open } as unknown as Shown} />))
  await act(async () => host.querySelector('button')!.click())
  expect(open).toHaveBeenCalledWith({ module: 'motion', assetId: 'ast_other', versionId: 'ver_other' })
  await act(async () => root.unmount())
  usePlayground.setState({ pick: null })
})
