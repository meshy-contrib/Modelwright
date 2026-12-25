// API key fields. Keys are write-only: main returns a SecretStatus (last four characters, date, last test).

import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Eye, EyeOff, KeyRound, Pencil, PlugZap, Trash } from 'lucide-react'
import { useNavigate } from 'react-router'
import type { AppError } from '@shared/common'
import { SECRET_MAX_LENGTH, SECRET_SLOTS } from '@shared/domain/settings'
import type { KeySlot, SecretSlot, SecretStatus, SecretTestResult } from '@shared/domain/settings'
import { ConfirmDialog, ErrorCallout } from '@/features/common'
import { useNow } from '@/hooks'
import { useFormat, useLocale, useText, useTranslation } from '@/i18n'
import { asAppError } from '@/lib/errors'
import { settingsPath } from '@/lib/paths'
import { presentError } from '@/lib/present-error'
import { useSecretStatus, useSecretsStore } from '@/stores'
import { Button, Callout, IconButton, Input, StatusDot, cn, toast } from '@/ui'
import { MONO_INPUT } from './layout'
import { returnFocusTo } from './misc'
import { useLeaveDirty } from '@/features/shell/leaveGuard'

export function useSlotLabel(): (slot: SecretSlot) => string {
  const text = useText()
  return (slot) => text(SECRET_SLOTS.find((row) => row.slot === slot)?.label)
}

// key test

export interface SecretTest {
  slot: KeySlot
  run: () => void
  loading: boolean
  result: SecretTestResult | null
  error: AppError | null
}

/** A changed key or `about` (address, model) drops the result. `onDone` runs after every finished test. */
export function useSecretTest(slot: KeySlot, onDone?: (result: SecretTestResult) => void, about?: string): SecretTest {
  const [loading, setLoading] = useState(false)
  const [result, setResult] = useState<SecretTestResult | null>(null)
  const [error, setError] = useState<AppError | null>(null)
  const call = useRef(0)
  const done = useRef(onDone)
  done.current = onDone
  const updatedAt = useSecretStatus(slot)?.updatedAt ?? null

  useEffect(() => {
    call.current++
    setLoading(false)
    setResult(null)
    setError(null)
  }, [slot, updatedAt, about])
  useEffect(
    () => () => {
      call.current++
    },
    []
  )

  const run = (): void => {
    const mine = ++call.current
    setLoading(true)
    setError(null)
    useSecretsStore
      .getState()
      .testSecret(slot)
      .then(
        (outcome) => {
          if (mine !== call.current) return
          setLoading(false)
          setResult(outcome)
          done.current?.(outcome)
        },
        (thrown: unknown) => {
          if (mine !== call.current) return
          setLoading(false)
          setResult(null)
          setError(asAppError(thrown))
        }
      )
  }

  return { slot, run, loading, result, error }
}

export interface TestButtonProps {
  test: SecretTest
  label?: string
  size?: 'sm' | 'md'
}

export function TestButton({ test, label, size = 'sm' }: TestButtonProps) {
  const { t } = useTranslation('settings')
  return (
    <Button size={size} variant="outline" leadingIcon={<PlugZap aria-hidden />} loading={test.loading} onClick={test.run}>
      {label ?? t('test.run')}
    </Button>
  )
}

export interface TestOutcomeProps {
  test: SecretTest
  /** `cn` → 中国区 */
  regionLabel?: (region: string) => string
}

