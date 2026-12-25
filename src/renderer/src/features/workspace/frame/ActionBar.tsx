import { Download, Send } from 'lucide-react'
import { gradeOf, gradeScopeOf } from '@shared/domain/asset'
import { SampleBadge } from '@/features/assets/components'
import { openExport, openSendToUnity } from '@/features/dialogs'
import { useText, useTranslation } from '@/i18n'
import { useDefaultProject } from '@/stores'
import { Badge, Button, StatusDot, Tooltip } from '@/ui'
import { GradeBadge } from './GradeBadge'
import type { Shown } from './useShown'

export function ActionBar({ shown }: { shown: Shown }) {
  const { t } = useTranslation('workspace')
  const { t: tc } = useTranslation('common')
  const text = useText()
  const { asset, version, current, trashed } = shown
  const project = useDefaultProject()
  const connected = project !== undefined && project.connectedEditorId !== null
  // plugin too old or waiting for a script reload: a send just writes the files
  const limited = connected ? project.problems.find((problem) => problem.code === 'plugin_pending_reload' || problem.code === 'plugin_too_old') : undefined
  const ready = asset !== null && version !== null
  const hint = project === undefined ? t('actionBar.sendHint.none') : limited !== undefined ? text(limited) : connected ? t('actionBar.sendHint.connected') : t('actionBar.sendHint.offline')
  return (
    <footer className="@container flex h-12 shrink-0 items-center gap-3 border-t border-line bg-panel px-3">
      <div className="flex min-w-0 flex-1 items-center gap-2">
        {ready ? (
          <>
            <h2 className="min-w-0 truncate text-md font-semibold text-fg" title={asset.name}>
              {asset.name}
            </h2>
            <Tooltip content={version.id === current?.id ? t('actionBar.current') : t('actionBar.notCurrent')}>
              <Badge tone={version.id === current?.id ? 'accent' : 'warning'} appearance="outline" className="tabular-nums">
                {t('actionBar.version', { index: version.index })}
                <span className="@max-[640px]:hidden">
                  {' '}
                  · {t(`op.${version.op}`)}
                </span>
              </Badge>
            </Tooltip>
            <GradeBadge grade={gradeOf(version)} scope={gradeScopeOf(version.acceptance)} />
            {version.sample === true && <SampleBadge />}
            {/* give way before the name, those without room wrap out of sight */}
            <div className="flex h-5 min-w-0 shrink-[9999] flex-wrap items-center gap-1 overflow-hidden before:-mr-1 before:h-5 before:content-[''] max-[1279px]:hidden">
              {version.flags.lods && (
                <Badge size="sm" tone="neutral">
                  {tc('asset.flag.lods')}
                </Badge>
              )}
              {version.flags.collider && (
                <Badge size="sm" tone="neutral">
                  {tc('asset.flag.collider')}
                </Badge>
              )}
              {version.flags.rigged && (
                <Badge size="sm" tone="neutral">
                  {tc('asset.flag.rigged')}
                </Badge>
              )}
              {version.rigSkipped != null && !version.flags.rigged && (
                <Tooltip content={t('actionBar.rigSkippedHint')}>
                  <Badge size="sm" tone="warning">
                    {tc('asset.flag.rigSkipped')}
                  </Badge>
                </Tooltip>
              )}
              {version.flags.quad && (
                <Badge size="sm" tone="neutral">
                  {tc('asset.flag.quad')}
                </Badge>
              )}
            </div>
          </>
        ) : (
          <span className="truncate text-sm text-subtle">{trashed !== null ? t('trashed.title', { name: trashed.name }) : t('actionBar.empty')}</span>
        )}
      </div>
      <Tooltip content={trashed !== null ? t('trashed.actionHint') : t('actionBar.exportHint')}>
        <Button variant="secondary" leadingIcon={<Download aria-hidden />} disabled={!ready} onClick={() => version !== null && openExport([version.id])}>
          <span className={ready ? '@max-[520px]:sr-only' : undefined}>
            {t('actionBar.export')}
          </span>
        </Button>
      </Tooltip>
      <Tooltip content={trashed !== null ? t('trashed.actionHint') : project !== undefined ? `${project.name} · ${hint}` : hint}>
        <Button
          variant="gradient"
          leadingIcon={<Send aria-hidden />}
          disabled={!ready}
          className="max-w-[320px] min-w-0 @max-[640px]:max-w-[240px]"
          onClick={() => version !== null && openSendToUnity([version.id])}
        >
          <span className="shrink-0">{t('actionBar.send')}</span>
          {project !== undefined && (
            <span className="-mr-1.5 flex h-5 min-w-0 items-center gap-1.5 rounded-full bg-surface/45 px-2 text-sm font-normal [text-shadow:none]">
              <StatusDot tone={limited !== undefined ? 'warning' : connected ? 'success' : 'neutral'} pulse={connected && limited === undefined} size="sm" />
              <span className="truncate @max-[560px]:hidden">
                {project.name}
              </span>
            </span>
          )}
        </Button>
      </Tooltip>
    </footer>
  )
}
