// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import type { FormatChoice } from '@shared/domain/engine'
import type { Job } from '@shared/domain/job'

vi.mock('@/ipc/client', async (original) => ({ ...(await original<typeof import('@/ipc/client')>()), invoke: () => Promise.resolve(null), on: () => () => undefined }))

import { AttentionDialog } from '@/features/queue/AttentionDialog'

const asking = (recommended: FormatChoice): Job =>
  ({
    id: 'job_a',
    status: 'needs_attention',
    provider: null,
    request: { kind: 'postprocess' },
    versionIds: [],
    steps: [],
    attention: { type: 'format_choice', decision: { action: 'ask', options: ['cloud-fbx', 'local-obj'], recommended, reason: { zh: '', en: '', ja: '' } } }
  }) as unknown as Job

it('leaves the billed cloud conversion unselected', async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const checked = async (recommended: FormatChoice): Promise<boolean[]> => {
    const root = createRoot(document.createElement('div'))
    await act(async () => root.render(<AttentionDialog job={asking(recommended)} onClose={() => undefined} send={() => Promise.resolve()} />))
    const states = [...document.querySelectorAll('[role="radio"]')].map((radio) => radio.getAttribute('aria-checked') === 'true')
    await act(async () => root.unmount())
    return states
  }
  expect(await checked('cloud-fbx')).toEqual([false, false])
  expect(await checked('local-obj')).toEqual([false, true])
})
