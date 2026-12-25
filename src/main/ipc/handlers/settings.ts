// `libraryRoot` is not part of the patch schema, see `library:relocate`.

import { AppFailure, appError } from '@shared/common'
import type { DomainHandlers } from '../../services'
import { confirmEndpoint } from '../consent'
import { addressesToConfirm, catalogOrigins } from '../endpointConsent'
import { clearStaleVerdicts } from './secrets'

export const settingsHandlers: DomainHandlers<'settings'> = {
  'settings:get': (_req, services) => services.settings.get(),
  'settings:patch': async (req, services, ctx) => {
    // unknown hosts need a native confirmation (../consent.ts)
    const asked = addressesToConfirm(services.settings.get(), req, catalogOrigins(services.providers.catalogs()))
    for (const kind of ['service', 'proxy'] as const) {
      const hosts = asked.filter((entry) => entry.kind === kind).map((entry) => entry.host)
      if (hosts.length === 0) continue
      if (!(await confirmEndpoint({ kind, hosts, senderId: ctx.senderId }))) {
        throw new AppFailure(
          appError('cancelled', 'Not confirmed, so the settings were not saved', {
            messageZh: '未确认，设置未保存',
            messageJa: '確認されなかったため、設定は保存されていません',
            retryable: false,
            details: { reason: 'not_confirmed' }
          })
        )
      }
    }
    // counts as a target choice even when the value stays the same
    const oneClick = req.defaults?.oneClick
    const projects = (req as { unity?: { projects?: unknown } }).unity?.projects
    if (projects !== undefined || (oneClick !== undefined && ('projectPath' in oneClick || 'deliver' in oneClick || 'enabled' in oneClick))) services.unity.noteTargetChoice()
    const before = services.settings.get()
    const saved = await services.settings.patch(req)
    await clearStaleVerdicts(services, before, saved)
    return saved
  },
  'settings:reset': async (_req, services) => {
    services.unity.noteTargetChoice()
    const before = services.settings.get()
    const saved = await services.settings.reset()
    await clearStaleVerdicts(services, before, saved)
    return saved
  }
}
