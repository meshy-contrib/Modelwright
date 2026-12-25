import { expect, it } from 'vitest'
import type { Delivery, DeliveryFileInfo } from '@shared/domain/engine'
import { deliveryFolder } from '@/features/engine/model'

const folderOf = (patch: Partial<Delivery>): string | null =>
  deliveryFolder({ projectPath: 'D:\\Game', targetDir: 'Assets/Modelwright/Chair', status: 'written', files: [], revision: 1, ...patch })

it('has no folder for a first send that stopped before writing', () => {
  expect(folderOf({ status: 'failed' })).toBeNull()
  expect(folderOf({ status: 'cancelled' })).toBeNull()
})

it('keeps the folder of a failed update and of a send that wrote files', () => {
  expect(folderOf({ status: 'failed', revision: 2 })).toBe('D:\\Game\\Assets\\Modelwright\\Chair')
  expect(folderOf({ status: 'failed', files: [{ name: 'Chair.glb' } as DeliveryFileInfo] })).toBe('D:\\Game\\Assets\\Modelwright\\Chair')
})
