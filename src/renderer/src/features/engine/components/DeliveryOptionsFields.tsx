import type { ReactNode } from 'react'
import type { DeliveryOptions, ServiceLevel } from '@shared/domain/engine'
import { useTranslation } from '@/i18n'
import { Checkbox, Field, Select, Switch, cn } from '@/ui'
import type { SelectOption } from '@/ui'
import { COLLIDER_MODES, TEXTURE_SIZES } from '../model'

type Collider = DeliveryOptions['collider']

export interface DeliveryOptionsFieldsProps {
  value: DeliveryOptions
  onChange: (patch: Partial<DeliveryOptions>) => void
  /** `page` = one setting per row with explanation, `dialog` = two columns. */
  layout: 'page' | 'dialog'
  /** Level of the target project. */
  level?: ServiceLevel | null
  disabled?: boolean
}

function GroupTitle({ children, note }: { children: ReactNode; note?: ReactNode }) {
  return (
    <div className="flex min-w-0 items-baseline gap-2">
      <h4 className="shrink-0 text-sm font-semibold text-muted">{children}</h4>
      {note !== undefined && note !== null && <span className="min-w-0 truncate text-sm text-subtle">{note}</span>}
    </div>
  )
}

export function DeliveryOptionsFields({ value, onChange, layout, level = null, disabled = false }: DeliveryOptionsFieldsProps) {
  const { t } = useTranslation('engine')
  const page = layout === 'page'
  const size = page ? 'md' : 'sm'
  const needsPlugin = level === 'A0'

  const colliders: SelectOption<Collider>[] = COLLIDER_MODES.map((mode) => ({
    value: mode,
    label: t(`options.collider.${mode}`),
    description: page && (mode === 'auto' || mode === 'project') ? t(`options.colliderHint.${mode}`) : undefined
  }))

  const sizes = new Set<number>(TEXTURE_SIZES)
  if (value.textureMaxSize !== null) sizes.add(value.textureMaxSize)
  const textureSizes: SelectOption[] = [
    { value: 'auto', label: t('options.textureAuto') },
    ...[...sizes].sort((a, b) => a - b).map((px) => ({ value: String(px), label: t('options.texturePx', { size: px }) }))
  ]

  const hint = (key: string): string | undefined => (page ? t(key) : undefined)
  const row = 'min-h-8'

  return (
    <div className={cn('flex min-w-0 flex-col', page ? 'gap-4' : 'gap-3')}>
      <section className={cn('flex min-w-0 flex-col', page ? 'gap-2.5' : 'gap-2')}>
        <GroupTitle note={page || needsPlugin ? t('options.group.importNote') : undefined}>{t('options.group.import')}</GroupTitle>
        <div className={cn('grid min-w-0', page ? 'grid-cols-1 gap-2.5' : 'grid-cols-2 gap-x-6 gap-y-2')}>
          <Field layout="inline" label={t('options.colliderLabel')} disabled={disabled} className={row}>
            <Select<Collider>
              size={size}
              className={page ? 'w-40' : 'w-36'}
              align="end"
              options={colliders}
              value={value.collider}
              onValueChange={(collider) => onChange({ collider })}
            />
          </Field>
          <Field layout="inline" label={t('options.textureLabel')} hint={hint('options.textureWhat')} disabled={disabled} className={row}>
            <Select
              size={size}
              className={page ? 'w-40' : 'w-36'}
              align="end"
              options={textureSizes}
              value={value.textureMaxSize === null ? 'auto' : String(value.textureMaxSize)}
              onValueChange={(next) => onChange({ textureMaxSize: next === 'auto' ? null : Number(next) })}
            />
          </Field>
          <Field layout="inline" label={t('options.lodGroup')} hint={hint('options.lodGroupWhat')} disabled={disabled} className={row}>
            <Switch checked={value.lodGroup} onCheckedChange={(lodGroup) => onChange({ lodGroup })} />
          </Field>
          <Field layout="inline" label={t('options.staticFlags')} hint={hint('options.staticFlagsWhat')} disabled={disabled} className={row}>
            <Switch checked={value.staticFlags} onCheckedChange={(staticFlags) => onChange({ staticFlags })} />
          </Field>
        </div>
      </section>

      <section className={cn('flex min-w-0 flex-col', page ? 'gap-2.5' : 'gap-2')}>
        <GroupTitle note={needsPlugin ? t('options.group.importNote') : page || level === 'A1' ? t('options.group.liveNote') : undefined}>{t('options.group.live')}</GroupTitle>
        <div className={cn('grid min-w-0', page ? 'grid-cols-1 gap-2.5' : 'grid-cols-2 gap-x-6 gap-y-2')}>
          <Field layout="inline" label={t('options.placeInScene')} disabled={disabled} className={row}>
            <Switch checked={value.placeInScene} onCheckedChange={(placeInScene) => onChange({ placeInScene })} />
          </Field>
          <Field layout="inline" label={t('options.playground')} hint={hint('options.playgroundWhat')} disabled={disabled} className={row}>
            <Switch checked={value.playground === true} onCheckedChange={(playground) => onChange({ playground })} />
          </Field>
          <Field layout="inline" label={t('options.focusEditor')} disabled={disabled} className={row}>
            <Switch checked={value.focusEditor} onCheckedChange={(focusEditor) => onChange({ focusEditor })} />
          </Field>
          {!page && value.playground === true && (
            <p className="col-span-2 text-sm text-subtle">{t('options.playgroundSteps')}</p>
          )}
          <Field label={t('options.after')} disabled={disabled} className={cn(!page && 'col-span-2')}>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
              <Checkbox checked={value.select} onCheckedChange={(checked) => onChange({ select: checked === true })} label={t('options.select')} />
              <Checkbox checked={value.ping} onCheckedChange={(checked) => onChange({ ping: checked === true })} label={t('options.ping')} />
              <Checkbox checked={value.frame} onCheckedChange={(checked) => onChange({ frame: checked === true })} label={t('options.frame')} />
            </div>
          </Field>
        </div>
      </section>
    </div>
  )
}
