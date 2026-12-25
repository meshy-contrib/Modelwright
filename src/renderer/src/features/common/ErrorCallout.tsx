import { useState } from 'react'
import type { ReactNode } from 'react'
import { RotateCw } from 'lucide-react'
import type { AppError } from '@shared/common'
import { describeError, useLocale, useTranslation } from '@/i18n'
import { isPlainMistake } from '@/lib/present-error'
import { Button, Callout, cn } from '@/ui'

export interface ErrorCalloutProps {
  error: AppError
  title?: ReactNode
  onRetry?: () => void
  retryLabel?: string
  action?: ReactNode
  compact?: boolean
  onDismiss?: () => void
  className?: string
}

/** Below 176 px (12 Chinese or 25 Latin characters) the buttons wrap under the text. */
const TEXT_MIN = 'flex-[1_1_176px]'

export function ErrorCallout({ error, title, onRetry, retryLabel, action, compact = false, onDismiss, className }: ErrorCalloutProps) {
  const { t } = useTranslation('common')
  const locale = useLocale()
  const [open, setOpen] = useState(false)
  const text = describeError(error, locale)
  const mistake = isPlainMistake(error, locale)
  const headline = title ?? (mistake ? null : text.title)
  const sentence = !mistake && title !== undefined && title !== text.title ? `${text.title} · ${text.message}` : text.message
  // for input mistakes the detail only repeats the sentence in English
  const detail = mistake && error.provider === undefined ? null : text.detail
  const hasControls = onRetry !== undefined || (action !== undefined && action !== null && action !== false)
  return (
    <Callout tone="danger" compact={compact} onDismiss={onDismiss} dismissLabel={t('action.close')} className={className}>
      <div className={cn('flex min-w-0 flex-wrap items-center gap-y-2', compact ? 'gap-x-2' : 'gap-x-2.5')}>
        <div className={cn('flex min-w-0 flex-col gap-0.5', TEXT_MIN)}>
          {headline !== null && <p className="font-semibold text-fg">{headline}</p>}
          <div className="text-sm break-words text-muted">
            <p data-selectable className={headline === null ? 'text-base text-fg' : undefined}>
              {sentence}
            </p>
            {detail !== null && (
              <>
                <button
                  type="button"
                  aria-expanded={open}
                  onClick={() => setOpen(!open)}
                  className="mt-0.5 cursor-default rounded-xs text-subtle underline decoration-line-strong underline-offset-2 hover:text-fg"
                >
                  {open ? t('action.hideDetails') : t('action.details')}
                </button>
                {open && (
                  <pre data-selectable className="mt-1.5 max-h-40 overflow-auto rounded-sm border border-line bg-surface px-2 py-1.5 font-mono text-xs whitespace-pre-wrap text-muted">
                    {detail}
                  </pre>
                )}
              </>
            )}
          </div>
        </div>
        {hasControls && (
          <div className="flex max-w-full shrink-0 flex-wrap items-center gap-1">
            {action}
            {onRetry !== undefined && (
              <Button size="sm" variant="outline" leadingIcon={<RotateCw aria-hidden />} onClick={onRetry}>
                {retryLabel ?? t('action.retry')}
              </Button>
            )}
          </div>
        )}
      </div>
    </Callout>
  )
}
