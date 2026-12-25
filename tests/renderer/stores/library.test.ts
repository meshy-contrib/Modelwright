import { expect, it, vi } from 'vitest'
import type { FolderList, LibraryFacets } from '@shared/domain/asset'

vi.mock('@/ipc/client', () => ({ invoke: () => Promise.resolve(null), on: () => () => undefined }))

const { useLibraryStore } = await import('@/stores/library')

it('drops the stored totals and folder covers when a thumbnail arrives', () => {
  useLibraryStore.setState({
    facets: { facets: { total: 1, bytes: 1000 } as LibraryFacets, status: 'ready', error: null },
    folders: { list: { folders: [], inbox: 1 } as unknown as FolderList, status: 'ready', error: null }
  })
  useLibraryStore.getState().handleChanged({ assetIds: ['ast_a'], versionIds: ['ver_a'], reason: 'thumbnail' })
  expect(useLibraryStore.getState().facets.facets).toBeNull()
  expect(useLibraryStore.getState().folders.list).toBeNull()
})