export function TestOutcome({ test, regionLabel }: TestOutcomeProps) {
  const { t } = useTranslation('settings')
  const text = useText()
  const f = useFormat()
  const navigate = useNavigate()
  const status = useSecretStatus(test.slot)
  const now = useNow(30_000, status?.lastTestedAt !== null && status?.lastTestedAt !== undefined)

  if (test.error !== null) {
    return <ErrorCallout compact error={test.error} title={t('test.failedToRun')} onRetry={test.run} />
  }

  const result = test.result
  if (result !== null) {
    const outcome = result.ok ? 'ok' : (result.failure ?? 'other')
    const tone = outcome === 'ok' ? 'success' : outcome === 'auth' ? 'danger' : 'warning'
    const title =
      outcome === 'ok' ? t('test.ok') : outcome === 'auth' ? t('test.auth') : outcome === 'network' ? t('test.network') : outcome === 'insufficient_credits' ? t('test.insufficientCredits') : t('test.other')
    const facts: string[] = []
    if (result.region !== null) facts.push(t('test.region', { region: regionLabel?.(result.region) ?? result.region }))
    if (result.balance !== null) {
      const { available, frozen, unit } = result.balance
      facts.push(t('test.balance', { amount: f.credits(available, unit) }))
      if (frozen !== null && frozen > 0) facts.push(t('test.frozen', { amount: f.credits(frozen, unit) }))
    }
    if (result.latencyMs !== null) facts.push(t('test.latency', { ms: f.number(Math.round(result.latencyMs)) }))
    return (
      <Callout
        compact
        tone={tone}
        role="status"
        title={title}
        action={
          outcome === 'network' ? (
            <Button size="sm" variant="outline" onClick={() => void navigate(settingsPath('network'))}>
              {t('test.openNetwork')}
            </Button>
          ) : undefined
        }
      >
        <p data-selectable>{text(result.message)}</p>
        {outcome === 'network' && <p className="mt-0.5">{t('test.networkHint')}</p>}
        {facts.length > 0 && <p className="mt-0.5 text-subtle tabular-nums">{facts.join(' · ')}</p>}
      </Callout>
    )
  }

  if (status === undefined || !status.present || status.valid === null) return null
  return (
    <StatusDot tone={status.valid ? 'success' : 'danger'}>
      {status.valid ? t('test.lastOk') : t('test.lastFailed')}
      {status.lastTestedAt !== null && <span className="text-subtle">{f.relativeTime(status.lastTestedAt, now)}</span>}
    </StatusDot>
  )
}

// key field

export interface SecretControlProps {
  slot: SecretSlot
  /** Name inside a sentence. Default: the label of the slot. */
  label?: string
  /** Expected beginning ("tsk_"), used for a hint. */
  keyPrefix?: string | null
  /** Region stored with the key; null = main detects it. */
  region?: string | null
  onChanged?: () => void
  actions?: ReactNode
  emptyActions?: ReactNode
  placeholder?: string
  kind?: 'key' | 'password'
  className?: string
}

