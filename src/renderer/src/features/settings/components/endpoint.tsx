// Settings UI for the plain-http rule of @shared/domain/endpoint.

import { create } from 'zustand'
import { PLAIN_HTTP_HOSTS_MAX, endpointProblem, endpointProblemText, plainHttpLanHost } from '@shared/domain/endpoint'
import type { SettingsPatch } from '@shared/domain/settings'
import { ConfirmDialog } from '@/features/common'
import { useText, useTranslation } from '@/i18n'
import { useSetting, useSettingsStore } from '@/stores'
import { saveSettings } from '../lib/save'

interface AskState {
  pending: { host: string; answer: (yes: boolean) => void } | null
}

const useAsk = create<AskState>()(() => ({ pending: null }))

function askPlainHttpHost(host: string): Promise<boolean> {
  // one question at a time
  useAsk.getState().pending?.answer(false)
  return new Promise<boolean>((resolve) => {
    const question = {
      host,
      answer: (yes: boolean): void => {
        if (useAsk.getState().pending === question) useAsk.setState({ pending: null })
        resolve(yes)
      }
    }
    // Enter saves the field on `keydown`; the `keypress` after it would press the focused button of the new dialog
    setTimeout(() => useAsk.setState({ pending: question }), 0)
  })
}

export function PlainHttpConfirmHost() {
  const { t } = useTranslation('settings')
  const pending = useAsk((state) => state.pending)
  return (
    <ConfirmDialog
      open={pending !== null}
      onOpenChange={(open) => {
        if (!open) pending?.answer(false)
      }}
      title={t('url.lanConfirm.title')}
      description={t('url.lanConfirm.body', { host: pending?.host ?? '' })}
      confirmLabel={t('url.lanConfirm.confirm')}
      onConfirm={() => pending?.answer(true)}
    />
  )
}

/** Asks before saving plain http to a new private-network host. False = not saved. */
export async function saveEndpoint(next: string, patch: SettingsPatch): Promise<boolean> {
  const host = next === '' ? null : plainHttpLanHost(next)
  const confirmed = useSettingsStore.getState().settings?.network.plainHttpHosts ?? []
  if (host === null || confirmed.includes(host)) return saveSettings(patch)
  if (!(await askPlainHttpHost(host))) return false
  return saveSettings({ ...patch, network: { plainHttpHosts: [...confirmed, host].slice(-PLAIN_HTTP_HOSTS_MAX) } })
}

export function useEndpointDraftError(): (draft: string) => string | null {
  const text = useText()
  return (draft) => {
    const problem = endpointProblem(draft, [])
    return problem === null || problem === 'plain_lan' ? null : text(endpointProblemText(problem, draft))
  }
}

export function StoredEndpointNote({ url }: { url: string | null | undefined }) {
  const text = useText()
  const confirmed = useSetting((settings) => settings.network.plainHttpHosts)
  if (url === null || url === undefined || url.trim() === '') return null
  const problem = endpointProblem(url.trim(), confirmed)
  if (problem === null) return null
  return (
    <span className="block text-warning">{text(endpointProblemText(problem, url.trim()))}</span>
  )
}
