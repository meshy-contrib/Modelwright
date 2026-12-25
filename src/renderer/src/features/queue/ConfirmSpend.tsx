// Confirmation before credits are spent: cost limit (PF-ACC-03) and content rights (PF-ACC-04).
// 记住我的确认 writes `settings.defaults.contentRightsAcknowledged`.

import { useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { Coins, ShieldCheck } from 'lucide-react'
import type { LocalizedText } from '@shared/common'
import type { CostEstimate, Model3dProviderId } from '@shared/domain/provider'
import { CostMoney, ProviderBadge } from '@/features/common'
import { useFormat, useText, useTranslation } from '@/i18n'
import { useModel3dCatalog, useSetting } from '@/stores'
import { Button, Checkbox, Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/ui'

export interface ConfirmSpendProps {
  intent: 'generate' | 'retry'
  subject?: ReactNode
  provider: Model3dProviderId | null
  /** null = not asked. `estimate` null = no estimate, explained by `detail`. */
  cost: { estimate: CostEstimate | null; detail?: LocalizedText | null } | null
  rights: { detail: LocalizedText | null } | null
  busy?: boolean
  cancelLabel?: string
  onConfirm: (answer: { remember: boolean }) => void
  onClose: () => void
}

export function ConfirmSpendDialog({ intent, subject, provider, cost, rights, busy = false, cancelLabel, onConfirm, onClose }: ConfirmSpendProps) {
  const { t } = useTranslation('queue')
  const { t: tc } = useTranslation('common')
  const text = useText()
  const f = useFormat()
  const catalog = useModel3dCatalog(provider)
  const limit = useSetting((settings) => settings.defaults.confirmCostAboveCredits)
  const [agreed, setAgreed] = useState(false)
  const [remember, setRemember] = useState(false)

  const priced = cost !== null && cost.estimate !== null && cost.estimate.basis !== 'unknown' ? cost.estimate : null
  const overLimit = priced !== null && priced.unit === 'credits' && priced.amount > limit
  const ready = rights === null || agreed
  const confirm = (): void => {
    if (ready && !busy) onConfirm({ remember: rights !== null && agreed && remember })
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
    // Enter is still held from the press that opened the dialog
    if (event.repeat) {
      event.preventDefault()
      return
    }
    if ((event.target as HTMLElement).closest('button:not([role="checkbox"])') !== null) return
    event.preventDefault()
    confirm()
  }

  // focus the statement to tick, else the confirm button
  const first = rights !== null ? '[data-field="rights"]' : '[data-confirm-submit]'

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose()
      }}
    >
      <DialogContent
        size="sm"
        className="app-no-drag"
        onKeyDown={onKeyDown}
        onOpenAutoFocus={(event) => {
          const target = (event.currentTarget as HTMLElement | null)?.querySelector<HTMLElement>(first)
          if (target === null || target === undefined) return
          event.preventDefault()
          target.focus()
        }}
      >
        <DialogHeader>
          <DialogTitle>{t(`confirm.title.${intent}`)}</DialogTitle>
          {subject !== undefined && subject !== null ? (
            <DialogDescription className="flex items-center gap-2">
              <span className="min-w-0 truncate">{subject}</span>
              {provider !== null && <ProviderBadge provider={provider} />}
            </DialogDescription>
          ) : (
            <DialogDescription className="sr-only">{t(`confirm.title.${intent}`)}</DialogDescription>
          )}
        </DialogHeader>
        <DialogBody className="flex flex-col gap-3 [&>*]:shrink-0">
          {cost !== null && (
            <section className="flex gap-3 rounded-md border border-line bg-raised p-3">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-warning/12 text-warning">
                <Coins aria-hidden className="size-4" />
              </span>
              <div className="flex min-w-0 flex-col gap-0.5">
                <p className="flex flex-wrap items-baseline gap-x-2 text-base text-fg">
                  <span>{priced !== null ? t(`confirm.cost.${intent}`, { cost: f.costEstimate(priced) }) : t('confirm.costUnknown')}</span>
                  <CostMoney cost={priced} />
                </p>
                {overLimit ? (
                  <p className="text-sm text-muted">{t('confirm.costLimit', { limit: f.credits(limit) })}</p>
                ) : priced === null && cost.detail !== null && cost.detail !== undefined ? (
                  <p className="text-sm text-muted">{text(cost.detail)}</p>
                ) : null}
                {intent === 'retry' && <p className="text-sm text-muted">{t('confirm.retryNote')}</p>}
                {catalog !== undefined && catalog.cancel !== 'any' && <p className="text-sm text-subtle">{t(`confirm.billing.${catalog.cancel}`)}</p>}
              </div>
            </section>
          )}
          {rights !== null && (
            <section className="flex gap-3 rounded-md border border-line bg-raised p-3">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-accent/16 text-accent-text">
                <ShieldCheck aria-hidden className="size-4" />
              </span>
              <div className="flex min-w-0 flex-col gap-2">
                <p className="text-sm text-muted">{rights.detail !== null ? text(rights.detail) : t('confirm.rightsDetail')}</p>
                <Checkbox
                  checked={agreed}
                  onCheckedChange={(next) => {
                    setAgreed(next === true)
                    if (next !== true) setRemember(false)
                  }}
                  label={t('confirm.rights')}
                  data-field="rights"
                />
                <Checkbox
                  checked={remember && agreed}
                  disabled={!agreed}
                  onCheckedChange={(next) => setRemember(next === true)}
                  label={<span className="text-sm text-muted">{t('confirm.remember')}</span>}
                  description={<span className="text-xs">{t('confirm.rememberHint')}</span>}
                />
              </div>
            </section>
          )}
        </DialogBody>
        <DialogFooter>
          <Button
            variant="secondary"
            onClick={() => {
              if (!busy) onClose()
            }}
            aria-disabled={busy || undefined}
          >
            {cancelLabel ?? tc('action.cancel')}
          </Button>
          <Button variant="primary" loading={busy} aria-disabled={!ready || undefined} onClick={confirm} data-confirm-submit>
            {t(`confirm.submit.${intent}`)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
