import type { ReactNode } from 'react'
import { Box, LibraryBig, Sparkles, Trash2 } from 'lucide-react'
import type { AssetVersion } from '@shared/domain/asset'
import { AssetThumb } from '@/features/common'
import { useTranslation } from '@/i18n'
import type { WorkspaceModule } from '@/lib/paths'
import { Badge, Button, EmptyState, ScrollArea, Spinner } from '@/ui'
import type { Shown } from '../frame/useShown'
import { useWorkspace } from '../store'

export interface PanelShellProps {
  module: Exclude<WorkspaceModule, 'generate'>
  shown: Shown
  target?: AssetVersion | null
  footer?: ReactNode
  children: ReactNode
}

export function PanelShell({ module, shown, target, footer, children }: PanelShellProps) {
  const { t } = useTranslation('workspace')
  const asset = shown.asset
  return (
    <div className="flex size-full min-h-0 flex-col">
      <header className="flex shrink-0 flex-col gap-2 border-b border-line px-4 pt-3.5 pb-3">
        <div className="flex flex-col gap-0.5">
          <h2 className="text-md font-semibold text-fg">{t(`modules.${module}.name`)}</h2>
          <p className="text-sm text-muted">{t(`modules.${module}.hint`)}</p>
        </div>
        {asset !== null && target !== null && target !== undefined && (
          <div className="flex items-center gap-2 rounded-md border border-line bg-raised p-1.5">
            <AssetThumb asset={target.thumbnailUrl !== null || asset.thumbnailUrl === null ? target : asset} size={32} />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="text-2xs leading-tight text-subtle">{t('panel.target')}</span>
              <span className="truncate text-sm text-fg">{asset.name}</span>
            </span>
            <Badge appearance="outline" className="tabular-nums">
              {t('actionBar.version', { index: target.index })} · {t(`op.${target.op}`)}
            </Badge>
          </div>
        )}
      </header>
      <ScrollArea className="min-h-0 flex-1">{children}</ScrollArea>
      {footer !== undefined && footer !== null && <footer className="flex shrink-0 flex-col gap-2.5 border-t border-line bg-panel px-4 pt-3 pb-3.5">{footer}</footer>}
    </div>
  )
}

export function NoModelPanel({ module, shown }: { module: Exclude<WorkspaceModule, 'generate'>; shown: Shown }) {
  const { t } = useTranslation('workspace')
  return (
    <div className="flex size-full min-h-0 flex-col">
      <header className="flex shrink-0 flex-col gap-0.5 border-b border-line px-4 pt-3.5 pb-3">
        <h2 className="text-md font-semibold text-fg">{t(`modules.${module}.name`)}</h2>
        <p className="text-sm text-muted">{t(`modules.${module}.hint`)}</p>
      </header>
      {shown.loading ? (
        <div className="flex flex-1 items-center justify-center">
          <Spinner size="lg" className="text-subtle" label={t('panel.loading')} />
        </div>
      ) : shown.trashed !== null ? (
        <EmptyState className="flex-1" icon={<Trash2 aria-hidden />} title={t('trashed.title', { name: shown.trashed.name })} description={t('trashed.description')} />
      ) : (
        <EmptyState
          className="flex-1"
          icon={<Box aria-hidden />}
          title={t('panel.noModel.title')}
          description={t('panel.noModel.description')}
          actions={
            <>
              <Button variant="secondary" leadingIcon={<LibraryBig aria-hidden />} onClick={() => useWorkspace.getState().showRailTab('assets')}>
                {t('panel.noModel.openAssets')}
              </Button>
              <Button variant="ghost" leadingIcon={<Sparkles aria-hidden />} onClick={() => shown.setWhere({ module: 'generate' })}>
                {t('panel.noModel.goGenerate')}
              </Button>
            </>
          }
        />
      )}
    </div>
  )
}
