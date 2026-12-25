import { Footprints, RotateCcw } from 'lucide-react'
import { errorMessage, useFormat, useText, useTranslation } from '@/i18n'
import { useSetting, useSettingsStore } from '@/stores/settings'
import { Button, Callout, Field, Kbd, Skeleton, Switch, cn } from '@/ui'
import { ModelPicker } from '../playground/ModelPicker'
import type { Shown } from '../workspace/frame/useShown'
import { NoModelPanel, PanelShell } from '../workspace/panels/PanelShell'
import { RANGE_ROLES } from './game'
import type { RangeRole } from './game'
import { WEAPONS } from './logic'
import { FrameTimingLine } from '../playground/FrameTiming'
import { NoClips } from '../playground/NoClips'
import { pickFor } from '../playground/store'
import { useRange } from './store'

const SHOOTER_ROLES: readonly RangeRole[] = ['aim', 'fire', 'reload', 'melee']

export function RangePanel({ shown }: { shown: Shown }) {
  const { t } = useTranslation('workspace')
  const text = useText()
  const f = useFormat()
  const pick = useRange((s) => pickFor(s.pick, shown.asset?.id))
  const setPick = useRange((s) => s.setPick)
  const stats = useRange((s) => s.stats)
  const requestReset = useRange((s) => s.requestReset)
  const requestWeapon = useRange((s) => s.requestWeapon)
  const motionsError = useRange((s) => s.motionsError)
  const { asset, version } = shown
  if (asset === null || version === null) return <NoModelPanel module="range" shown={shown} />

  const clips = stats?.clips ?? []
  const open = (module: 'motion' | 'rig'): void => (pick === null ? shown.setWhere({ module }) : shown.open({ module, assetId: pick.assetId, versionId: pick.versionId }))
  const missingShooter = stats !== null && clips.length > 0 ? SHOOTER_ROLES.filter((role) => stats.roles[role] === undefined) : []
  const footer = (
    <div className="flex flex-col gap-2">
      <Button variant="secondary" onClick={() => requestReset()}>
        <RotateCcw aria-hidden />
        {t('range.panel.restart')}
      </Button>
    </div>
  )
  return (
    <PanelShell module="range" shown={shown} target={version} footer={footer}>
      <div className="flex flex-col gap-4 px-4 pt-4 pb-4">
        <Field label={t('playground.panel.model.label')}>
          <ModelPicker asset={asset} version={version} shown={shown} pick={pick} setPick={setPick} errorId="range-pick" />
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
          <NoClips rigged={pick?.rigged ?? version.flags.rigged} rigHint={t('range.panel.static')} open={open} />
        )}
        {clips.length > 0 && missingShooter.length > 0 && (
          <Callout compact tone="info" title={t('range.panel.missing.title')}>
            {t('range.panel.missing.description', { roles: f.list(missingShooter.map((role) => t(`range.panel.roles.${role}`))) })}
            <div className="mt-2">
              <Button size="sm" variant="secondary" onClick={() => open('motion')}>
                <Footprints aria-hidden />
                {t('range.panel.missing.go')}
              </Button>
            </div>
          </Callout>
        )}
        {clips.length > 0 && stats !== null && (
          <p className="text-xs text-muted">
            {t('playground.panel.rolesHint')}
            {f.list(RANGE_ROLES.filter((role) => stats.roles[role] !== undefined).map((role) => `${t(`range.panel.roles.${role}`)} = ${stats.roles[role]}`))}
            {stats.standIns.length > 0 && (
              <span className="block">
                {t('playground.panel.standIns', { names: f.list(stats.standIns) })}
              </span>
            )}
          </p>
        )}
        {stats?.pace?.limited === 'max-rate' && (
          <p className="text-xs text-muted">
            {t('playground.panel.stats.paceLimited', { clip: stats.pace.clip, speed: f.number(stats.pace.plannedSpeed, 2) })}
          </p>
        )}

        <Field label={t('range.panel.weapons.label')}>
          <ul className="grid grid-cols-2 gap-1.5">
            {WEAPONS.map((weapon, index) => {
              const active = stats?.weapon === weapon.id
              return (
                <li key={weapon.id}>
                  <button
                    type="button"
                    className={cn('flex w-full items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-left text-sm transition-colors', active ? 'border-accent bg-accent/15 text-fg' : 'border-line text-fg hover:bg-raised')}
                    onClick={() => requestWeapon(weapon.id)}
                  >
                    <span className="truncate">{text(weapon.label)}</span>
                    <Kbd keys={[String(index + 1)]} />
                  </button>
                </li>
              )
            })}
          </ul>
        </Field>

        <TrainingFields />

        <Field label={t('playground.panel.controls.label')}>
          <ul className="flex flex-col gap-1 text-sm text-fg">
            <li>{t('range.keys.look')}</li>
            <li>
              <Kbd keys={['W', 'A', 'S', 'D']} /> {t('playground.keys.move')} · <Kbd keys={['Shift']} /> {t('playground.keys.run')} · <Kbd keys={['Space']} /> {t('playground.keys.jump')}
            </li>
            <li className="text-xs text-muted">{t('range.keys.move')}</li>
            <li>
              {t('range.keys.fire')} · {t('range.keys.aim')} · <Kbd keys={['R']} /> {t('range.keys.reload')}
            </li>
            <li>
              <Kbd keys={['1', '…', '7']} /> {t('range.keys.weapon')} · {t('range.keys.wheel')} · <Kbd keys={['K']} /> {t('range.keys.melee')} · <Kbd keys={['T']} /> {t('range.keys.restart')}
            </li>
          </ul>
        </Field>

        <Field label={t('playground.panel.stats.label')}>
          {stats === null ? (
            <Skeleton className="h-24" />
          ) : (
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm tabular-nums">
              <dt className="text-muted">{t('range.panel.stats.score')}</dt>
              <dd>{stats.score.score}</dd>
              <dt className="text-muted">{t('range.panel.stats.accuracy')}</dt>
              <dd>
                {stats.score.hits} / {stats.score.shots} · {Math.round(stats.accuracy * 100)}%
              </dd>
              <dt className="text-muted">{t('range.panel.stats.downed')}</dt>
              <dd>{stats.score.downed}</dd>
              <dt className="text-muted">{t('range.panel.stats.kills')}</dt>
              <dd>{stats.score.kills}</dd>
              <dt className="text-muted">{t('range.panel.stats.deaths')}</dt>
              <dd>{stats.score.deaths}</dd>
              <dt className="text-muted">{t('range.panel.stats.bestRing')}</dt>
              <dd>{stats.score.bestRing}</dd>
              <dt className="text-muted">{t('range.panel.stats.time')}</dt>
              <dd>{f.number(stats.score.elapsedMs / 1000, 1)} s</dd>
              <dt className="text-muted">{t('playground.panel.stats.clip')}</dt>
              <dd>{stats.clip ?? '—'}</dd>
              <dt className="text-muted">{t('playground.panel.stats.fps')}</dt>
              <dd>{stats.fps}</dd>
              <dt className="text-muted">{t('playground.panel.timing.label')}</dt>
              <dd>
                <FrameTimingLine timing={stats.timing} onRestart={() => useRange.getState().game?.resetFrames()} />
              </dd>
            </dl>
          )}
        </Field>
      </div>
    </PanelShell>
  )
}

function TrainingFields() {
  const { t } = useTranslation('workspace')
  const bots = useSetting((settings) => settings.ui.range.bots)
  const invincible = useSetting((settings) => settings.ui.range.invincible)
  const patch = useSettingsStore((s) => s.patch)
  const set = (next: { bots?: boolean; invincible?: boolean }): void => {
    void patch({ ui: { range: next } }).catch(() => undefined)
  }
  return (
    <Field label={t('range.panel.training.label')}>
      <div className="flex flex-col gap-2">
        <Field layout="inline" label={t('range.panel.training.bots')} hint={t('range.panel.training.botsHint')}>
          <Switch checked={bots} onCheckedChange={(checked) => set({ bots: checked })} />
        </Field>
        <Field layout="inline" label={t('range.panel.training.invincible')}>
          <Switch checked={invincible} onCheckedChange={(checked) => set({ invincible: checked })} />
        </Field>
      </div>
    </Field>
  )
}
