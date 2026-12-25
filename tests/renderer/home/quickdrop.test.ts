import { expect, it, vi } from 'vitest'
import type { PresetSelection } from '@shared/domain/preset'
import type { AppSettings } from '@shared/domain/settings'
import { takeFiles } from '@/features/home/quickdrop/QuickDropZone'
import { addDrop, confirmDrop, setDropSelection, useQuickDrop } from '@/features/home/quickdrop/store'
import type { DropCheck, DropItem } from '@/features/home/quickdrop/store'
import { PrepError } from '@/features/imageprep/engine/errors'
import { useSettingsStore } from '@/stores'

const lab = vi.hoisted(() => ({ prepare: vi.fn(), build: vi.fn((): Promise<unknown> => new Promise(() => undefined)), preflight: vi.fn(() => new Promise(() => undefined)), importModels: vi.fn() }))
vi.mock('@/features/assets/actions', () => ({ importModelFiles: lab.importModels }))
vi.mock('@/features/flows', () => ({ autoPrepareImage: lab.prepare, buildGenerateRequest: lab.build, runPreflight: lab.preflight }))

it('drops the price of the old preset when the preset changes', () => {
  const selection = { assetType: 'prop_small', platform: 'pc_console' } as PresetSelection
  useQuickDrop.setState({ items: [{ id: 'drop-1', phase: 'ready', selection, check: { status: 'ready' } as DropCheck } as DropItem] })
  setDropSelection('drop-1', { ...selection, assetType: 'character_humanoid' })
  expect(useQuickDrop.getState().items[0]!.check).toBeNull()
})

it('imports a dropped model with its pictures and takes a HEIC photo as a picture', () => {
  useSettingsStore.setState({ settings: { model3d: { defaultProvider: 'tripo' }, defaults: { preset: {} } } as unknown as AppSettings })
  lab.prepare.mockReturnValue(new Promise(() => undefined))
  useQuickDrop.setState({ items: [] })
  const files = [new File([''], 'crate.fbx'), new File([''], 'crate.png', { type: 'image/png' })]
  takeFiles(files)
  expect(lab.importModels).toHaveBeenCalledWith(files)
  expect(useQuickDrop.getState().items).toEqual([])
  takeFiles([new File([''], 'IMG_0123.HEIC')])
  expect(useQuickDrop.getState().items).toMatchObject([{ fileName: 'IMG_0123.HEIC', phase: 'preparing' }])
})

it('asks for another picture when no subject was found', async () => {
  useSettingsStore.setState({ settings: { model3d: { defaultProvider: 'tripo' }, defaults: { preset: {} } } as unknown as AppSettings })
  lab.prepare.mockImplementation((_file: Blob, options: { onSourceStored: (source: { id: string }) => void }) => {
    options.onSourceStored({ id: 'src' })
    return Promise.reject(new PrepError({ code: 'no_subject', text: { zh: '请手动涂抹', en: 'Paint the mask by hand', ja: '手動で塗ってください' }, detail: null }))
  })
  const id = addDrop(new Blob(['a']))
  await vi.waitFor(() => expect(useQuickDrop.getState().items.find((item) => item.id === id)).toMatchObject({ phase: 'refused', sourceImageId: null, error: { messageZh: '未识别到主体，请更换图片。' } }))
})

it('goes on when the answer about image rights cannot be saved', async () => {
  useSettingsStore.setState({ settings: { model3d: { defaultProvider: 'tripo' }, defaults: { contentRightsAcknowledged: false } } as unknown as AppSettings, patch: () => Promise.reject(new Error('settings.json is read-only')) })
  useQuickDrop.setState({ items: [{ id: 'drop-2', phase: 'ready', name: 'Crate', fileName: null, provider: 'tripo', selection: { assetType: 'prop_small' }, prepared: { prepared: { id: 'img_a' }, findings: [] }, confirm: { report: { cost: null }, rights: true, cost: false } } as unknown as DropItem] })
  void confirmDrop('drop-2', true)
  await vi.waitFor(() => expect(lab.build).toHaveBeenCalled())
})

it('confirms a cost that could not be estimated', async () => {
  useSettingsStore.setState({ settings: { model3d: { defaultProvider: 'tripo' }, defaults: { contentRightsAcknowledged: false } } as unknown as AppSettings })
  useQuickDrop.setState({ items: [{ id: 'drop-3', phase: 'ready', name: 'Crate', fileName: null, provider: 'tripo', selection: { assetType: 'prop_small' }, prepared: { prepared: { id: 'img_a' }, findings: [] }, confirm: { report: { cost: null }, rights: false, cost: true } } as unknown as DropItem] })
  lab.build.mockResolvedValueOnce({ request: {} })
  void confirmDrop('drop-3')
  await vi.waitFor(() => expect(lab.preflight).toHaveBeenCalledWith({ acks: { costAmount: 0, contentRights: false } }, []))
})
