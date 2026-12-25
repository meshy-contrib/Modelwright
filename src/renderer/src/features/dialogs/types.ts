import type { VersionId } from '@shared/common'
import type { SendTarget } from './store'

export interface GlobalDialogProps {
  versionIds: VersionId[]
  onClose: () => void
}

export type SendDialogProps = GlobalDialogProps & SendTarget
