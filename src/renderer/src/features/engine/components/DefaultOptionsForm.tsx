// 默认发送选项, saved on change.

import { useEffect, useRef, useState } from 'react'
import { Check } from 'lucide-react'
import type { DeliveryOptions } from '@shared/domain/engine'
import { useTranslation } from '@/i18n'
import { presentError } from '@/lib/present-error'
import { useSetting, useSettingsStore } from '@/stores'
import { Spinner } from '@/ui'
import { DeliveryOptionsFields } from './DeliveryOptionsFields'

export function DefaultOptionsForm() {
  const { t } = useTranslation('engine')
  const options = useSetting((s) => s.unity.delivery)
  const [saving, setSaving] = useState(0)
  const [saved, setSaved] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current)
    },
    []
  )

  const change = (patch: Partial<DeliveryOptions>): void => {
    setSaving((n) => n + 1)
    setSaved(false)
    useSettingsStore
      .getState()
      .patch({ unity: { delivery: patch } })
      .then(
        () => {
          setSaved(true)
          if (timer.current !== null) clearTimeout(timer.current)
          timer.current = setTimeout(() => setSaved(false), 2000)
        },
        (thrown: unknown) => presentError(thrown, { title: t('options.saveFailed'), id: 'engine-options' })
      )
      .finally(() => setSaving((n) => n - 1))
  }

  return (
    <section className="flex min-w-0 shrink-0 flex-col rounded-lg border border-line bg-panel" aria-labelledby="engine-options-title">
      <header className="flex flex-col gap-0.5 px-4 pt-3.5 pb-3">
        <div className="flex items-center gap-2">
          <h2 id="engine-options-title" className="text-md font-semibold text-fg">
            {t('options.title')}
          </h2>
          <span className="flex-1" />
          <span className="flex h-4 items-center gap-1 text-xs text-subtle" aria-live="polite">
            {saving > 0 ? (
              <Spinner size="xs" />
            ) : saved ? (
              <>
                <Check aria-hidden className="size-3 text-success" />
                {t('options.saved')}
              </>
            ) : null}
          </span>
        </div>
        <p className="text-sm text-subtle">{t('options.intro')}</p>
      </header>
      <div className="border-t border-line px-4 py-3.5">
        <DeliveryOptionsFields value={options} onChange={change} layout="page" />
      </div>
    </section>
  )
}
