import type { AppError } from '@shared/common'
import { ErrorCallout } from '@/features/common'
import { useLocale, useTranslation } from '@/i18n'
import { Logo, Spinner } from '@/ui'

export interface BootScreenProps {
  /** null = still loading */
  error: AppError | null
  onRetry: () => void
}

export function BootScreen({ error, onRetry }: BootScreenProps) {
  const { t } = useTranslation('shell')
  const locale = useLocale()
  return (
    <div className="flex h-full flex-col bg-surface text-fg">
      <div className="app-drag h-11 shrink-0" />
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-6 p-8 pb-20">
        <Logo size="lg" wordmark={locale === 'zh-CN' ? 'zh' : 'en'} />
        {error === null ? (
          <Spinner size="lg" label={t('boot.loading')} className="text-subtle" />
        ) : (
          <ErrorCallout className="w-full max-w-[480px]" title={t('boot.failed')} error={error} onRetry={onRetry} />
        )}
        {error !== null && <p className="max-w-[480px] text-center text-sm text-subtle">{t('boot.hint')}</p>}
      </div>
    </div>
  )
}
