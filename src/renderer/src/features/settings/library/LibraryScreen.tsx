// 资产库: library folder and moving it (`library:relocate`). The folder holds files only; names, tags and versions are
// in the database, so switching to a copied folder lists no assets.

import { useRef, useState } from 'react'
import { FolderInput } from 'lucide-react'
import { detailsOf } from '@shared/common'
import type { AppError } from '@shared/common'
import { ConfirmDialog } from '@/features/common'
import { describeError, useFormat, useLocale, useTranslation } from '@/i18n'
import { useAsync, useInvokeAction } from '@/hooks'
import { invoke } from '@/ipc/client'
import { asAppError } from '@/lib/errors'
import { presentError } from '@/lib/present-error'
import { useSettingsSection } from '@/lib/paths'
import { openQueue, useLibraryFacets, useSetting } from '@/stores'
import { Button, Callout, Field, Input, Progress, RadioCards, Skeleton, toast } from '@/ui'
import { FormRow, Group, LABEL_WIDTH, MONO_INPUT, Note, Row, ScreenHeader } from '../components/layout'
import { PathLine, returnFocusTo } from '../components/misc'
import { samePath } from '../lib/paths'
import { StorageOverview } from './StorageOverview'

type RelocateMode = 'move' | 'switch'

/** `D:\…` or `\\server\share\…` */
function isAbsoluteWindowsPath(path: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(path) || /^\\\\[^\\/]+[\\/][^\\/]+/.test(path)
}

/** Characters Windows file names may not contain, without the drive colon. */
function forbiddenPathChars(path: string): string[] {
  const rest = /^[A-Za-z]:/.test(path) ? path.slice(2) : path
  return [...new Set([...rest].filter((ch) => '<>:"|?*'.includes(ch)))]
}

function isJobsRunning(error: AppError): boolean {
  return detailsOf(error)['reason'] === 'jobs_running'
}

function isMissingLocation(error: AppError): boolean {
  return error.kind === 'io' && detailsOf(error)['code'] === 'ENOENT'
}

