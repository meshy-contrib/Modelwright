import type { ReactNode } from 'react'
import { Boxes, CircleCheck, Cloud, Hexagon, PackageOpen } from 'lucide-react'
import type { MainlandAvailability, Model3dProviderCatalog, Model3dProviderId } from '@shared/domain/provider'
import type { SecretSlot } from '@shared/domain/settings'
import { ErrorCallout, ProviderGuide } from '@/features/common'
import { useInvoke } from '@/hooks'
import { i18n, useText, useTranslation } from '@/i18n'
import { useProviderCatalogs, useProvidersStore, useSecretsStore, useSetting } from '@/stores'
import { Badge, RadioCards, Skeleton } from '@/ui'
import type { BadgeTone } from '@/ui'
import { KeyForm } from './KeyForm'
import { useProviderReadiness } from './readiness'
import { StepHeading } from './StepHeading'

const ICON: Record<Model3dProviderId, ReactNode> = {
  tripo: <Boxes aria-hidden />,
  meshy: <Hexagon aria-hidden />,
  hunyuan: <Cloud aria-hidden />,
  demo: <PackageOpen aria-hidden />
}

export function needsNoKey(catalog: Model3dProviderCatalog): boolean {
  return catalog.credentials.every((mode) => mode.slots.length === 0)
}

const MAINLAND_TONE: Record<MainlandAvailability, BadgeTone> = { direct: 'cyan', proxy: 'warning', unavailable: 'warning' }

/** From the catalog, for the region in use. undefined = not stated, or a relay address. */
function useMainland(): (catalog: Model3dProviderCatalog) => MainlandAvailability | undefined {
  const providers = useSetting((settings) => settings.model3d.providers)
  const statuses = useSecretsStore((state) => state.statuses)
  return (catalog) => {
    const own = providers[catalog.id]
    if (own.baseUrl !== null && own.baseUrl !== '') return undefined
    if (catalog.regions.length === 0) return catalog.mainlandChina
    const slots: SecretSlot[] = catalog.credentials.flatMap((mode) => mode.slots)
    const detected = statuses.find((row) => slots.includes(row.slot) && row.region !== null)?.region ?? null
    const wanted = own.region !== 'auto' ? own.region : detected
    const region = catalog.regions.find((row) => row.id === wanted) ?? (wanted === null ? catalog.regions[0] : undefined)
    return region === undefined ? undefined : (region.mainlandChina ?? catalog.mainlandChina)
  }
}

function MainlandBadge({ reach }: { reach: MainlandAvailability | undefined }) {
  const { t } = useTranslation('onboarding')
  if (reach === undefined) return null
  return (
    <Badge tone={MAINLAND_TONE[reach]} appearance="outline" size="sm">
      {t(`provider.mainland.${reach}`)}
    </Badge>
  )
}

function DemoPanel() {
  const { t } = useTranslation('onboarding')
  const demo = useInvoke('app:demoModels', undefined)
  const count = demo.data?.models.filter((model) => model.tier === 'lowpoly').length ?? 0
  return (
    <div className="flex flex-col gap-3">
      <p className="flex items-center gap-2 text-base text-success">
        <CircleCheck aria-hidden className="size-4 shrink-0" />
        {t('provider.demo.ready')}
      </p>
      <ul className="flex flex-col gap-2 text-base text-muted">
        {[count > 0 ? t('provider.demo.point1', { count }) : t('provider.demo.point1Plain'), t('provider.demo.point3')].map((point) => (
          <li key={point} className="flex gap-2.5">
            <span aria-hidden className="mt-2 size-1 shrink-0 rounded-full bg-subtle" />
            <span className="min-w-0">{point}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

export interface ProviderStepProps {
  chosen: Model3dProviderId
  onChoose: (provider: Model3dProviderId) => void
}

export function ProviderStep({ chosen, onChoose }: ProviderStepProps) {
  const { t } = useTranslation('onboarding')
  const text = useText()
  const catalogs = useProviderCatalogs()
  const catalogsError = useProvidersStore((state) => state.catalogsError)
  const readiness = useProviderReadiness()
  const mainland = useMainland()

  const heading = <StepHeading title={t('provider.title')} lead={t('provider.lead')} />

  if (catalogs === null) {
    return (
      <div className="flex flex-col gap-5">
        {heading}
        {catalogsError !== null ? (
          <ErrorCallout error={catalogsError} title={t('provider.loadFailed')} onRetry={() => void useProvidersStore.getState().loadCatalogs(true)} />
        ) : (
          <div className="grid grid-cols-[minmax(0,5fr)_minmax(0,6fr)] gap-4" aria-busy>
            <div className="flex flex-col gap-2">
              {[0, 1, 2, 3].map((row) => (
                <Skeleton key={row} className="h-[68px] rounded-md" />
              ))}
            </div>
            <Skeleton className="h-full min-h-48 rounded-lg" />
          </div>
        )}
      </div>
    )
  }

  const list = catalogs.model3d
  const current = list.find((catalog) => catalog.id === chosen) ?? list[0]

  return (
    <div className="flex flex-col gap-5">
      {heading}
      <div className="grid grid-cols-[minmax(0,5fr)_minmax(0,6fr)] items-start gap-4">
        <RadioCards<Model3dProviderId>
          columns={1}
          aria-label={t('provider.listLabel')}
          value={current?.id}
          onValueChange={onChoose}
          options={list.map((catalog) => ({
            value: catalog.id,
            title: text(catalog.label),
            description: i18n.exists(`onboarding:provider.tagline.${catalog.id}`) ? t(`provider.tagline.${catalog.id}`) : undefined,
            icon: ICON[catalog.id],
            badge: (
              <>
                {catalog.id === 'tripo' && (
                  <Badge tone="accent" size="sm">
                    {t('provider.recommended')}
                  </Badge>
                )}
                <MainlandBadge reach={mainland(catalog)} />
                {needsNoKey(catalog) ? (
                  <Badge tone="neutral" appearance="outline" size="sm">
                    {t('provider.noKey')}
                  </Badge>
                ) : readiness(catalog.id) === 'ready' ? (
                  <Badge tone="success" size="sm">
                    {t('provider.configured')}
                  </Badge>
                ) : (
                  readiness(catalog.id) === 'rejected' && (
                    <Badge tone="danger" size="sm">
                      {t('provider.keyRejected')}
                    </Badge>
                  )
                )}
              </>
            )
          }))}
        />

        {current !== undefined && (
          <section className="flex min-w-0 flex-col gap-4 rounded-lg border border-line bg-panel p-4">
            <header className="flex flex-col gap-1">
              <h2 className="text-lg font-semibold text-fg">{needsNoKey(current) ? t('provider.demo.title') : text(current.label)}</h2>
              <p className="text-sm text-subtle">
                {t('provider.supports')}
                {current.ops.map((op, index) => (
                  <span key={op} className="inline-block whitespace-nowrap">
                    {t(`common:op.${op}`)}
                    {index < current.ops.length - 1 && <span className="px-1">·</span>}
                  </span>
                ))}
              </p>
            </header>
            {needsNoKey(current) ? (
              <DemoPanel />
            ) : (
              <>
                <ProviderGuide catalog={current} variant="open" />
                <KeyForm key={current.id} catalog={current} />
              </>
            )}
          </section>
        )}
      </div>
    </div>
  )
}
