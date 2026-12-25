import type { Model3dProviderId } from '@shared/domain/provider'
import { useText, useTranslation } from '@/i18n'
import { useModel3dCatalog } from '@/stores'
import { Badge } from '@/ui'
import type { BadgeProps, BadgeTone } from '@/ui'

const TONE: Record<Model3dProviderId, BadgeTone> = { tripo: 'accent', meshy: 'cyan', hunyuan: 'info', demo: 'neutral' }

export interface ProviderBadgeProps extends Pick<BadgeProps, 'appearance' | 'size'> {
  provider: Model3dProviderId
}

export function ProviderBadge({ provider, appearance = 'outline', size = 'sm' }: ProviderBadgeProps) {
  const { t } = useTranslation('common')
  const text = useText()
  const catalog = useModel3dCatalog(provider)
  return (
    <Badge tone={TONE[provider]} appearance={appearance} size={size}>
      {catalog !== undefined ? text(catalog.label) : t(`provider.model3d.${provider}`)}
    </Badge>
  )
}
