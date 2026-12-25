// 预设表: triangle matrix, texture caps and LOD heights are editable, the other tables read-only.

import { useRef, useState } from 'react'
import { RotateCcw } from 'lucide-react'
import { NO_PRESET_TABLE_OVERRIDES } from '@shared/domain/preset'
import type { PresetTableOverrides } from '@shared/domain/preset'
import { ConfirmDialog, ErrorCallout } from '@/features/common'
import { useTranslation } from '@/i18n'
import { usePresetsStore, useSetting } from '@/stores'
import { Badge, Button, Skeleton, Tabs, TabsContent, TabsList, TabsTrigger, toast } from '@/ui'
import { ScreenHeader } from '../components/layout'
import { saveSettings } from '../lib/save'
import { countEdits, withoutPlatform, withoutTriRow } from './overrides'
import { PlatformEditor } from './PlatformEditor'
import { AssetTypesTable, ScaleTable, StylesTable } from './ReadonlyTables'
import { TriMatrix } from './TriMatrix'

type PresetTab = 'tris' | 'platforms' | 'assetTypes' | 'styles' | 'scale'

export function PresetsScreen() {
  const { t } = useTranslation('settings')
  const effective = usePresetsStore((s) => s.effective)
  const builtin = usePresetsStore((s) => s.builtin)
  const error = usePresetsStore((s) => (s.status === 'error' ? s.error : null))
  const stored = useSetting((s) => s.presetOverrides)
  const [tab, setTab] = useState<PresetTab>('tris')
  // overrides waiting for main's answer
  const [pending, setPending] = useState<PresetTableOverrides | null>(null)
  const [confirmReset, setConfirmReset] = useState(false)

  const overrides = pending ?? stored
  const counts = countEdits(overrides)

  const change = (next: PresetTableOverrides): void => {
    setPending(next)
    void saveSettings({ presetOverrides: next }).finally(() => {
      setPending((current) => (current === next ? null : current))
    })
  }

  const latest = useRef(overrides)
  latest.current = overrides
  const resetRow = (name: string, next: PresetTableOverrides, restore: (current: PresetTableOverrides) => PresetTableOverrides): void => {
    change(next)
    toast(t('presets.rowReset', { name }), {
      id: 'preset-row-reset',
      duration: 8000,
      action: {
        label: t('presets.undo'),
        onClick: () => change(restore(latest.current))
      }
    })
  }

  const readOnly = (
    <Badge size="sm" tone="neutral" appearance="outline">
      {t('presets.readOnly')}
    </Badge>
  )

  return (
    <div>
      <ScreenHeader
        title={t('presets.title')}
        description={t('presets.description')}
        actions={
          <>
            <span className="text-sm text-subtle">
              {counts.total === 0 ? t('presets.noEdits') : t('presets.edits', { count: counts.total })}
            </span>
            <Button size="sm" variant="outline" leadingIcon={<RotateCcw aria-hidden />} disabled={counts.total === 0} onClick={() => setConfirmReset(true)}>
              {t('presets.resetAll')}
            </Button>
          </>
        }
      />

      {error !== null && <ErrorCallout error={error} title={t('presets.loadFailed')} onRetry={() => void usePresetsStore.getState().load(true)} className="mb-5" />}
      {(effective === null || builtin === null) && error === null && (
        <div className="flex flex-col gap-3" aria-busy>
          <Skeleton className="h-9 w-96" />
          <Skeleton className="h-96 rounded-lg" />
        </div>
      )}

      {effective !== null && builtin !== null && (
        <Tabs value={tab} onValueChange={(next) => setTab(next as PresetTab)}>
          <TabsList className="mb-4">
            <TabsTrigger value="tris" count={counts.tris > 0 ? counts.tris : undefined}>
              {t('presets.tabs.tris')}
            </TabsTrigger>
            <TabsTrigger value="platforms" count={counts.platforms > 0 ? counts.platforms : undefined}>
              {t('presets.tabs.platforms')}
            </TabsTrigger>
            <TabsTrigger value="assetTypes">
              {t('presets.tabs.assetTypes')}
              {readOnly}
            </TabsTrigger>
            <TabsTrigger value="styles">
              {t('presets.tabs.styles')}
              {readOnly}
            </TabsTrigger>
            <TabsTrigger value="scale">
              {t('presets.tabs.scale')}
              {readOnly}
            </TabsTrigger>
          </TabsList>
          <TabsContent value="tris">
            <TriMatrix
              builtin={builtin}
              overrides={overrides}
              onChange={change}
              onResetRow={(assetType, name) => {
                const row = overrides.triMatrix[assetType]
                resetRow(name, withoutTriRow(overrides, assetType), (current) => (row === undefined ? current : { ...current, triMatrix: { ...current.triMatrix, [assetType]: row } }))
              }}
            />
          </TabsContent>
          <TabsContent value="platforms">
            <PlatformEditor
              builtin={builtin}
              overrides={overrides}
              onChange={change}
              onResetRow={(id, name) => {
                const row = overrides.platforms[id]
                resetRow(name, withoutPlatform(overrides, id), (current) => (row === undefined ? current : { ...current, platforms: { ...current.platforms, [id]: row } }))
              }}
            />
          </TabsContent>
          <TabsContent value="assetTypes">
            <AssetTypesTable tables={effective} />
          </TabsContent>
          <TabsContent value="styles">
            <StylesTable tables={effective} />
          </TabsContent>
          <TabsContent value="scale">
            <ScaleTable tables={effective} />
          </TabsContent>
        </Tabs>
      )}

      <ConfirmDialog
        open={confirmReset}
        onOpenChange={setConfirmReset}
        tone="danger"
        title={t('presets.resetAllConfirm.title')}
        description={t('presets.resetAllConfirm.description', { count: counts.total })}
        confirmLabel={t('presets.resetAllConfirm.confirm')}
        onConfirm={async () => {
          const saved = await saveSettings({ presetOverrides: NO_PRESET_TABLE_OVERRIDES })
          if (!saved) throw new Error('not saved')
        }}
      />
    </div>
  )
}
