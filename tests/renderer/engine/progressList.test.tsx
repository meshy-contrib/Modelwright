// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { expect, it, vi } from 'vitest'
import type { VersionId } from '@shared/common'
import type { Delivery, DeliveryOptions, DeliveryStatus } from '@shared/domain/engine'
import type { Job } from '@shared/domain/job'

vi.mock('@/ipc/client', async (original) => ({ ...(await original<typeof import('@/ipc/client')>()), invoke: () => Promise.resolve(null), on: () => () => undefined }))

import { ProgressList } from '@/features/engine/send/ProgressList'
import type { SentItem } from '@/features/engine/send/ProgressList'
import { JobActionsProvider } from '@/features/queue'
import { useEngineStore } from '@/stores'
import { TooltipProvider } from '@/ui'

const job = { id: 'job_a', title: 'Sword', thumbnailUrl: null, status: 'succeeded', currentStep: null, steps: [], attention: null, error: null, cost: { estimate: null } } as unknown as Job
const item: SentItem = { versionId: 'ver_a' as VersionId, jobId: job.id, job, error: null, level: 'A1', targetDir: 'Assets/Modelwright/Sword', formatChoice: null, plannedCodes: [] }

it('shows the import as done once the plugin has imported a written model', async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const textAt = async (status: DeliveryStatus): Promise<string> => {
    const delivery = { id: 'dlv_a', jobId: job.id, assetName: 'Sword', serviceLevel: 'A1', status, targetDir: item.targetDir, format: 'glb', revision: 1, files: [], ack: null, warnings: [], decision: null, options: {} } as unknown as Delivery
    useEngineStore.setState({ deliveries: [delivery] })
    const host = document.createElement('div')
    const root = createRoot(host)
    await act(async () =>
      root.render(
        <TooltipProvider>
          <MemoryRouter>
            <JobActionsProvider>
              <ProgressList items={[item]} resolved={undefined} project={null} editor={null} options={{} as DeliveryOptions} onOutcome={() => undefined} onRetryCreate={() => undefined} />
            </JobActionsProvider>
          </MemoryRouter>
        </TooltipProvider>
      )
    )
    const text = host.textContent!
    await act(async () => root.unmount())
    return text
  }
  expect(await textAt('written')).toMatch(/next refresh/)
  const imported = await textAt('imported')
  expect(imported).toContain('Unity imports')
  expect(imported).not.toMatch(/next refresh/)
})
