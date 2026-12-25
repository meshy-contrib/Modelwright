import type { ComponentProps } from 'react'
import { useTranslation } from '@/i18n'
import { Tooltip, cn } from '@/ui'

export interface SampleBadgeProps extends Omit<ComponentProps<'span'>, 'children'> {
  variant?: 'overlay' | 'inline'
}

/** Bundled model from the offline demo service, unrelated to the prompt it is filed under. */
export function SampleBadge({ variant = 'inline', className, ...props }: SampleBadgeProps) {
  const { t } = useTranslation('assets')
  return (
    <Tooltip content={t('sample.tooltip')}>
      <span
        role="note"
        aria-label={`${t('sample.badge')}: ${t('sample.tooltip')}`}
        className={cn(
          'inline-flex h-4 shrink-0 items-center rounded-xs px-1 text-2xs leading-none whitespace-nowrap text-warning select-none',
          variant === 'overlay' ? 'bg-surface/80 backdrop-blur-sm' : 'border border-warning/40',
          className
        )}
        {...props}
      >
        {t('sample.badge')}
      </span>
    </Tooltip>
  )
}
