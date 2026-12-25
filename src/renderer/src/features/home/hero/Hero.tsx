import { useTranslation } from '@/i18n'
import { QuickDropZone } from '../quickdrop/QuickDropZone'
import { EntryCards } from './EntryCards'
import { TextEntry } from './TextEntry'

export interface HeroProps {
  dragging: boolean
}

export function Hero({ dragging }: HeroProps) {
  const { t } = useTranslation('home')
  return (
    <section className="flex flex-col gap-5">
      <header className="flex flex-col gap-1.5">
        <h1 className="text-3xl font-semibold tracking-tight text-fg">
          {t('hero.titleLead')}
          <span className="text-brand-gradient">{t('hero.titleAccent')}</span>
        </h1>
        <p className="max-w-[720px] text-md text-muted">{t('hero.lead')}</p>
      </header>
      <div className="grid grid-cols-[minmax(0,13fr)_minmax(0,10fr)] items-stretch gap-4">
        <EntryCards />
        <div className="flex min-w-0 flex-col gap-3">
          <QuickDropZone dragging={dragging} className="flex-1" />
          <TextEntry />
        </div>
      </div>
    </section>
  )
}
