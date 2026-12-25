import { beforeEach, expect, it, vi } from 'vitest'
import { importModelFiles } from '@/features/assets/actions'
import { importModelFiles as importInWorkspace } from '@/features/workspace/frame/importModels'
import { useWorkspace } from '@/features/workspace/store'
import { translate } from '@/i18n'
import { toast } from '@/ui'

const lab = vi.hoisted(() => ({ created: [] as Array<{ naming: { name: string; folderId?: string | null } }> }))
vi.mock('@/ipc/client', async (original) => ({
  ...(await original<object>()),
  pathForFile: (file: File) => `D:/models/${file.name}`,
  invoke: (channel: string, payload: { request: (typeof lab.created)[number] }) => {
    if (channel !== 'jobs:create') return Promise.resolve({ items: [{ name: 'sword' }], total: 1 })
    lab.created.push(payload.request)
    return Promise.resolve({ job: { id: `job_${lab.created.length}`, title: payload.request.naming.name } })
  }
}))

const warning = vi.spyOn(toast, 'warning')
const file = (name: string): File => new File(['content'], name)
const folder = (name: string): File => new File([], name)

beforeEach(() => {
  lab.created.length = 0
  warning.mockClear()
})

it('leaves files that belong to a dropped model out of the warning', async () => {
  await importModelFiles([file('lantern.obj'), file('lantern.mtl'), folder('textures v1.2'), file('wall.PNG')])
  expect(warning).not.toHaveBeenCalled()
  await importModelFiles([file('lantern.obj'), file('notes.txt')])
  expect(warning).toHaveBeenCalledTimes(1)
  await importModelFiles([file('wall.png')])
  expect(warning).toHaveBeenCalledTimes(2)
})

it('tells a folder from a file without an extension', async () => {
  const hints = async (...files: File[]): Promise<unknown> => {
    await importModelFiles(files)
    return warning.mock.lastCall?.[1]?.description
  }
  expect(await hints(folder('textures v1.2'))).toBe(translate('assets:import.folderHint'))
  expect(await hints(file('README'))).toBe(translate('assets:import.unsupportedHint'))
})

it('numbers a taken name and uses the folder of the rail in the workspace', async () => {
  useWorkspace.setState({ railFolder: 'fld_village' })
  await importInWorkspace([file('sword.glb')])
  expect(lab.created).toMatchObject([{ naming: { name: 'sword (2)', folderId: 'fld_village' } }])
  expect(useWorkspace.getState().trackedJobId).toBe('job_1')
})
