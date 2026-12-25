import { Fragment, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { ChevronRight, CloudDownload, Gamepad2, ScanSearch } from 'lucide-react'
import type { Locale } from '@shared/common'
import { ModelVisual } from '@/features/home/hero/ModelVisual'
import { useInvoke } from '@/hooks'
import { LOCALES, LOCALE_NAMES, useLocale, useTranslation } from '@/i18n'
import { presentError } from '@/lib/present-error'
import { useSettingsStore } from '@/stores'
import { LogoMark, SegmentedControl, cn } from '@/ui'

const BEATS: ReadonlyArray<{ id: 'prepare' | 'generate' | 'deliver'; icon: ReactNode }> = [
  { id: 'prepare', icon: <ScanSearch aria-hidden /> },
  { id: 'generate', icon: <CloudDownload aria-hidden /> },
  { id: 'deliver', icon: <Gamepad2 aria-hidden /> }
]

const ROOMY = '(min-height: 800px)'

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const list = window.matchMedia(query)
    const update = (): void => setMatches(list.matches)
    update()
    list.addEventListener('change', update)
    return () => list.removeEventListener('change', update)
  }, [query])
  return matches
}

export function WelcomeStep() {
  const { t } = useTranslation('onboarding')
  const locale = useLocale()
  const roomy = useMediaQuery(ROOMY)
  const demo = useInvoke('app:demoModels', undefined)
  const mascot = demo.data?.models.find((model) => model.slug === 'robot') ?? demo.data?.models.find((model) => model.tier === 'lowpoly')
  const pending = demo.data === undefined && demo.error === null

  const setLanguage = (next: Locale): void => {
    if (next === locale) return
    useSettingsStore
      .getState()
      .patch({ language: next })
      .catch((thrown: unknown) => presentError(thrown, { title: t('welcome.languageFailed') }))
  }

  return (
    <div className={cn('flex flex-1 flex-col items-center justify-center py-2', roomy ? 'gap-8' : 'gap-6')}>
      <div className="flex flex-col items-center gap-2.5 text-center">
        {pending || mascot !== undefined ? (
          <div
            className={cn('relative bg-[radial-gradient(closest-side,color-mix(in_srgb,var(--color-accent)_24%,transparent),transparent)]', roomy ? 'size-[176px]' : 'size-[120px]')}
          >
            <ModelVisual url={mascot?.url} fallback={<LogoMark size={52} />} className="absolute inset-0" />
          </div>
        ) : (
          <LogoMark size={52} className="mb-1" />
        )}
        <h1 className="text-3xl font-semibold tracking-tight text-fg">{t('welcome.title')}</h1>
        <p className="text-xl font-semibold text-brand-gradient">{t('common:app.tagline')}</p>
        <p className="max-w-[540px] pt-0.5 text-md text-balance text-muted">{t('welcome.lead')}</p>
      </div>

      <ol className="flex w-full max-w-[860px] items-stretch gap-2" aria-label={t('welcome.how')}>
        {BEATS.map((beat, index) => (
          <Fragment key={beat.id}>
            {index > 0 && (
              <li aria-hidden className="flex shrink-0 items-center text-subtle">
                <ChevronRight className="size-4" />
              </li>
            )}
            <li className="flex min-w-0 flex-1 flex-col gap-2.5 rounded-lg border border-line bg-panel p-4">
              <div className="flex items-center gap-2.5">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-accent/16 text-accent-text [&_svg]:size-[18px]">{beat.icon}</span>
                <span className="text-xs text-subtle tabular-nums">{String(index + 1).padStart(2, '0')}</span>
                <h2 className="min-w-0 truncate text-md font-semibold text-fg">{t(`welcome.beat.${beat.id}.title`)}</h2>
              </div>
              <p className="text-base text-muted">{t(`welcome.beat.${beat.id}.body`)}</p>
            </li>
          </Fragment>
        ))}
      </ol>

      <div className="flex items-center gap-3">
        <span id="onboarding-language" className="text-sm text-muted">
          {t('welcome.language')}
        </span>
        <SegmentedControl<Locale>
          size="sm"
          aria-labelledby="onboarding-language"
          value={locale}
          onValueChange={setLanguage}
          options={LOCALES.map((value) => ({ value, label: LOCALE_NAMES[value] }))}
        />
      </div>
    </div>
  )
}
