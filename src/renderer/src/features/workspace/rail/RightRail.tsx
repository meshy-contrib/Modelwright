import type { ReactNode } from 'react'
import { History, LibraryBig, PanelRightClose, PanelRightOpen, SlidersHorizontal } from 'lucide-react'
import { useTranslation } from '@/i18n'
import { IconButton, Tabs, TabsContent, TabsList, TabsTrigger } from '@/ui'
import type { Shown } from '../frame/useShown'
import { RAIL_TABS, useWorkspace } from '../store'
import type { RailTab } from '../store'
import { AssetsTab } from './AssetsTab'
import { HistoryTab } from './HistoryTab'
import { PropertiesTab } from './PropertiesTab'

const ICONS: Record<RailTab, ReactNode> = {
  assets: <LibraryBig aria-hidden />,
  properties: <SlidersHorizontal aria-hidden />,
  history: <History aria-hidden />
}

export function RightRail({ shown }: { shown: Shown }) {
  const { t } = useTranslation('workspace')
  const open = useWorkspace((s) => s.railOpen)
  const tab = useWorkspace((s) => s.railTab)
  const setRailOpen = useWorkspace((s) => s.setRailOpen)
  const showRailTab = useWorkspace((s) => s.showRailTab)
  const versionCount = shown.versions.length

  if (!open) {
    return (
      <aside className="flex h-full w-10 shrink-0 flex-col items-center gap-1 border-l border-line bg-panel py-2" aria-label={t('rail.label')}>
        <IconButton label={t('rail.expand')} size="sm" tooltipSide="left" onClick={() => setRailOpen(true)}>
          <PanelRightOpen aria-hidden />
        </IconButton>
        <span aria-hidden className="my-1 h-px w-5 bg-line" />
        {RAIL_TABS.map((id) => (
          <IconButton key={id} label={t(`rail.tabs.${id}`)} size="sm" tooltipSide="left" onClick={() => showRailTab(id)}>
            {ICONS[id]}
          </IconButton>
        ))}
      </aside>
    )
  }

  return (
    <aside className="flex h-full w-[300px] shrink-0 flex-col border-l border-line bg-panel max-[1279px]:w-[276px]" aria-label={t('rail.label')}>
      <Tabs value={tab} onValueChange={(value) => showRailTab(value as RailTab)} className="h-full">
        <div className="flex shrink-0 items-center border-b border-line pr-1.5 pl-4">
          <TabsList size="sm" className="-mb-px flex-1 gap-5 border-b-0">
            {RAIL_TABS.map((id) => (
              <TabsTrigger key={id} value={id} count={id === 'history' && versionCount > 1 ? versionCount : undefined}>
                {t(`rail.tabs.${id}`)}
              </TabsTrigger>
            ))}
          </TabsList>
          <IconButton label={t('rail.collapse')} size="sm" tooltipSide="left" onClick={() => setRailOpen(false)}>
            <PanelRightClose aria-hidden />
          </IconButton>
        </div>
        <TabsContent value="assets" className="-outline-offset-2">
          <AssetsTab shown={shown} />
        </TabsContent>
        <TabsContent value="properties" className="-outline-offset-2">
          <PropertiesTab shown={shown} />
        </TabsContent>
        <TabsContent value="history" className="-outline-offset-2">
          <HistoryTab shown={shown} />
        </TabsContent>
      </Tabs>
    </aside>
  )
}