export function SecretControl({ slot, label, keyPrefix = null, region = null, onChanged, actions, emptyActions, placeholder, kind = 'key', className }: SecretControlProps) {
  const { t } = useTranslation('settings')
  const f = useFormat()
  const slotLabel = useSlotLabel()
  const locale = useLocale()
  const name = label ?? slotLabel(slot)
  // space between Chinese and a Latin name: "删除 Tripo API 密钥？", "删除代理密码？"
  const nameInSentence = locale !== 'en' && /^[A-Za-z0-9]/.test(name) ? ` ${name}` : name
  const status: SecretStatus | undefined = useSecretStatus(slot)
  const present = status?.present ?? false
  const [replacing, setReplacing] = useState(false)
  const [draft, setDraft] = useState('')
  const [visible, setVisible] = useState(false)
  const [saving, setSaving] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const now = useNow(30_000, present)
  const input = useRef<HTMLInputElement>(null)
  const editing = !present || replacing
  const { t: tShell } = useTranslation('shell')
  const value = kind === 'password' ? draft : draft.trim()
  useLeaveDirty(`secret:${slot}`, editing && value !== '', {
    title: tShell('leave.title'),
    description: tShell('leave.body', { what: tShell('leave.secret') }),
    confirmLabel: tShell('leave.confirm'),
    cancelLabel: tShell('leave.keep')
  })
  const mismatch = keyPrefix !== null && keyPrefix !== '' && value !== '' && !value.startsWith(keyPrefix)
  const tooLong = value.length > SECRET_MAX_LENGTH
  const buttons = useRef<HTMLSpanElement>(null)
  const replaceButton = useRef<HTMLButtonElement>(null)
  const deleteButton = useRef<HTMLButtonElement>(null)

  const close = (): void => {
    setReplacing(false)
    setDraft('')
    setVisible(false)
  }

  const cancelReplace = (): void => {
    close()
    requestAnimationFrame(() => replaceButton.current?.focus())
  }

  const save = async (): Promise<void> => {
    if (value === '' || tooLong || saving) return
    setSaving(true)
    try {
      await useSecretsStore.getState().setSecret(slot, value, region)
      close()
      requestAnimationFrame(() => buttons.current?.querySelector('button')?.focus())
      toast.success(t('secret.saved', { label: slotLabel(slot) }))
      onChanged?.()
    } catch (thrown) {
      presentError(thrown, { title: t('secret.saveFailed', { label: name }) })
    } finally {
      setSaving(false)
    }
  }

  const remove = async (): Promise<void> => {
    try {
      await useSecretsStore.getState().deleteSecret(slot)
      // the input has to exist when the dialog returns the focus
      await useSecretsStore.getState().load()
      close()
      toast.success(t('secret.deleted', { label: slotLabel(slot) }))
      onChanged?.()
    } catch (thrown) {
      presentError(thrown, { title: t('secret.deleteFailed', { label: name }) })
      throw thrown
    }
  }

  return (
    <div className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      {editing ? (
        <div className="flex min-w-0 items-center gap-2">
          <Input
            ref={input}
            type={visible ? 'text' : 'password'}
            value={draft}
            aria-label={name}
            placeholder={placeholder ?? (keyPrefix !== null && keyPrefix !== '' ? t('secret.placeholderPrefix', { prefix: keyPrefix }) : t('secret.placeholder'))}
            prefix={<KeyRound aria-hidden />}
            inputClassName={MONO_INPUT}
            invalid={tooLong || undefined}
            className="min-w-0 flex-1"
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return
              if (event.key === 'Enter') void save()
              else if (event.key === 'Escape' && replacing) {
                event.preventDefault()
                cancelReplace()
              }
            }}
            suffix={
              <IconButton size="xs" label={visible ? t('secret.hide') : t('secret.show')} tooltipSide="top" onClick={() => setVisible(!visible)}>
                {visible ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
              </IconButton>
            }
          />
          <Button variant="primary" size="md" loading={saving} disabled={value === '' || tooLong} onClick={() => void save()}>
            {t('secret.save')}
          </Button>
          {replacing && (
            <Button variant="ghost" size="md" onClick={cancelReplace}>
              {t('secret.cancelReplace')}
            </Button>
          )}
          {!present && emptyActions}
        </div>
      ) : (
        <div className="flex min-h-8 min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
          <span className="flex min-w-0 items-center gap-2">
            <KeyRound aria-hidden className="size-4 shrink-0 text-subtle" />
            <span className="font-mono text-base text-fg" aria-label={t(kind === 'password' ? 'secret.password.hintLabel' : 'secret.hintLabel', { hint: status?.hint ?? '' })}>
              {t('secret.hint', { hint: status?.hint ?? '' })}
            </span>
            {status?.updatedAt !== null && status?.updatedAt !== undefined && (
              <span className="truncate text-sm text-subtle">{t('secret.updated', { time: f.relativeTime(status.updatedAt, now) })}</span>
            )}
          </span>
          <span ref={buttons} className="ml-auto flex shrink-0 items-center gap-1.5">
            {actions}
            <Button
              ref={replaceButton}
              size="sm"
              variant="ghost"
              leadingIcon={<Pencil aria-hidden />}
              onClick={() => {
                setReplacing(true)
                requestAnimationFrame(() => input.current?.focus())
              }}
            >
              {t('secret.replace')}
            </Button>
            <Button ref={deleteButton} size="sm" variant="ghost" leadingIcon={<Trash aria-hidden />} onClick={() => setConfirming(true)}>
              {t('secret.delete')}
            </Button>
          </span>
        </div>
      )}
      {editing && tooLong && (
        <p role="alert" className="text-sm text-danger">
          {t('secret.tooLong', { length: f.number(value.length), max: f.number(SECRET_MAX_LENGTH) })}
        </p>
      )}
      {editing && mismatch && !tooLong && <p className="text-sm text-warning">{t('secret.prefixWarning', { label: name, prefix: keyPrefix })}</p>}
      {status?.needsReentry === true && !present && (
        <Callout compact tone="warning">
          {t('secret.needsReentry')}
        </Callout>
      )}
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        tone="danger"
        title={t('secret.confirmDelete.title', { label: nameInSentence })}
        description={t(kind === 'password' ? 'secret.password.confirmDelete.description' : 'secret.confirmDelete.description')}
        confirmLabel={t(kind === 'password' ? 'secret.password.confirmDelete.confirm' : 'secret.confirmDelete.confirm')}
        onConfirm={remove}
        onCloseAutoFocus={returnFocusTo(input, deleteButton)}
      />
    </div>
  )
}
