// 网络代理: proxy mode and a connection test per provider endpoint. Manual and PAC entries are kept in a draft until
// they are complete.

import { useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { PlugZap } from 'lucide-react'
import { detailsOf } from '@shared/common'
import type { AppError } from '@shared/common'
import { PROXY_PORT_MAX, PROXY_PORT_MIN } from '@shared/domain/settings'
import type { ProxySettings } from '@shared/domain/settings'
import type { NetProbeResult } from '@shared/ipc/contract'
import { ErrorCallout } from '@/features/common'
import { useAsyncCallback, useNow } from '@/hooks'
import { describeError, useFormat, useLocale, useText, useTranslation } from '@/i18n'
import { invoke } from '@/ipc/client'
import { useProvidersStore, useSecretStatus, useSetting } from '@/stores'
import { Badge, Button, Callout, Field, Input, NumberField, RadioCards, SegmentedControl, Spinner, StatusDot, cn } from '@/ui'
import { FormRow, Group, LABEL_WIDTH, MONO_INPUT, Note, Row, ScreenHeader } from '../components/layout'
import { SecretControl } from '../components/secrets'
import { saveSettings } from '../lib/save'

type Mode = ProxySettings['mode']
const MODES: readonly Mode[] = ['system', 'direct', 'manual', 'pac']

/** What the fields held when a save started. */
interface Sent {
  key: string
  mode: Mode
  manual: ManualDraft
  pac: string
  answered: boolean
}

interface ManualDraft {
  scheme: 'http' | 'socks5'
  host: string
  port: number
  username: string
  bypass: string
}

// 7890 is the default port of Clash clients
const EMPTY_MANUAL: ManualDraft = { scheme: 'http', host: '', port: 7890, username: '', bypass: '' }

function manualOf(proxy: ProxySettings): ManualDraft | null {
  return proxy.mode === 'manual' ? { scheme: proxy.scheme, host: proxy.host, port: proxy.port, username: proxy.username ?? '', bypass: proxy.bypass ?? '' } : null
}

function manualProxy(draft: ManualDraft): ProxySettings {
  const username = draft.username.trim()
  const bypass = draft.bypass.trim()
  return { mode: 'manual', scheme: draft.scheme, host: draft.host.trim(), port: draft.port, username: username === '' ? null : username, bypass: bypass === '' ? null : bypass }
}

function hostProblem(host: string): 'required' | 'invalid' | null {
  const value = host.trim()
  if (value === '') return 'required'
  return /^[A-Za-z0-9._-]+$/.test(value) || /^\[[0-9A-Fa-f:.]+\]$/.test(value) ? null : 'invalid'
}

/** Splits "127.0.0.1:7890" or "socks5://127.0.0.1:1080" into fields; null = plain host. */
function splitProxyAddress(text: string): Partial<Pick<ManualDraft, 'scheme' | 'host' | 'port'>> | null {
  const match = /^(?:(http|socks5h?):\/\/)?([A-Za-z0-9._-]+|\[[0-9A-Fa-f:.]+\])(?::(\d{1,5}))?\/?$/i.exec(text.trim())
  if (match === null) return null
  const [, scheme, host, port] = match
  if (host === undefined || (scheme === undefined && port === undefined)) return null
  const parts: Partial<Pick<ManualDraft, 'scheme' | 'host' | 'port'>> = { host }
  if (scheme !== undefined) parts.scheme = scheme.toLowerCase().startsWith('socks') ? 'socks5' : 'http'
  if (port !== undefined && Number(port) >= PROXY_PORT_MIN && Number(port) <= PROXY_PORT_MAX) parts.port = Number(port)
  return parts
}

function pacProblem(url: string): 'required' | 'invalid' | null {
  const value = url.trim()
  if (value === '') return 'required'
  return /^(https?|file):\/\/\S+$/i.test(value) ? null : 'invalid'
}

// connection test

function detailText(error: AppError | null, key: string): string | null {
  const value = error === null ? null : detailsOf(error)[key]
  return typeof value === 'string' && value !== '' ? value : null
}

function isPacUnavailable(error: AppError | null): boolean {
  return detailText(error, 'code') === 'pac_unavailable'
}

/** "DIRECT", "PROXY 127.0.0.1:7890", "PAC <address>" (script not loaded) or "UNKNOWN" (no decision). */
function routeKind(resolvedProxy: string): 'direct' | 'proxy' | 'pac' | 'unknown' {
  const route = resolvedProxy.trim().toUpperCase()
  if (route === 'DIRECT') return 'direct'
  if (route === '' || route === 'UNKNOWN') return 'unknown'
  return route.startsWith('PAC ') ? 'pac' : 'proxy'
}

/** service · route · result · time */
const PROBE_COLUMNS = 'grid grid-cols-[minmax(0,1.6fr)_minmax(0,0.95fr)_minmax(0,1.75fr)_84px] gap-3'

interface ProbeRun {
  results: NetProbeResult[]
  at: string
  proxy: string
}

function ConnectionTest({ proxyKey }: { proxyKey: string }) {
  const { t } = useTranslation('settings')
  const text = useText()
  const f = useFormat()
  const locale = useLocale()
  const statuses = useProvidersStore((s) => s.statuses)
  const catalogs = useProvidersStore((s) => s.catalogs)
  const [run, setRun] = useState<ProbeRun | null>(null)
  const now = useNow(30_000, run !== null)
  const probe = useAsyncCallback(
    async () => {
      const testedWith = proxyKey
      const answer = await invoke('net:probe')
      return { results: answer.results, proxy: testedWith }
    },
    { onSuccess: (answer) => setRun({ results: answer.results, at: new Date().toISOString(), proxy: answer.proxy }) }
  )

  // same targets as the `net:probe` handler, to list the rows before the first answer
  const { targets, fallback } = useMemo(() => {
    const isHttp = (url: string | null): url is string => url !== null && /^https?:\/\//i.test(url)
    const names = new Map<string, string[]>()
    const add = (url: string, name: string): void => {
      const list = names.get(url) ?? []
      if (!list.includes(name)) list.push(name)
      names.set(url, list)
    }
    // several regions of one provider: "Tripo · 中国区"
    const regionName = new Map<string, string>()
    for (const catalog of catalogs?.model3d ?? []) {
      for (const region of catalog.regions) if (isHttp(region.baseUrl)) regionName.set(`${catalog.id}|${region.baseUrl}`, `${text(catalog.label)} · ${text(region.label)}`)
    }
    const nameOf = (status: (typeof statuses)[number], url: string): string =>
      (status.ref.family === 'model3d' ? regionName.get(`${status.ref.id}|${url}`) : undefined) ?? text(status.label)

    for (const status of statuses) if (status.configured && isHttp(status.baseUrl)) add(status.baseUrl, nameOf(status, status.baseUrl))
    if (names.size > 0) return { targets: names, fallback: false }
    const addRegions = (catalog: NonNullable<typeof catalogs>['model3d'][number]): void => {
      for (const region of catalog.regions) if (isHttp(region.baseUrl)) add(region.baseUrl, `${text(catalog.label)} · ${text(region.label)}`)
    }
    for (const status of statuses) {
      if (status.ref.family !== 'model3d') continue
      if (isHttp(status.baseUrl)) add(status.baseUrl, nameOf(status, status.baseUrl))
      const catalog = catalogs?.model3d.find((c) => c.id === status.ref.id)
      if (catalog !== undefined) addRegions(catalog)
    }
    for (const catalog of catalogs?.model3d ?? []) addRegions(catalog)
    return { targets: names, fallback: true }
  }, [statuses, catalogs, locale])

  const urls = [...new Set([...targets.keys(), ...(run?.results.map((r) => r.url) ?? [])])]
  const stale = run !== null && run.proxy !== proxyKey
  // a PAC script that cannot be loaded fails every address, its error is shown once
  const pacFailure = run?.results.find((r) => !r.ok && isPacUnavailable(r.error))?.error ?? null

  return (
    <Group
      title={t('network.probe.title')}
      description={t('network.probe.description')}
      actions={
        <Button variant="primary" size="sm" leadingIcon={<PlugZap aria-hidden />} loading={probe.loading} onClick={() => void probe.run()}>
          {run === null ? t('network.probe.run') : t('network.probe.rerun')}
        </Button>
      }
    >
      {urls.length === 0 ? (
        <Row>
          <Note>{probe.loading ? t('network.probe.testing') : t('network.probe.idle')}</Note>
          {probe.error !== null && <ErrorCallout compact error={probe.error} title={t('network.probe.failed')} onRetry={() => void probe.run()} className="mt-2" />}
        </Row>
      ) : (
        <>
          {pacFailure !== null && !probe.loading && (
            <Row>
              <Callout compact tone="warning" role="status">
                <p data-selectable>{describeError(pacFailure, locale).message}</p>
              </Callout>
            </Row>
          )}
          <div role="table" aria-label={t('network.probe.title')}>
            <div role="row" className={cn(PROBE_COLUMNS, 'border-b border-line px-4 py-2 text-xs text-subtle')}>
              <span role="columnheader">{t('network.probe.column.service')}</span>
              <span role="columnheader">{t('network.probe.column.route')}</span>
              <span role="columnheader">{t('network.probe.column.result')}</span>
              <span role="columnheader" className="text-right">
                {t('network.probe.column.latency')}
              </span>
            </div>
            {urls.map((url) => {
              const result = run?.results.find((r) => r.url === url)
              const names = targets.get(url) ?? []
              const state = probe.loading ? 'pending' : result === undefined ? 'idle' : result.ok ? 'ok' : 'failed'
              const failure = result !== undefined && !result.ok && result.error !== null ? describeError(result.error, locale) : null
              const notSent = result !== undefined && !result.ok && isPacUnavailable(result.error)
              // Chromium's error name (ERR_…)
              const code = notSent ? null : detailText(result?.error ?? null, 'code')
              const route = result !== undefined ? routeKind(result.resolvedProxy) : 'unknown'
              return (
                <div key={url} role="row" className={cn(PROBE_COLUMNS, 'items-start border-b border-line px-4 py-2.5 last:border-b-0')}>
                  <div role="cell" className="flex min-w-0 flex-col">
                    <span className="text-base break-words text-fg">{names.length > 0 ? f.list(names) : url}</span>
                    <span data-selectable className="font-mono text-xs break-all text-subtle">
                      {url}
                    </span>
                  </div>
                  <div role="cell" className="min-w-0 pt-0.5">
                    {state === 'ok' || state === 'failed' ? (
                      route === 'direct' ? (
                        <Badge tone="neutral">{t('network.probe.direct')}</Badge>
                      ) : route === 'pac' ? (
                        // "PAC <address>": the script did not load
                        <span className="text-sm text-warning" title={result?.resolvedProxy}>
                          {t('network.probe.pacRoute')}
                        </span>
                      ) : route === 'unknown' ? (
                        <span className="text-sm text-subtle">{t('network.probe.unresolved')}</span>
                      ) : (
                        <span data-selectable className="block font-mono text-sm break-words text-accent-text">
                          {result?.resolvedProxy}
                        </span>
                      )
                    ) : (
                      <span className="text-sm text-subtle">—</span>
                    )}
                  </div>
                  <div role="cell" className="flex min-w-0 flex-col gap-0.5 pt-0.5">
                    {state === 'pending' && (
                      <span className="flex items-center gap-1.5 text-sm text-muted">
                        <Spinner size="xs" />
                        {t('network.probe.testing')}
                      </span>
                    )}
                    {state === 'idle' && <span className="text-sm text-subtle">{t('network.probe.idle')}</span>}
                    {state === 'ok' && (
                      <StatusDot tone="success">
                        <span className="text-fg">{t('network.probe.reachable')}</span>
                        {result?.httpStatus !== null && result?.httpStatus !== undefined && <span className="text-subtle tabular-nums">{t('network.probe.httpStatus', { status: result.httpStatus })}</span>}
                      </StatusDot>
                    )}
                    {state === 'failed' && (
                      <>
                        <StatusDot tone="danger">
                          <span className="text-fg">{notSent ? t('network.probe.notSent') : (failure?.title ?? t('network.probe.unreachable'))}</span>
                        </StatusDot>
                        {failure !== null && !notSent && (
                          <span data-selectable className="text-sm break-words text-muted" title={failure.detail ?? undefined}>
                            {failure.message}
                          </span>
                        )}
                        {code !== null && (
                          <span data-selectable className="font-mono text-xs break-all text-subtle">
                            {code}
                          </span>
                        )}
                      </>
                    )}
                  </div>
                  <div role="cell" className={cn('pt-0.5 text-right text-sm tabular-nums', state === 'ok' ? 'text-fg' : 'text-subtle')}>
                    {(state === 'ok' || state === 'failed') && result?.ms !== null && result?.ms !== undefined ? t('network.probe.ms', { ms: f.number(Math.round(result.ms)) }) : '—'}
                  </div>
                </div>
              )
            })}
            {probe.error !== null && (
              <Row>
                <ErrorCallout compact error={probe.error} title={t('network.probe.failed')} onRetry={() => void probe.run()} />
              </Row>
            )}
            {(fallback || (run !== null && !probe.loading)) && (
              <Row className="flex flex-col gap-0.5 py-2">
                {run !== null && !probe.loading && (
                  <Note className={cn(stale && 'text-warning')}>
                    {stale ? t('network.probe.stale') : t('network.probe.testedAt', { time: f.relativeTime(run.at, now) })}
                  </Note>
                )}
                {fallback && <Note>{t('network.probe.fallback')}</Note>}
                {run !== null && !probe.loading && <Note>{t('network.probe.statusNote')}</Note>}
              </Row>
            )}
          </div>
        </>
      )}
    </Group>
  )
}

export function NetworkScreen() {
  const { t } = useTranslation('settings')
  const proxy = useSetting((s) => s.proxy)
  const storedKey = JSON.stringify(proxy)
  const [selected, setSelected] = useState<Mode>(proxy.mode)
  const [manual, setManual] = useState<ManualDraft>(() => manualOf(proxy) ?? EMPTY_MANUAL)
  const [pac, setPac] = useState(proxy.mode === 'pac' ? proxy.url : '')
  const [touched, setTouched] = useState({ host: false, pac: false })
  const [portRefused, setPortRefused] = useState<number | null>(null)
  const sent = useRef<Sent | null>(null)
  const latest = useRef(proxy)
  latest.current = proxy
  const password = useSecretStatus('proxy.password')
  const passwordStored = password?.present ?? false

  /** What the user changed after `since` stays. */
  const show = (stored: ProxySettings, since: Sent | null): void => {
    setSelected((mode) => (since === null || mode === since.mode ? stored.mode : mode))
    const fields = manualOf(stored)
    if (fields !== null) setManual((draft) => (since === null || draft === since.manual ? fields : draft))
    if (stored.mode === 'pac') setPac((url) => (since === null || url === since.pac ? stored.url : url))
  }

  useEffect(() => {
    const last = sent.current
    if (last?.key === storedKey) show(proxy, last)
    // else an earlier save was answered while a newer one runs
    else if (last === null || last.answered) show(proxy, null)
  }, [storedKey])

  const commit = (next: ProxySettings, draft: ManualDraft = manual): void => {
    const key = JSON.stringify(next)
    // main's confirmation box takes the focus, so Enter is followed by a blur with the same proposal
    const last = sent.current
    if (key === (last === null || last.answered ? storedKey : last.key)) return
    const mine: Sent = { key, mode: next.mode, manual: draft, pac, answered: false }
    sent.current = mine
    void saveSettings({ proxy: next }).then((saved) => {
      mine.answered = true
      if (!saved && sent.current === mine) show(latest.current, mine)
    })
  }

  const applyManual = (draft: ManualDraft): void => {
    if (hostProblem(draft.host) === null) commit(manualProxy(draft), draft)
  }
  const applyPac = (url: string): void => {
    if (pacProblem(url) === null) commit({ mode: 'pac', url: url.trim() })
  }

  const choose = (mode: Mode): void => {
    setSelected(mode)
    if (mode === 'system' || mode === 'direct') commit({ mode })
    else if (mode === 'manual') applyManual(manual)
    else applyPac(pac)
  }

  const editManual = (patch: Partial<ManualDraft>, apply: boolean): void => {
    const next = { ...manual, ...patch }
    setManual(next)
    if (apply) applyManual(next)
  }

  /** Splits a pasted "127.0.0.1:7890" into host and port. */
  const commitHost = (): void => {
    setTouched((state) => ({ ...state, host: true }))
    const parts = splitProxyAddress(manual.host)
    const next = parts === null ? manual : { ...manual, ...parts }
    if (parts !== null) setManual(next)
    applyManual(next)
  }

  const commitPac = (): void => {
    setTouched((state) => ({ ...state, pac: true }))
    applyPac(pac)
  }

  const storedManual = manualOf(proxy) ?? EMPTY_MANUAL
  const storedPac = proxy.mode === 'pac' ? proxy.url : ''

  /** Enter saves, Escape puts the stored text back. */
  const onKeys = (save: () => void, changed: boolean, restore: () => void) => (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Enter') save()
    else if (event.key === 'Escape' && changed) {
      event.preventDefault()
      restore()
    }
  }
  const onManualKeys = (field: 'host' | 'username' | 'bypass', save: () => void) =>
    onKeys(save, manual[field] !== storedManual[field], () => editManual({ [field]: storedManual[field] }, false))

  const hostIssue = hostProblem(manual.host)
  const pacIssue = pacProblem(pac)
  const pending = selected !== proxy.mode
  const hasUser = manual.username.trim() !== ''

  return (
    <div>
      <ScreenHeader title={t('network.title')} description={t('network.description')} />

      <section className="mb-6">
        <RadioCards<Mode>
          aria-label={t('network.mode.label')}
          columns={2}
          value={selected}
          options={MODES.map((mode) => ({
            value: mode,
            title: t(`network.mode.${mode}.title`),
            description: t(`network.mode.${mode}.description`),
            badge:
              mode === 'system' ? (
                <Badge size="sm" tone="neutral">
                  {t('network.mode.system.badge')}
                </Badge>
              ) : undefined
          }))}
          onValueChange={choose}
        />
        <p className={cn('mt-2 px-0.5 text-sm', pending ? 'text-warning' : 'text-subtle')} role="status">
          {pending ? t('network.pending', { mode: t(`network.mode.${proxy.mode}.title`) }) : t('network.applied', { mode: t(`network.mode.${proxy.mode}.title`) })}
        </p>
      </section>

      {selected === 'manual' && (
        <Group title={t('network.manual.title')}>
          <Row>
            <Field layout="horizontal" labelWidth={LABEL_WIDTH} label={t('network.manual.scheme')}>
              <SegmentedControl<ManualDraft['scheme']>
                value={manual.scheme}
                options={[
                  { value: 'http', label: 'HTTP' },
                  { value: 'socks5', label: 'SOCKS5' }
                ]}
                onValueChange={(scheme) => editManual({ scheme }, true)}
              />
            </Field>
          </Row>
          <Row>
            <div className="grid grid-cols-[minmax(0,1fr)_168px] items-start gap-4">
              <Field
                layout="horizontal"
                labelWidth={LABEL_WIDTH}
                label={t('network.manual.host')}
                hint={t('network.manual.hostHint')}
                error={touched.host && hostIssue !== null ? t(hostIssue === 'required' ? 'network.manual.hostRequired' : 'network.manual.hostInvalid') : undefined}
              >
                <Input
                  value={manual.host}
                  placeholder={t('network.manual.hostPlaceholder')}
                  inputClassName={MONO_INPUT}
                  onChange={(event) => editManual({ host: event.target.value }, false)}
                  onBlur={commitHost}
                  onKeyDown={onManualKeys('host', commitHost)}
                />
              </Field>
              <Field layout="horizontal" labelWidth={40} label={t('network.manual.port')}>
                <NumberField
                  value={manual.port}
                  min={PROXY_PORT_MIN}
                  max={PROXY_PORT_MAX}
                  clamp={false}
                  hideStepper
                  invalid={portRefused !== null || undefined}
                  format={(value) => String(value)}
                  onOutOfRange={setPortRefused}
                  onInput={() => setPortRefused(null)}
                  onValueChange={(port) => {
                    setPortRefused(null)
                    if (port !== null) editManual({ port }, true)
                  }}
                />
              </Field>
            </div>
            {portRefused !== null && (
              <p role="alert" className="mt-1.5 text-sm text-danger" style={{ paddingLeft: LABEL_WIDTH + 12 }}>
                {t('network.manual.portRange', { typed: String(portRefused), min: PROXY_PORT_MIN, max: PROXY_PORT_MAX, port: String(manual.port) })}
              </p>
            )}
          </Row>
          <Row>
            <Field layout="horizontal" labelWidth={LABEL_WIDTH} label={t('network.manual.username')}>
              <Input
                value={manual.username}
                className="max-w-90"
                autoComplete="off"
                onChange={(event) => editManual({ username: event.target.value }, false)}
                onBlur={() => applyManual(manual)}
                onKeyDown={onManualKeys('username', () => applyManual(manual))}
              />
            </Field>
          </Row>
          {hasUser || passwordStored ? (
            <FormRow
              label={t('network.manual.password')}
              hint={
                hasUser ? (
                  t('network.manual.passwordHint')
                ) : (
                  <span className="text-warning">{t('network.manual.passwordUnused')}</span>
                )
              }
            >
              <SecretControl slot="proxy.password" kind="password" label={t('network.manual.passwordLabel')} placeholder={t('network.manual.passwordPlaceholder')} className="max-w-[520px]" />
            </FormRow>
          ) : (
            <FormRow label={t('network.manual.password')}>
              <span className="flex min-h-8 items-center text-base text-subtle">{t('network.manual.passwordNeedsUser')}</span>
            </FormRow>
          )}
          <Row>
            <Field layout="horizontal" labelWidth={LABEL_WIDTH} label={t('network.manual.bypass')} hint={t('network.manual.bypassHint')}>
              <Input
                value={manual.bypass}
                placeholder={t('network.manual.bypassPlaceholder')}
                inputClassName={MONO_INPUT}
                onChange={(event) => editManual({ bypass: event.target.value }, false)}
                onBlur={() => applyManual(manual)}
                onKeyDown={onManualKeys('bypass', () => applyManual(manual))}
              />
            </Field>
          </Row>
        </Group>
      )}

      {selected === 'pac' && (
        <Group title={t('network.pac.title')}>
          <Row>
            <Field
              layout="horizontal"
              labelWidth={LABEL_WIDTH}
              label={t('network.pac.url')}
              error={touched.pac && pacIssue !== null ? t(pacIssue === 'required' ? 'network.pac.required' : 'network.pac.invalid') : undefined}
            >
              <Input
                value={pac}
                placeholder={t('network.pac.placeholder')}
                inputClassName={MONO_INPUT}
                onChange={(event) => setPac(event.target.value)}
                onBlur={commitPac}
                onKeyDown={onKeys(commitPac, pac !== storedPac, () => setPac(storedPac))}
              />
            </Field>
          </Row>
        </Group>
      )}

      {selected !== 'manual' && passwordStored && (
        // password left over from an earlier manual proxy
        <Group title={t('network.leftover.title')}>
          <FormRow label={t('network.leftover.label')} hint={t('network.leftover.hint', { mode: t(`network.mode.${selected}.title`) })}>
            <SecretControl slot="proxy.password" kind="password" label={t('network.manual.passwordLabel')} placeholder={t('network.manual.passwordPlaceholder')} className="max-w-[520px]" />
          </FormRow>
        </Group>
      )}

      <PlainHttpHosts />

      <ConnectionTest proxyKey={`${storedKey}|${password?.updatedAt ?? ''}`} />
    </div>
  )
}

function PlainHttpHosts() {
  const { t } = useTranslation('settings')
  const hosts = useSetting((settings) => settings.network.plainHttpHosts)
  if (hosts.length === 0) return null
  return (
    <Group title={t('network.plainHosts.title')} description={t('network.plainHosts.hint')}>
      {hosts.map((host) => (
        <Row key={host} className="flex items-center gap-3">
          <span className="min-w-0 flex-1 truncate font-mono text-sm text-fg">{host}</span>
          <Button
            size="sm"
            variant="ghost"
            aria-label={t('network.plainHosts.removeLabel', { host })}
            onClick={() => void saveSettings({ network: { plainHttpHosts: hosts.filter((other) => other !== host) } })}
          >
            {t('network.plainHosts.remove')}
          </Button>
        </Row>
      ))}
    </Group>
  )
}
