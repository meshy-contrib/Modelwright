import type { Job } from '@shared/domain/job'
import { importModelFiles as importFiles } from '@/features/assets/actions'
import { announceJobCreated } from '@/features/queue'
import { translate } from '@/i18n'
import { invoke } from '@/ipc/client'
import { presentError } from '@/lib/present-error'
import { railFolderId, useWorkspace } from '../store'

/** Into the folder shown in the rail. The viewport follows the first file. */
export async function importModelFiles(files: readonly File[], hint?: string): Promise<void> {
  const [first] = await importFiles(files, { folderId: railFolderId(useWorkspace.getState()), hint })
  if (first !== undefined) useWorkspace.getState().trackJob(first.id)
}

/** 从链接导入. Main keeps the link for providers that read links only (TokenHub / 混元). null = no job created. */
export async function importModelLink(url: string): Promise<Job | null> {
  const trimmed = url.trim()
  try {
    const { job } = await invoke('jobs:create', {
      request: {
        kind: 'import',
        filePath: '',
        sourceUrl: trimmed,
        naming: { name: '', slug: null, category: null, tags: [], folderId: railFolderId(useWorkspace.getState()) },
        assetType: null,
        postprocess: null
      }
    })
    useWorkspace.getState().trackJob(job.id)
    announceJobCreated(job)
    return job
  } catch (thrown) {
    presentError(thrown, { title: translate('workspace:import.linkFailed'), id: 'import-link' })
    return null
  }
}
