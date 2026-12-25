import { beforeEach, expect, it, vi } from 'vitest'

const lab = vi.hoisted(() => ({ files: [] as Array<{ path: string; name: string }>, warning: vi.fn() }))
vi.mock('@/ipc/client', async (original) => ({ ...(await original<typeof import('@/ipc/client')>()), invoke: () => Promise.resolve({ files: lab.files }) }))
vi.mock('@/ui', () => ({ toast: { warning: lab.warning } }))

import { pickMotionFiles } from '@/features/motion/pickMotionFiles'

const picked = (...names: string[]): void => {
  lab.files = names.map((name) => ({ path: `D:\\clips\\${name}`, name }))
}

beforeEach(() => lab.warning.mockClear())

it('returns the usable files and names the skipped ones', async () => {
  picked('Walk.FBX', 'robot.obj')
  expect(await pickMotionFiles(['fbx', 'glb'])).toEqual(['D:\\clips\\Walk.FBX'])
  expect(lab.warning).toHaveBeenCalledWith(expect.stringContaining('robot.obj'), expect.anything())
})

it('rejects when no picked file can be used', async () => {
  picked('robot.obj')
  await expect(pickMotionFiles(['fbx'])).rejects.toThrow('robot.obj')
})

it('stays silent when nothing was picked', async () => {
  picked()
  expect(await pickMotionFiles(['fbx'])).toEqual([])
  expect(lab.warning).not.toHaveBeenCalled()
})
