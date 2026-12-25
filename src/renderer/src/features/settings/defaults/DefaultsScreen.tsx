import { useState } from 'react'
import type { AssetTypeId, PlatformId, StyleId } from '@shared/domain/preset'
import { ErrorCallout } from '@/features/common'
import { useInvoke } from '@/hooks'
import { useFormat, useTranslation } from '@/i18n'
import { useSettingsSection } from '@/lib/paths'
import { findProject, pickDefaultProject, usePresetsStore, useSetting, useUnityProjects } from '@/stores'
import { Button, Field, NumberField, Select, Skeleton, Stat, Switch } from '@/ui'
import type { SelectOption } from '@/ui'
import { Group, LABEL_WIDTH, Row, ScreenHeader } from '../components/layout'
import { saveSettings } from '../lib/save'
import { usePresetDescribers } from '../presets/describe'

const AUTO_PROJECT = '@auto'
/** Credits. */
const COST_BOUNDS = { min: 0, max: 100_000 } as const

export function DefaultsScreen() {
  const { t } = useTranslation('settings')
  const f = useFormat()
  const d = usePresetDescribers()
  const [, setSection] = useSettingsSection()
  const tables = usePresetsStore((s) => s.effective)
  const tablesError = usePresetsStore((s) => (s.status === 'error' ? s.error : null))
  const { preset, oneClick, confirmCostAboveCredits, contentRightsAcknowledged } = useSetting((s) => s.defaults)
  const projects = useUnityProjects()
  const [costRefused, setCostRefused] = useState<number | null>(null)
  const resolved = useInvoke('presets:resolve', { selection: preset })

  const assetRow = tables?.assetTypes.find((row) => row.id === preset.assetType)
  const platformRow = tables?.platforms.find((row) => row.id === preset.platform)
  const styleRow = tables?.styles.find((row) => row.id === preset.style)

  const storedProject = oneClick.projectPath
  // older settings may spell the path differently
  const chosen = findProject(projects, storedProject)
  // "automatic": the pinned project, else the project of the one open editor, else none
  const automatic = pickDefaultProject(projects, null, { forAutomaticDelivery: true })
  const automaticState = projects.length === 0 ? 'none' : automatic === undefined ? 'nowhere' : automatic.prefs.pinned ? 'pinned' : 'editor'
  const pinnedOther = chosen !== undefined ? projects.find((p) => p.prefs.pinned && p.supported && p.path !== chosen.path) : undefined
  const projectHint =
    chosen !== undefined && pinnedOther !== undefined ? (
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {t('defaults.oneClick.project.split', { oneClick: chosen.name, pinned: pinnedOther.name })}
        <Button size="sm" variant="ghost" onClick={() => void saveSettings({ defaults: { oneClick: { projectPath: pinnedOther.path } } })}>
          {t('defaults.oneClick.project.useDefault', { name: pinnedOther.name })}
        </Button>
      </span>
    ) : storedProject !== null
      ? undefined
      : automaticState === 'none'
        ? t('defaults.oneClick.project.none')
        : automaticState === 'nowhere'
          ? t('defaults.oneClick.project.autoNowhere')
          : t(automaticState === 'pinned' ? 'defaults.oneClick.project.autoPinned' : 'defaults.oneClick.project.autoEditor', { name: automatic?.name ?? '' })
  const projectOptions: SelectOption[] = [
    { value: AUTO_PROJECT, label: t('defaults.oneClick.project.auto'), description: t('defaults.oneClick.project.autoDescription') },
    ...projects.map((project) => ({
      value: project.path,
      label: project.name,
      description: project.path,
      meta: project.supported ? undefined : t('defaults.oneClick.project.unsupported')
    })),
    ...(storedProject !== null && chosen === undefined ? [{ value: storedProject, label: storedProject, description: t('defaults.oneClick.project.missing') }] : [])
  ]

  const r = resolved.data
  return (
    <div>
      <ScreenHeader title={t('defaults.title')} description={t('defaults.description')} />

      <Group
        title={t('defaults.preset.title')}
        description={t('defaults.preset.description')}
        actions={
          <Button size="sm" variant="ghost" onClick={() => setSection('presets')}>
            {t('defaults.preset.openTables')}
          </Button>
        }
      >
        {tablesError !== null && (
          <Row>
            <ErrorCallout compact error={tablesError} title={t('presets.loadFailed')} onRetry={() => void usePresetsStore.getState().load(true)} />
          </Row>
        )}
        {tables === null && tablesError === null && (
          <Row className="flex flex-col gap-3" aria-busy>
            <Skeleton className="h-8" />
            <Skeleton className="h-8" />
            <Skeleton className="h-8" />
          </Row>
        )}
        {tables !== null && (
          <>
            <Row>
              <Field layout="horizontal" labelWidth={LABEL_WIDTH} label={t('defaults.preset.assetType')} hint={assetRow !== undefined ? d.asset(assetRow) : undefined}>
                <Select<AssetTypeId>
                  className="max-w-90"
                  contentClassName="max-w-[560px]"
                  value={preset.assetType}
                  options={tables.assetTypes.map((row) => ({ value: row.id, label: d.name(row), description: d.asset(row) }))}
                  onValueChange={(assetType) => void saveSettings({ defaults: { preset: { assetType } } })}
                />
              </Field>
            </Row>
            <Row>
              <Field layout="horizontal" labelWidth={LABEL_WIDTH} label={t('defaults.preset.platform')} hint={platformRow !== undefined ? d.platform(platformRow) : undefined}>
                <Select<PlatformId>
                  className="max-w-90"
                  contentClassName="max-w-[560px]"
                  value={preset.platform}
                  options={tables.platforms.map((row) => ({ value: row.id, label: d.name(row), description: d.platform(row) }))}
                  onValueChange={(platform) => void saveSettings({ defaults: { preset: { platform } } })}
                />
              </Field>
            </Row>
            <Row>
              <Field layout="horizontal" labelWidth={LABEL_WIDTH} label={t('defaults.preset.style')} hint={styleRow !== undefined ? d.style(styleRow) : undefined}>
                <Select<StyleId>
                  className="max-w-90"
                  contentClassName="max-w-[560px]"
                  value={preset.style}
                  options={tables.styles.map((row) => ({ value: row.id, label: d.name(row), description: d.style(row) }))}
                  onValueChange={(style) => void saveSettings({ defaults: { preset: { style } } })}
                />
              </Field>
            </Row>
            <Row>
              <p className="mb-2.5 text-sm text-muted">{t('defaults.preset.result')}</p>
              {resolved.error !== null && r === undefined && <ErrorCallout compact error={resolved.error} title={t('defaults.preset.resolveFailed')} onRetry={resolved.retry} />}
              {r === undefined && resolved.error === null && <Skeleton className="h-11" />}
              {r !== undefined && (
                <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)_minmax(0,0.9fr)_minmax(0,0.9fr)] gap-x-5 gap-y-3.5" aria-busy={resolved.loading || undefined}>
                  <Stat label={t('defaults.preset.stat.tris')} value={f.number(r.tris.target)} hint={t('defaults.preset.stat.trisRange', { min: f.number(r.tris.min), max: f.number(r.tris.max) })} />
                  <Stat
                    label={t('defaults.preset.stat.texture')}
                    value={t('defaults.preset.stat.px', { px: r.texture.px })}
                    hint={r.texture.maps.map((map) => t(`presets.enum.maps.${map}`)).join(' · ')}
                  />
                  <Stat label={t('defaults.preset.stat.topology')} value={t(`presets.enum.topology.${r.topology}`)} />
                  <Stat
                    label={t('defaults.preset.stat.lod')}
                    value={r.lod.levels === 0 ? t('defaults.preset.stat.lodNone') : t('defaults.preset.stat.lodLevels', { count: r.lod.levels })}
                    hint={r.lod.levels === 0 ? undefined : t('defaults.preset.stat.lodRatio', { percent: f.percent(r.lod.ratio * 100) })}
                  />
                  <Stat label={t('defaults.preset.stat.collider')} value={t(`presets.enum.collider.${r.local.collider}`)} />
                  <Stat label={t('defaults.preset.stat.size')} value={f.meters(r.scale.meters)} hint={t(`presets.enum.axis.${r.scale.axis}`)} />
                  <Stat label={t('defaults.preset.stat.rig')} value={t(`presets.enum.rig.${r.rig.apply && r.rig.kind !== null ? r.rig.kind : 'none'}`)} />
                </div>
              )}
            </Row>
          </>
        )}
      </Group>

      <Group title={t('defaults.oneClick.title')} description={t('defaults.oneClick.description')}>
        <Row>
          <Field layout="inline" label={t('defaults.oneClick.enabled.label')} hint={t('defaults.oneClick.enabled.hint')}>
            <Switch checked={oneClick.enabled} onCheckedChange={(enabled) => void saveSettings({ defaults: { oneClick: { enabled } } })} />
          </Field>
        </Row>
        <Row>
          <Field layout="inline" label={t('defaults.oneClick.postprocess.label')} hint={t('defaults.oneClick.postprocess.hint')}>
            <Switch checked={oneClick.postprocess} onCheckedChange={(postprocess) => void saveSettings({ defaults: { oneClick: { postprocess } } })} />
          </Field>
        </Row>
        <Row>
          <Field layout="inline" label={t('defaults.oneClick.deliver.label')} hint={t('defaults.oneClick.deliver.hint')}>
            <Switch checked={oneClick.deliver} onCheckedChange={(deliver) => void saveSettings({ defaults: { oneClick: { deliver } } })} />
          </Field>
        </Row>
        <Row>
          <Field layout="inline" label={t('defaults.oneClick.project.label')} hint={projectHint} disabled={!oneClick.deliver}>
            <Select
              className="w-72"
              contentClassName="max-w-[560px]"
              align="end"
              value={chosen?.path ?? storedProject ?? AUTO_PROJECT}
              options={projectOptions}
              onValueChange={(next) => void saveSettings({ defaults: { oneClick: { projectPath: next === AUTO_PROJECT ? null : next } } })}
              onReselect={(same) => void saveSettings({ defaults: { oneClick: { projectPath: same === AUTO_PROJECT ? null : same } } })}
            />
          </Field>
        </Row>
      </Group>

      <Group title={t('defaults.confirm.title')}>
        <Row>
          <Field
            layout="inline"
            label={t('defaults.confirm.cost.label')}
            hint={t('defaults.confirm.cost.hint')}
            error={costRefused !== null ? t('number.outOfRange', { typed: f.number(costRefused), min: f.number(COST_BOUNDS.min), max: f.number(COST_BOUNDS.max) }) : undefined}
          >
            <NumberField
              className="w-36"
              min={COST_BOUNDS.min}
              max={COST_BOUNDS.max}
              clamp={false}
              step={10}
              unit={t('defaults.confirm.cost.unit')}
              value={confirmCostAboveCredits}
              onOutOfRange={setCostRefused}
              onInput={() => setCostRefused(null)}
              onValueChange={(value) => {
                setCostRefused(null)
                if (value !== null) void saveSettings({ defaults: { confirmCostAboveCredits: value } })
              }}
            />
          </Field>
        </Row>
        <Row>
          <Field
            layout="inline"
            label={t('defaults.confirm.rights.label')}
            hint={
              <>
                {t('defaults.confirm.rights.text')}
                <span className="block">{contentRightsAcknowledged ? t('defaults.confirm.rights.on') : t('defaults.confirm.rights.off')}</span>
              </>
            }
          >
            <Switch
              aria-label={t('defaults.confirm.rights.switch')}
              checked={contentRightsAcknowledged}
              onCheckedChange={(on) => void saveSettings({ defaults: { contentRightsAcknowledged: on } })}
            />
          </Field>
        </Row>
      </Group>
    </div>
  )
}
