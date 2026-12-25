// 重新发送 of a history record. `resendOf`: record whose copy is updated, as long as the target is its project.
// `targetConfirmed`: the user picked the target, main skips checking it against the record.

import type { DeliveryId } from '@shared/common'
import { sameProject } from '@/stores'

export interface ResendInput {
  fromDelivery: DeliveryId | null
  origin: { projectPath: string } | null
  projectPath: string | null
  /** `origin` now holds another folder. */
  movedAway: boolean
  confirmed: boolean
}

export interface ResendTarget {
  resendOf: DeliveryId | null
  targetConfirmed: boolean
}

export function resendTarget(input: ResendInput): ResendTarget {
  const own = input.fromDelivery !== null && input.origin !== null && input.projectPath !== null && !input.movedAway && sameProject(input.projectPath, input.origin.projectPath)
  return { resendOf: own ? input.fromDelivery : null, targetConfirmed: own && input.confirmed }
}
