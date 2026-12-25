import { Box } from 'lucide-react'
import { useTranslation } from '@/i18n'
import { useAdvanced } from '@/stores'
import { Button, EmptyState, ScrollArea, Skeleton } from '@/ui'
import type { Shown } from '../frame/useShown'
import { useWorkspace } from '../store'
import { Basics } from './properties/Basics'
import { DeliveriesSection } from './properties/Deliveries'
import { MeshStatsSection, TechnicalSection } from './properties/MeshFacts'
import { QualitySection } from './properties/Quality'
import { RecipeSection } from './properties/Recipe'

export function PropertiesTab({ shown }: { shown: Shown }) {
  const { t } = useTranslation('workspace')
  const advanced = useAdvanced()
  const { asset, version } = shown
  if (asset === null || version === null) {
    if (shown.loading) {
      return (
        <div className="flex flex-col gap-3 p-4" aria-busy>
          <Skeleton className="h-8" />
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-4 w-1/2" />
          <Skeleton className="h-24" />
        </div>
      )
    }
    return (
      <div className="flex h-full items-start justify-center pt-10">
        <EmptyState
          size="sm"
          icon={<Box aria-hidden />}
          title={t('rail.properties.none.title')}
          description={t('rail.properties.none.description')}
          actions={
            <Button size="sm" variant="secondary" onClick={() => useWorkspace.getState().showRailTab('assets')}>
              {t('panel.noModel.openAssets')}
            </Button>
          }
        />
      </div>
    )
  }
  return (
    <ScrollArea className="h-full">
      <Basics asset={asset} />
      <div className="border-t border-line">
        {advanced && <MeshStatsSection version={version} />}
        <QualitySection shown={shown} version={version} />
        {advanced && <TechnicalSection version={version} />}
        {advanced && <RecipeSection shown={shown} version={version} />}
        <DeliveriesSection assetId={asset.id} versions={shown.versions} />
      </div>
    </ScrollArea>
  )
}
