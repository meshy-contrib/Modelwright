import { Image, MessageSquareText } from 'lucide-react'
import { ErrorCallout, ExternalLinkButton } from '@/features/common'
import { useTranslation } from '@/i18n'
import type { SettingsSection } from '@/lib/paths'
import { useProvidersStore } from '@/stores'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/ui'
import { ScreenHeader } from '../components/layout'
import { ImageTab } from './ImageTab'
import { LlmTab } from './LlmTab'

/** Provider pages listing the regions they serve (December 2026). */
const REGION_POLICIES = [
  ['anthropic', 'https://www.anthropic.com/legal/supported-regions'],
  ['openai', 'https://help.openai.com/en/articles/5347006-openai-api-supported-countries-and-territories'],
  ['gemini', 'https://aistudio.google.com/docs/available-regions']
] as const

export interface ServicesScreenProps {
  tab: 'image' | 'llm'
  onTab: (section: SettingsSection) => void
}

export function ServicesScreen({ tab, onTab }: ServicesScreenProps) {
  const { t } = useTranslation('settings')
  const catalogsError = useProvidersStore((s) => (s.catalogsStatus === 'error' ? s.catalogsError : null))
  return (
    <div>
      <ScreenHeader title={t('services.title')} description={t('services.description')} />
      {catalogsError !== null && (
        <ErrorCallout error={catalogsError} title={t('loading.catalogsFailed')} onRetry={() => void useProvidersStore.getState().loadCatalogs(true)} className="mb-5" />
      )}
      <Tabs value={tab} onValueChange={(next) => onTab(next === 'llm' ? 'llm' : 'image')}>
        <TabsList className="mb-5 self-stretch">
          <TabsTrigger value="image" icon={<Image aria-hidden />}>
            {t('services.tabs.image')}
          </TabsTrigger>
          <TabsTrigger value="llm" icon={<MessageSquareText aria-hidden />}>
            {t('services.tabs.llm')}
          </TabsTrigger>
        </TabsList>
        <TabsContent value="image">{catalogsError === null && <ImageTab onOpenProviders={() => onTab('providers')} />}</TabsContent>
        <TabsContent value="llm">{catalogsError === null && <LlmTab />}</TabsContent>
      </Tabs>
      <aside className="mt-10 border-t border-line pt-4 text-sm text-muted">
        <p className="font-medium">{t('services.regionNotice.title')}</p>
        <p className="mt-1 leading-relaxed">{t('services.regionNotice.body')}</p>
        <div className="mt-2 flex flex-wrap gap-1">
          {REGION_POLICIES.map(([key, url]) => (
            <ExternalLinkButton key={key} url={url}>
              {t(`services.regionNotice.${key}`)}
            </ExternalLinkButton>
          ))}
        </div>
      </aside>
    </div>
  )
}
