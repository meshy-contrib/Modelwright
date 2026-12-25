import { useEffect } from 'react'
import { useLocation, useSearchParams } from 'react-router'
import { MODEL3D_PROVIDER_IDS } from '@shared/domain/provider'
import type { Model3dProviderId } from '@shared/domain/provider'
import { ErrorCallout } from '@/features/common'
import { useText, useTranslation } from '@/i18n'
import { useProvidersStore, useSetting } from '@/stores'
import { Field, SegmentedControl, Skeleton, StatusDot } from '@/ui'
import { Group, Row, ScreenHeader } from '../components/layout'
import { saveSettings } from '../lib/save'
import { ProviderCard } from './ProviderCard'

export function ProvidersScreen() {
  const { t } = useTranslation('settings')
  const text = useText()
  const catalogs = useProvidersStore((s) => s.catalogs)
  const catalogsError = useProvidersStore((s) => (s.catalogsStatus === 'error' ? s.catalogsError : null))
  const statuses = useProvidersStore((s) => s.statuses)
  const statusError = useProvidersStore((s) => (s.statusState === 'error' ? s.statusError : null))
  const statusKnown = useProvidersStore((s) => s.statusState === 'ready' || s.statuses.length > 0)
  const defaultProvider = useSetting((s) => s.model3d.defaultProvider)

  const [params] = useSearchParams()
  const wanted = params.get('provider')
  const visit = useLocation().key
  const loaded = catalogs !== null
  useEffect(() => {
    if (wanted === null || !loaded) return
    // after the page has scrolled the section to the top
    const frame = requestAnimationFrame(() => document.getElementById(`provider-${wanted}`)?.scrollIntoView({ block: 'start' }))
    return () => cancelAnimationFrame(frame)
  }, [wanted, visit, loaded])

  const statusOf = (id: Model3dProviderId) => statuses.find((row) => row.ref.family === 'model3d' && row.ref.id === id)
  const providers = catalogs === null ? [] : MODEL3D_PROVIDER_IDS.flatMap((id) => catalogs.model3d.filter((catalog) => catalog.id === id))

  return (
    <div>
      <ScreenHeader title={t('providers.title')} description={t('providers.description')} />

      {catalogsError !== null && (
        <ErrorCallout error={catalogsError} title={t('loading.catalogsFailed')} onRetry={() => void useProvidersStore.getState().loadCatalogs(true)} className="mb-5" />
      )}
      {statusError !== null && (
        <ErrorCallout error={statusError} title={t('loading.statusFailed')} onRetry={() => void useProvidersStore.getState().refreshStatus()} className="mb-5" />
      )}

      {catalogs === null && catalogsError === null && (
        <div className="flex flex-col gap-4" aria-busy>
          <Skeleton className="h-16 rounded-lg" />
          <Skeleton className="h-64 rounded-lg" />
          <Skeleton className="h-64 rounded-lg" />
        </div>
      )}

      {catalogs !== null && (
        <>
          <Group>
            <Row>
              <Field layout="inline" label={t('providers.default.title')} hint={t('providers.default.hint')}>
                <SegmentedControl<Model3dProviderId>
                  aria-label={t('providers.default.label')}
                  value={defaultProvider}
                  options={providers.map((catalog) => ({
                    value: catalog.id,
                    label: statusOf(catalog.id)?.keyRejected ? (
                      <span className="inline-flex items-center gap-1.5">
                        {text(catalog.label)}
                        <StatusDot tone="warning" role="img" aria-label={t('state.keyRejected')} title={t('state.keyRejected')} />
                      </span>
                    ) : (
                      text(catalog.label)
                    ),
                    disabled: statusKnown && statusOf(catalog.id)?.configured !== true && catalog.id !== defaultProvider
                  }))}
                  onValueChange={(next) => {
                    if (next !== defaultProvider) void saveSettings({ model3d: { defaultProvider: next } })
                  }}
                />
              </Field>
            </Row>
          </Group>

          <div className="flex flex-col gap-4">
            {providers.map((catalog) => (
              <ProviderCard key={catalog.id} catalog={catalog} status={statusOf(catalog.id)} isDefault={catalog.id === defaultProvider} />
            ))}
          </div>
        </>
      )}
    </div>
  )
}
