import { Suspense, lazy } from 'react'
import { useDialogs } from './store'

const SendToUnityDialog = lazy(() => import('@/features/engine/send/SendToUnityDialog'))
const ExportDialog = lazy(() => import('@/features/workspace/export/ExportDialog'))

export function GlobalDialogs() {
  const send = useDialogs((state) => state.sendToUnity)
  const exporting = useDialogs((state) => state.exportModels)
  const close = useDialogs((state) => state.close)
  return (
    <Suspense fallback={null}>
      {send !== null && <SendToUnityDialog {...send} onClose={close} />}
      {exporting !== null && <ExportDialog versionIds={exporting.versionIds} onClose={close} />}
    </Suspense>
  )
}
