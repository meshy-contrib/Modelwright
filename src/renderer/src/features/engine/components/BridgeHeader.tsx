import { useEffect, useRef, useState } from 'react'
import { Cable, RotateCw } from 'lucide-react'
import { BRIDGE_PORT_MAX, BRIDGE_PORT_MIN } from '@shared/domain/settings'
import { ErrorCallout } from '@/features/common'
import { useTranslation } from '@/i18n'
import { invoke } from '@/ipc/client'
import { presentError } from '@/lib/present-error'
import { useBridgeStatus, useConnectedEditors, useEngineStore, useSetting, useSettingsStore } from '@/stores'
import { Button, Input, Skeleton, StatusDot, Switch, Tooltip, cn, toast } from '@/ui'
import type { StatusTone } from '@/ui'

type BridgeState = 'loading' | 'running' | 'starting' | 'disabled' | 'failed' | 'stopped'

const TONE: Record<BridgeState, StatusTone> = { loading: 'neutral', running: 'success', starting: 'neutral', disabled: 'neutral', failed: 'danger', stopped: 'warning' }

/** Main answers a settings change before it restarts the server, ms. */
const SETTLE_MS = 1500

export function BridgeHeader() {
  const { t } = useTranslation('engine')
  const bridge = useBridgeStatus()
  const editors = useConnectedEditors()
  const loadStatus = useEngineStore((s) => s.status)
  const loadError = useEngineStore((s) => s.error)
  const enabled = useSetting((s) => s.bridge.enabled)
  const preferredPort = useSetting((s) => s.bridge.port)
  const [busy, setBusy] = useState<'restart' | 'enable' | null>(null)
  // applied on Enter or blur, a port change restarts the server and drops the editors
  const [portDraft, setPortDraft] = useState<string | null>(null)
  const [portRejected, setPortRejected] = useState<string | null>(null)
  const [savingPort, setSavingPort] = useState<string | null>(null)
  // hides the intermediate status
  const [settling, setSettling] = useState(false)
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(
    () => () => {
      if (settleTimer.current !== null) clearTimeout(settleTimer.current)
    },
    []
  )

  const changing = busy !== null || savingPort !== null || settling
  let state: BridgeState
  if (bridge === null) state = 'loading'
  else if (bridge.running) state = 'running'
  else if (!enabled) state = 'disabled'
  else if (changing) state = 'starting'
  else if (bridge.error !== null) state = 'failed'
  else state = 'stopped'

  const settle = (): void => {
    setSettling(true)
    if (settleTimer.current !== null) clearTimeout(settleTimer.current)
    settleTimer.current = setTimeout(() => setSettling(false), SETTLE_MS)
  }

  const restart = (): void => {
    if (busy !== null) return
    setBusy('restart')
    invoke('engine:restartBridge')
      .then(
        (status) => {
          if (status.running) toast.success(t('bridge.restarted'), { id: 'bridge-restart', description: t('bridge.restartedHint') })
        },
        (thrown: unknown) => presentError(thrown, { title: t('bridge.restartFailed'), id: 'bridge-restart' })
      )
      .finally(() => setBusy(null))
  }

  const setEnabled = (next: boolean): void => {
    if (busy !== null) return
    setBusy('enable')
    useSettingsStore
      .getState()
      .patch({ bridge: { enabled: next } })
      .then(settle, (thrown: unknown) => presentError(thrown, { title: t('bridge.settingsFailed'), id: 'bridge-settings' }))
      .finally(() => setBusy(null))
  }

  const commitPort = (): void => {
    if (portDraft === null || portDraft === savingPort) return
    const typed = portDraft.trim()
    if (typed === '' || typed === String(preferredPort)) {
      setPortDraft(null)
      setPortRejected(null)
      return
    }
    const next = /^\d{1,6}$/.test(typed) ? Number(typed) : Number.NaN
    if (!Number.isInteger(next) || next < BRIDGE_PORT_MIN || next > BRIDGE_PORT_MAX) {
      setPortRejected(typed)
      return
    }
    setPortRejected(null)
    setSavingPort(portDraft)
    useSettingsStore
      .getState()
      .patch({ bridge: { port: next } })
      .then(
        () => {
          setPortDraft((current) => (current === portDraft ? null : current))
          settle()
        },
        (thrown: unknown) => presentError(thrown, { title: t('bridge.settingsFailed'), id: 'bridge-settings' })
      )
      .finally(() => setSavingPort((current) => (current === portDraft ? null : current)))
  }

  // preferred port taken or reserved by Windows, main fell back to a free one
  const fallback = !changing && bridge !== null && bridge.running && bridge.port !== null && bridge.port !== preferredPort

  return (
    <section className="flex min-w-0 flex-col gap-2.5 rounded-lg border border-line bg-panel px-4 py-3.5" aria-labelledby="engine-bridge-title">
      <div className="flex min-w-0 items-center gap-3.5">
        <span className={cn('flex size-9 shrink-0 items-center justify-center rounded-md', state === 'running' ? 'bg-accent/16 text-accent-text' : 'bg-hover text-subtle')}>
          <Cable aria-hidden className="size-[18px]" />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5">
            <h2 id="engine-bridge-title" className="shrink-0 text-md font-semibold text-fg">
              {t('bridge.title')}
            </h2>
            {state === 'loading' ? (
              loadStatus === 'error' ? null : <Skeleton className="h-4 w-48" />
            ) : (
              <>
                <StatusDot tone={TONE[state]} pulse={state === 'running' && editors.some((editor) => editor.state !== 'ready')} className="text-base text-fg">
                  {t(`bridge.state.${state}`)}
                </StatusDot>
                {bridge !== null && bridge.port !== null && (
                  <span className="text-sm text-muted tabular-nums">
                    127.0.0.1:{bridge.port}
                  </span>
                )}
                {state === 'running' && (
                  <span className={cn('text-sm', editors.length > 0 ? 'text-fg' : 'text-muted')}>
                    {editors.length > 0 ? t('bridge.editors', { count: editors.length }) : t('bridge.noEditors')}
                  </span>
                )}
              </>
            )}
          </div>
          <p className="text-sm text-subtle">{t('bridge.about')}</p>
        </div>

        <div className="flex shrink-0 items-center gap-3">
          <label className="flex items-center gap-2 text-sm text-muted">
            {t('bridge.enable')}
            <Switch
              checked={enabled}
              disabled={busy !== null}
              onCheckedChange={setEnabled}
              aria-label={t('bridge.enable')}
            />
          </label>
          <Tooltip content={t('bridge.portHint')}>
            <span className="flex">
              <Input
                size="sm"
                className="w-32"
                inputClassName="tabular-nums"
                inputMode="numeric"
                maxLength={6}
                prefix={t('bridge.port')}
                value={portDraft ?? String(preferredPort)}
                invalid={portRejected !== null}
                aria-label={t('bridge.portLabel')}
                onChange={(event) => {
                  setPortDraft(event.target.value)
                  if (portRejected !== null) setPortRejected(null)
                }}
                onFocus={(event) => event.target.select()}
                onBlur={commitPort}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing) return
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    commitPort()
                  } else if (event.key === 'Escape' && portDraft !== null) {
                    event.stopPropagation()
                    setPortDraft(null)
                    setPortRejected(null)
                  }
                }}
              />
            </span>
          </Tooltip>
          {state !== 'disabled' && (
            <Button size="sm" variant="secondary" leadingIcon={<RotateCw aria-hidden />} loading={busy === 'restart'} disabled={state === 'loading'} onClick={restart}>
              {t('bridge.restart')}
            </Button>
          )}
        </div>
      </div>

      {state === 'loading' && loadStatus === 'error' && loadError !== null && (
        <ErrorCallout compact error={loadError} title={t('bridge.loadFailed')} onRetry={() => void useEngineStore.getState().load()} />
      )}
      {state === 'failed' && bridge !== null && bridge.error !== null && <ErrorCallout compact error={bridge.error} title={t('bridge.failedTitle')} />}
      {state === 'disabled' && <p className="pl-[50px] text-sm text-warning">{t('bridge.disabledHint')}</p>}
      {state === 'stopped' && <p className="pl-[50px] text-sm text-warning">{t('bridge.stoppedHint')}</p>}
      {portRejected !== null && (
        <p className="pl-[50px] text-sm text-danger" role="alert">
          {t('bridge.portInvalid', { min: BRIDGE_PORT_MIN, max: BRIDGE_PORT_MAX, value: portRejected })}
        </p>
      )}
      {fallback && (
        <p className="pl-[50px] text-sm text-subtle">{t('bridge.portFallback', { preferred: preferredPort, actual: bridge.port })}</p>
      )}
    </section>
  )
}
