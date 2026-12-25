// Availability from mainland China as given in the catalogs: `unavailable` = official API not offered there,
// `proxy` = needs a proxy in practice, `direct` = domestic endpoint.

import type { MainlandAvailability } from '@shared/domain/provider'
import { useTranslation } from '@/i18n'
import { Callout } from '@/ui'

interface Flagged {
  mainlandChina?: MainlandAvailability
}

/** Region or preset first, then the provider; null = unknown. */
export function mainlandOf(entry: Flagged | null | undefined, catalog: Flagged): MainlandAvailability | null {
  return entry?.mainlandChina ?? catalog.mainlandChina ?? null
}

export function needsProxy(availability: MainlandAvailability | null): availability is 'unavailable' | 'proxy' {
  return availability === 'unavailable' || availability === 'proxy'
}

/** "大陆未开放", "大陆需代理" or "国内直连". */
export function useMainlandMark(): (availability: MainlandAvailability | null) => string | undefined {
  const { t } = useTranslation('settings')
  return (availability) =>
    availability === 'unavailable' ? t('mainland.shortUnavailable') : availability === 'proxy' ? t('mainland.short') : availability === 'direct' ? t('mainland.direct') : undefined
}

export function MainlandCallout({ availability }: { availability: 'unavailable' | 'proxy' }) {
  const { t } = useTranslation('settings')
  return (
    <Callout compact tone="warning">
      {t(`mainland.${availability}`)}
    </Callout>
  )
}
