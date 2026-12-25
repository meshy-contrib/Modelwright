import type { JsonValue } from '@shared/common'
import type { CloudOp, ExtraParams, Model3dProviderCatalog } from '@shared/domain/provider'
import { useText, useTranslation } from '@/i18n'
import { Field, Input, NumberField, Section, Select, Switch } from '@/ui'
import type { SelectOption } from '@/ui'

const DEFAULT = '__default__'

export interface ExtrasFieldsProps {
  catalog: Model3dProviderCatalog
  op: CloudOp
  value: ExtraParams
  onChange: (next: ExtraParams) => void
}

/** Catalog `extras` of an op, by wire name. Default values are not sent unless the entry is `alwaysSent`. */
export function ExtrasFields({ catalog, op, value, onChange }: ExtrasFieldsProps) {
  const { t } = useTranslation('workspace')
  const text = useText()
  const specs = catalog.extras.filter((spec) => spec.op === op)
  if (specs.length === 0) return null
  const keptAtDefault = new Set(specs.filter((spec) => spec.alwaysSent === true).map((spec) => spec.key))

  const set = (key: string, next: JsonValue | undefined, fallback: JsonValue): void => {
    const { [key]: _removed, ...rest } = value
    onChange(next === undefined || (next === fallback && !keptAtDefault.has(key)) ? rest : { ...rest, [key]: next })
  }
  const changed = specs.filter((spec) => value[spec.key] !== undefined).length

  return (
    <Section title={t('cloud.extras.title')} summary={changed > 0 ? t('cloud.extras.changed', { count: changed }) : text(catalog.label)} defaultOpen={false}>
      <div className="flex flex-col gap-3">
        {specs.map((spec) => {
          const current = value[spec.key] ?? spec.default
          const hint = spec.note !== null ? text(spec.note) : undefined
          if (spec.type === 'boolean') {
            return (
              <Field key={spec.key} layout="inline" label={text(spec.label)} hint={hint}>
                <Switch checked={current === true} onCheckedChange={(checked) => set(spec.key, checked, spec.default)} />
              </Field>
            )
          }
          if (spec.type === 'enum') {
            const options: SelectOption[] = [
              ...(spec.default === null ? [{ value: DEFAULT, label: t('cloud.extras.providerDefault') }] : []),
              ...(spec.values ?? []).map((item) => ({ value: item, label: item }))
            ]
            return (
              <Field key={spec.key} label={text(spec.label)} hint={hint}>
                <Select size="sm" options={options} value={typeof current === 'string' ? current : DEFAULT} onValueChange={(next) => set(spec.key, next === DEFAULT ? undefined : next, spec.default)} />
              </Field>
            )
          }
          if (spec.type === 'string') {
            return (
              <Field key={spec.key} label={text(spec.label)} hint={hint}>
                <Input
                  size="sm"
                  value={typeof current === 'string' ? current : ''}
                  placeholder={t('cloud.extras.providerDefault')}
                  onChange={(event) => set(spec.key, event.currentTarget.value === '' ? undefined : event.currentTarget.value, spec.default)}
                />
              </Field>
            )
          }
          return (
            <Field key={spec.key} label={text(spec.label)} hint={hint}>
              <NumberField
                size="sm"
                allowEmpty
                step={Number.isInteger(spec.default) || spec.default === null ? 1 : 0.01}
                value={typeof current === 'number' ? current : null}
                placeholder={t('cloud.extras.providerDefault')}
                onValueChange={(next) => set(spec.key, next ?? undefined, spec.default)}
              />
            </Field>
          )
        })}
      </div>
    </Section>
  )
}
