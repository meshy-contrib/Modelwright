import { Footprints, RotateCcw } from 'lucide-react'
import { errorMessage, useFormat, useTranslation } from '@/i18n'
import { useAdvanced } from '@/stores'
import { Button, Callout, Field, Kbd, Skeleton } from '@/ui'
import type { Shown } from '../workspace/frame/useShown'
import { NoModelPanel, PanelShell } from '../workspace/panels/PanelShell'
import type { ClipRole } from './engine'
import { ModelPicker } from './ModelPicker'
import { FrameTimingLine } from './FrameTiming'
import { NoClips } from './NoClips'
import { pickFor, usePlayground } from './store'

const ROLES: readonly ClipRole[] = ['idle', 'walk', 'run', 'jump', 'action']

export function PlaygroundPanel({ shown }: { shown: Shown }) {
  const { t } = useTranslation('workspace')
  const f = useFormat()
  const pick = usePlayground((s) => pickFor(s.pick, shown.asset?.id))
  const setPick = usePlayground((s) => s.setPick)
  const stats = usePlayground((s) => s.stats)
  const requestReset = usePlayground((s) => s.requestReset)
  const motionsError = usePlayground((s) => s.motionsError)
  const advanced = useAdvanced()
  const { asset, version } = shown

  if (asset === null || version === null) return <NoModelPanel module="playground" shown={shown} />

  const clips = stats?.clips ?? []
  const open = (module: 'motion' | 'rig'): void => (pick === null ? shown.setWhere({ module }) : shown.open({ module, assetId: pick.assetId, versionId: pick.versionId }))
  const footer = (
    <div className="flex flex-col gap-2">
      <Button variant="secondary" onClick={() => requestReset()}>
        <RotateCcw aria-hidden />
        {t('playground.panel.restart')}
      </Button>
    </div>
  )

  return (
    <PanelShell module="playground" shown={shown} target={version} footer={footer}>
      <div className="flex flex-col gap-4 px-4 pt-4 pb-4">
        <Field label={t('playground.panel.model.label')}>
          <ModelPicker asset={asset} version={version} shown={shown} pick={pick} setPick={setPick} errorId="playground-pick" />
        </Field>

        {motionsError !== null && (
          <Callout compact tone="danger" title={t('range.panel.motionsFailed.title')}>
            {errorMessage(motionsError)}
            <div className="mt-2">
              <Button size="sm" variant="secondary" onClick={() => open('motion')}>
                <Footprints aria-hidden />
                {t('range.panel.missing.go')}
              </Button>
            </div>
          </Callout>
        )}
        {stats !== null && stats.ready && clips.length === 0 && (
          <NoClips rigged={pick?.rigged ?? version.flags.rigged} rigHint={t('playground.panel.static.description')} open={open} />
        )}
        {advanced && clips.length > 0 && stats !== null && (
          <p className="text-xs text-muted">
            {t('playground.panel.rolesHint')}
            {f.list(ROLES.filter((role) => stats.roles[role] !== undefined).map((role) => `${t(`playground.panel.roles.${role}`)} = ${stats.roles[role]}`))}
            {stats.standIns.length > 0 && (
              <span className="block">
                {t('playground.panel.standIns', { names: f.list(stats.standIns) })}
              </span>
            )}
          </p>
        )}

        <Field label={t('playground.panel.controls.label')}>
          <ul className="flex flex-col gap-1 text-sm text-fg">
            <li>
              <Kbd keys={['W', 'A', 'S', 'D']} /> / <Kbd keys={['↑', '↓', '←', '→']} /> {t('playground.keys.move')}
            </li>
            <li>
              <Kbd keys={['Shift']} /> {t('playground.keys.run')} · <Kbd keys={['Space']} /> {t('playground.keys.jump')} · <Kbd keys={['E']} /> {t('playground.keys.action')}
            </li>
            <li>
              <Kbd keys={['R']} /> {t('playground.keys.reset')} · {t('playground.keys.camera')}
            </li>
          </ul>
        </Field>

        {advanced && (
          <Field label={t('playground.panel.stats.label')}>
            {stats === null ? (
              <Skeleton className="h-20" />
            ) : (
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm tabular-nums">
                <dt className="text-muted">{t('playground.panel.stats.coins')}</dt>
                <dd>
                  {stats.coins} / {stats.coinsTotal}
                </dd>
                <dt className="text-muted">{t('playground.panel.stats.distance')}</dt>
                <dd>{f.number(stats.distance, 1)} m</dd>
                <dt className="text-muted">{t('playground.panel.stats.speed')}</dt>
                <dd>{f.number(stats.speed, 1)} m/s</dd>
                {stats.pace?.limited === 'max-rate' && (
                  <dd className="col-span-2 text-xs text-muted">
                    {t('playground.panel.stats.paceLimited', { clip: stats.pace.clip, speed: f.number(stats.pace.plannedSpeed, 2) })}
                  </dd>
                )}
                <dt className="text-muted">{t('playground.panel.stats.clip')}</dt>
                <dd>{stats.clip ?? '—'}</dd>
                <dt className="text-muted">{t('playground.panel.stats.height')}</dt>
                <dd>{stats.ready ? `${f.number(stats.height, 2)} m` : '—'}</dd>
                <dt className="text-muted">{t('playground.panel.stats.fps')}</dt>
                <dd>{stats.fps}</dd>
                <dt className="text-muted">{t('playground.panel.timing.label')}</dt>
                <dd>
                  <FrameTimingLine timing={stats.timing} onRestart={() => usePlayground.getState().game?.resetFrames()} />
                </dd>
              </dl>
            )}
          </Field>
        )}
      </div>
    </PanelShell>
  )
}