export function LibraryScreen() {
  const { t } = useTranslation('settings')
  const f = useFormat()
  const locale = useLocale()
  const root = useSetting((s) => s.libraryRoot)
  // a moved portable edition may still point at its old folder
  const keptAs = useSetting((s) => s.libraryLocation)
  const question = useAsync(() => invoke('library:location'), [root, keptAs])
  const { facets, error: facetsError } = useLibraryFacets()
  const [, setSection] = useSettingsSection()
  const keep = useInvokeAction('library:keepLocation', { onError: (error) => presentError(error, { title: t('library.location.keepFailed') }) })

  const [path, setPath] = useState('')
  const [touched, setTouched] = useState(false)
  const [mode, setMode] = useState<RelocateMode>('move')
  const [browsing, setBrowsing] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [request, setRequest] = useState<{ path: string; mode: RelocateMode }>({ path: '', mode: 'move' })
  const [running, setRunning] = useState(false)
  const [failure, setFailure] = useState<AppError | null>(null)
  const [done, setDone] = useState<{ mode: RelocateMode; path: string } | null>(null)
  const pathField = useRef<HTMLInputElement>(null)
  const submitButton = useRef<HTMLButtonElement>(null)
  const leftForQueue = useRef(false)

  // Explorer's "Copy as path" adds double quotes
  const target = path.trim().replace(/^"(.*)"$/, '$1').trim()
  const badChars = forbiddenPathChars(target)
  const problem = target === '' ? null : !isAbsoluteWindowsPath(target) ? 'relative' : badChars.length > 0 ? 'chars' : samePath(target, root) ? 'same' : null
  const ready = target !== '' && problem === null
  const empty = facets !== null && facets.total === 0 && facets.trashed === 0

  const ask = (): void => {
    setTouched(true)
    if (!ready) return
    setFailure(null)
    setRequest({ path: target, mode })
    setConfirming(true)
  }

  const browse = async (): Promise<void> => {
    setBrowsing(true)
    try {
      const picked = await invoke('app:pickFolder', { title: t('library.change.browseTitle'), defaultPath: null })
      if (picked.path !== null) {
        setPath(picked.path)
        setTouched(true)
      }
    } catch (thrown) {
      presentError(thrown, { title: t('library.change.browseFailed') })
    } finally {
      setBrowsing(false)
    }
  }

  const relocate = async (): Promise<void> => {
    setRunning(true)
    setFailure(null)
    try {
      await invoke('library:relocate', request)
      setDone(request)
      setPath('')
      setTouched(false)
      if (!(request.mode === 'switch' && empty)) toast.success(t(`library.change.done.${request.mode}`))
    } catch (thrown) {
      const error = asAppError(thrown)
      if (error.kind !== 'cancelled') setFailure(error)
      throw thrown
    } finally {
      setRunning(false)
    }
  }

  const failureText = failure !== null ? describeError(failure, locale) : { title: '', message: '', detail: null }

  const askSwitchTo = (target: string): void => {
    setPath(target)
    setMode('switch')
    setTouched(true)
    setFailure(null)
    setRequest({ path: target, mode: 'switch' })
    setConfirming(true)
  }
  const asked = question.data ?? null

  const stats: string[] = []
  if (facets !== null) {
    stats.push(t('library.current.assets', { count: facets.total }))
    stats.push(t('library.current.size', { bytes: f.bytes(facets.bytes) }))
    if (facets.trashed > 0) stats.push(t('library.current.trashed', { count: facets.trashed }))
  }

  return (
    <div>
      <ScreenHeader title={t('library.title')} description={t('library.description')} />

      <Group title={t('library.current.title')}>
        <Row className="flex flex-col gap-2">
          <PathLine path={root} revealPath={root} revealLabel={t('library.current.reveal')} />
          {facets !== null ? (
            <Note>{stats.join(' · ')}</Note>
          ) : facetsError !== null ? (
            <Note className="text-warning">{t('library.current.statsFailed')}</Note>
          ) : (
            <Skeleton className="h-3.5 w-48" />
          )}
        </Row>
        <Row className="flex items-start gap-3">
          <p className="min-w-0 flex-1 text-sm text-muted">{t('library.records.body')}</p>
          <Button size="sm" variant="ghost" className="shrink-0" onClick={() => setSection('about')}>
            {t('library.records.open')}
          </Button>
        </Row>
      </Group>

      {asked !== null && (
        <Callout
          tone="warning"
          className="mb-6"
          title={t('library.location.title')}
          action={
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="primary" onClick={() => askSwitchTo(asked.home.path)}>
                {t('library.location.switch')}
              </Button>
              <Button size="sm" variant="outline" loading={keep.loading} onClick={() => void keep.run(undefined)}>
                {t('library.location.keep')}
              </Button>
            </div>
          }
        >
          <div className="flex flex-col gap-1 text-sm">
            <p data-selectable className="break-all">
              {t(asked.current.reachable ? 'library.location.current' : 'library.location.currentUnreachable', { path: asked.current.path })}
            </p>
            <p data-selectable className="break-all">
              {t('library.location.home', { path: asked.home.path })}
            </p>
            <p>
              {t('library.location.counts', { total: asked.total, both: asked.both, onlyCurrent: asked.onlyCurrent, onlyHome: asked.onlyHome, missing: asked.missing })}
            </p>
            {asked.differing > 0 && <p>{t('library.location.differing', { count: asked.differing })}</p>}
            {asked.current.foreignAssets + asked.home.foreignAssets > 0 && (
              <p>{t('library.location.foreign', { current: asked.current.foreignAssets, home: asked.home.foreignAssets })}</p>
            )}
            <p className="text-muted">{t('library.location.hint')}</p>
          </div>
        </Callout>
      )}

      <StorageOverview />

      {done !== null &&
        (done.mode === 'switch' && empty ? (
          <Callout
            tone="warning"
            className="mb-6"
            title={t('library.change.done.switchEmpty.title')}
            onDismiss={() => setDone(null)}
            action={
              <Button size="sm" variant="outline" onClick={() => setSection('about')}>
                {t('library.records.open')}
              </Button>
            }
          >
            <p>{t('library.change.done.switchEmpty.body')}</p>
            <p data-selectable className="mt-1 font-mono text-sm break-all">
              {done.path}
            </p>
          </Callout>
        ) : (
          <Callout tone="success" className="mb-6" title={t(`library.change.done.${done.mode}`)} onDismiss={() => setDone(null)}>
            <span data-selectable className="font-mono text-sm break-all">
              {done.path}
            </span>
          </Callout>
        ))}

      <Group title={t('library.change.title')} description={t('library.change.description')}>
        <Row>
          <Field
            layout="horizontal"
            labelWidth={LABEL_WIDTH}
            label={t('library.change.path')}
            error={touched && problem !== null ? t(`library.change.invalid.${problem}`, { chars: badChars.join(' ') }) : undefined}
            extra={
              <Button variant="secondary" leadingIcon={<FolderInput aria-hidden />} loading={browsing} onClick={() => void browse()}>
                {t('library.change.browse')}
              </Button>
            }
          >
            <Input
              ref={pathField}
              value={path}
              placeholder={t('library.change.pathPlaceholder')}
              inputClassName={MONO_INPUT}
              onChange={(event) => {
                setPath(event.target.value)
                setDone(null)
              }}
              onBlur={() => setTouched(true)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
                event.preventDefault()
                ask()
              }}
            />
          </Field>
        </Row>
        <FormRow label={t('library.change.mode.label')} hint={t('library.change.mode.hint')}>
          <RadioCards<RelocateMode>
            aria-label={t('library.change.mode.label')}
            columns={2}
            size="sm"
            value={mode}
            options={[
              { value: 'move', title: t('library.change.mode.move.title'), description: t('library.change.mode.move.description') },
              { value: 'switch', title: t('library.change.mode.switch.title'), description: t('library.change.mode.switch.description') }
            ]}
            onValueChange={setMode}
          />
        </FormRow>
        <Row className="flex justify-end">
          <Button ref={submitButton} variant="primary" disabled={!ready} onClick={ask}>
            {t('library.change.submit')}
          </Button>
        </Row>
      </Group>

      <ConfirmDialog
        open={confirming}
        onOpenChange={(open) => {
          setConfirming(open)
          if (!open) setFailure(null)
        }}
        size="lg"
        title={request.mode === 'move' ? t('library.change.confirm.moveTitle') : t('library.change.confirm.switchTitle')}
        confirmLabel={request.mode === 'move' ? t('library.change.confirm.moveConfirm') : t('library.change.confirm.switchConfirm')}
        onConfirm={relocate}
        onCloseAutoFocus={(event) => {
          if (leftForQueue.current) leftForQueue.current = false
          else returnFocusTo(submitButton, pathField)(event)
        }}
      >
        <div className="flex flex-col gap-3">
          <dl className="flex flex-col gap-2 text-sm">
            <div>
              <dt className="text-xs text-subtle">{t('library.change.confirm.from')}</dt>
              <dd data-selectable className="font-mono break-all text-muted">
                {root}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-subtle">{t('library.change.confirm.to')}</dt>
              <dd data-selectable className="font-mono break-all text-fg">
                {request.path}
              </dd>
            </div>
          </dl>
          {running ? (
            <Progress variant="indeterminate" label={t(`library.change.running.${request.mode}`)} />
          ) : failure !== null ? (
            <Callout
              compact
              tone="danger"
              title={t(`library.change.failed.${request.mode}`)}
              action={
                isJobsRunning(failure) ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      leftForQueue.current = true
                      setConfirming(false)
                      setFailure(null)
                      openQueue()
                    }}
                  >
                    {t('library.change.openQueue')}
                  </Button>
                ) : undefined
              }
            >
              <p data-selectable>{failure.kind === 'validation' ? failureText.message : `${failureText.title} · ${failureText.message}`}</p>
              {isMissingLocation(failure) && <p className="mt-0.5">{t('library.change.failed.missingLocation')}</p>}
            </Callout>
          ) : (
            <>
              <p className="text-sm text-muted">{request.mode === 'move' ? t('library.change.confirm.moveNote') : t('library.change.confirm.switchNote')}</p>
              {request.mode === 'switch' && empty && (
                <Callout compact tone="warning" title={t('library.change.confirm.emptyTitle')}>
                  {t('library.change.confirm.emptyBody')}
                </Callout>
              )}
            </>
          )}
        </div>
      </ConfirmDialog>
    </div>
  )
}
