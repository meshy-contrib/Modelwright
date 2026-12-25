import type { ReactNode } from 'react'
import { ChevronDown, KeyRound, RefreshCw, TriangleAlert } from 'lucide-react'
import { useNavigate } from 'react-router'
import { MODEL3D_PROVIDER_IDS } from '@shared/domain/provider'
import type { Model3dProviderId } from '@shared/domain/provider'
import { useFormat, useText, useTranslation } from '@/i18n'
import { settingsPath } from '@/lib/paths'
import { presentError } from '@/lib/present-error'
import { useActiveProviderId, useBalance, useModel3dCatalog, useModel3dStatus, useProviderCatalogs, useProvidersStore, useSettingsStore } from '@/stores'
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Spinner
} from '@/ui'

export function ProviderChip() {
  const { t } = useTranslation('shell')
  const { t: tc } = useTranslation('common')
  const f = useFormat()
  const text = useText()
  const navigate = useNavigate()
  const provider = useActiveProviderId()
  const catalog = useModel3dCatalog(provider)
  const status = useModel3dStatus(provider)
  const entry = useBalance(provider)
  const catalogs = useProviderCatalogs()
  const statuses = useProvidersStore((s) => s.statuses)

  if (provider === null) return null

  const nameOf = (id: Model3dProviderId): string => {
    const label = catalogs?.model3d.find((c) => c.id === id)?.label
    return label !== undefined ? text(label) : tc(`provider.model3d.${id}`)
  }
  const isConfigured = (id: Model3dProviderId): boolean => statuses.some((row) => row.ref.family === 'model3d' && row.ref.id === id && row.configured)

  const needsNoKey = catalog !== undefined && catalog.credentials.every((mode) => mode.slots.length === 0)
  const hasBalanceApi = catalog?.balance !== false && entry.supported
  const unit = entry.balance?.unit ?? catalog?.pricing.unit ?? 'credits'

  let detail: ReactNode = null
  if (status !== undefined && !status.configured) {
    // below 1280 px the text shrinks to a warning icon
    detail = (
      <span className="flex items-center text-warning">
        <span className="max-[1279px]:sr-only">{t('provider.notConfigured')}</span>
        <TriangleAlert aria-hidden className="hidden size-3.5 max-[1279px]:block" />
      </span>
    )
  } else if (entry.balance !== null) {
    detail = <span className="text-fg tabular-nums">{f.credits(entry.balance.available, unit)}</span>
  } else if (status !== undefined && !hasBalanceApi) {
    detail = needsNoKey ? <span className="text-subtle max-[1279px]:sr-only">{t('provider.noKeyNeeded')}</span> : null
  } else if (entry.error !== null) {
    detail = <span className="text-subtle max-[1279px]:sr-only">{t('provider.balanceFailed')}</span>
  } else if (entry.loading) {
    detail = <Spinner size="xs" className="text-subtle" />
  }

  const refresh = (): void => void useProvidersStore.getState().refreshBalance(provider, true)
  const choose = (next: Model3dProviderId): void => {
    if (!isConfigured(next)) {
      void navigate(settingsPath('providers', next))
      return
    }
    if (next === provider) return
    useSettingsStore
      .getState()
      .patch({ model3d: { defaultProvider: next } })
      .catch((thrown: unknown) => presentError(thrown, { title: t('provider.switchFailed') }))
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="app-no-drag max-w-64 min-w-0 gap-2 px-2"
          trailingIcon={<ChevronDown aria-hidden className="size-3! text-subtle" />}
        >
          <span className="truncate text-fg">{nameOf(provider)}</span>
          {detail !== null && <span className="flex shrink-0 items-center">{detail}</span>}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-64">
        <DropdownMenuLabel>{t('provider.choose')}</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={provider} onValueChange={(next) => choose(next as Model3dProviderId)}>
          {MODEL3D_PROVIDER_IDS.map((id) => {
            const usable = isConfigured(id)
            return (
              <DropdownMenuRadioItem key={id} value={id}>
                <span className="flex items-center justify-between gap-3">
                  <span className="truncate">{nameOf(id)}</span>
                  {!usable && <span className="shrink-0 text-xs text-subtle">{t('provider.needsKey')}</span>}
                </span>
              </DropdownMenuRadioItem>
            )
          })}
        </DropdownMenuRadioGroup>
        {hasBalanceApi && status?.configured === true && (
          <>
            <DropdownMenuSeparator />
            <div className="flex flex-col gap-0.5 px-2 py-1.5">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-sm text-muted">{t('provider.balance')}</span>
                <span className="text-md font-semibold text-fg tabular-nums">
                  {entry.balance !== null ? f.credits(entry.balance.available, unit) : entry.error !== null ? t('provider.balanceFailed') : '—'}
                </span>
              </div>
              {entry.balance !== null && (
                <span className="text-xs text-subtle">
                  {[
                    entry.balance.frozen !== null && entry.balance.frozen > 0 ? t('provider.frozen', { amount: f.credits(entry.balance.frozen, unit) }) : null,
                    t('provider.updated', { time: f.relativeTime(entry.balance.fetchedAt) })
                  ]
                    .filter((part) => part !== null)
                    .join(' · ')}
                </span>
              )}
            </div>
            <DropdownMenuItem
              icon={entry.loading ? <Spinner size="sm" /> : <RefreshCw aria-hidden />}
              disabled={entry.loading}
              onSelect={(event) => {
                event.preventDefault()
                refresh()
              }}
            >
              {t('provider.refresh')}
            </DropdownMenuItem>
          </>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem icon={<KeyRound aria-hidden />} onSelect={() => void navigate(settingsPath('providers'))}>
          {t('provider.manage')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
