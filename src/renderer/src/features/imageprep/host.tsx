// `openImagePrep()`: the editor dialog as a function. <ImagePrepHost/> has to be mounted.

import { useNavigate } from 'react-router'
import { create } from 'zustand'
import { registerReset } from '@/stores/registry'
import { ImagePrepDialog } from './ImagePrepDialog'
import type { PrepRequest } from './ImagePrepDialog'
import type { ImagePrepOutcome, ImagePrepSource, OpenImagePrepOptions } from './types'

interface Pending extends PrepRequest {
  resolve: (outcome: ImagePrepOutcome | null) => void
}

const useHost = create<{ request: Pending | null }>()(() => ({ request: null }))
registerReset(() => {
  useHost.getState().request?.resolve(null)
  useHost.setState({ request: null })
})

let sequence = 0

function close(request: Pending, outcome: ImagePrepOutcome | null): void {
  useHost.setState({ request: null })
  request.resolve(outcome)
}

export function ImagePrepHost() {
  const request = useHost((s) => s.request)
  const navigate = useNavigate()
  if (request === null) return null
  return <ImagePrepDialog key={request.id} request={request} onClose={(outcome) => close(request, outcome)} onNavigate={(to) => void navigate(to)} />
}

/**
 * `use` = the prepared picture was stored, `split` = turnaround sheet for the view slots, null = cancelled, or another
 * editor is open.
 */
export function openImagePrep(input: ImagePrepSource, options: OpenImagePrepOptions = {}): Promise<ImagePrepOutcome | null> {
  return new Promise((resolve) => {
    if (useHost.getState().request !== null) resolve(null)
    else useHost.setState({ request: { id: ++sequence, input, options, resolve } })
  })
}
