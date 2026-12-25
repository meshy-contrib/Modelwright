import { expect, it, vi } from 'vitest'
import { toast as sonnerToast } from 'sonner'
import { toast } from '@/ui/Toaster'

it('drops the details of the toast it replaces', () => {
  toast.error('Could not import', { id: 'motion-import', description: 'crate.glb has no clips', duration: 8000, action: { label: 'Retry', onClick: vi.fn() } })
  toast.success('Imported', { id: 'motion-import' })
  const shown = sonnerToast.getToasts().filter((entry) => entry.id === 'motion-import')
  expect(shown).toHaveLength(1)
  expect(shown[0]).toMatchObject({ title: 'Imported', type: 'success', description: undefined, duration: undefined, action: undefined })
})
