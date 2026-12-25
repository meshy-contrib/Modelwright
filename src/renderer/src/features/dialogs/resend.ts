// 重新发送 of a delivery record. Main is asked where the record's project is now (`engine:deliveryHome`): after
// 找回位置 or a move in Explorer another project can sit at the recorded path.

import type { Delivery } from '@shared/domain/engine'
import { invoke } from '@/ipc/client'
import { openSendToUnity } from './store'

type Now = { home?: { path: string; name: string } | null; movedAway?: boolean; notFound?: boolean; lostPath?: string }

function openFor(delivery: Delivery, now: Now): void {
  openSendToUnity(
    [delivery.versionId],
    now.home === undefined || now.home === null
      ? // may still be at its path, just off the list
        { projectPath: now.lostPath ?? delivery.projectPath, projectName: delivery.projectName, projectMissing: now.home === null && now.movedAway === true, deliveryNotFound: false, fromDelivery: delivery.id }
      : { projectPath: now.home.path, projectName: now.home.name, projectMissing: now.notFound === true, deliveryNotFound: now.notFound === true, fromDelivery: delivery.id }
  )
}

export function resendDelivery(delivery: Delivery): void {
  invoke('engine:deliveryHome', { deliveryId: delivery.id }).then(
    (now) => openFor(delivery, now ?? delivery),
    () => openFor(delivery, delivery)
  )
}
