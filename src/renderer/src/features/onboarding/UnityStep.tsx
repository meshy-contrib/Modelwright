import { useTranslation } from '@/i18n'
import { ConnectUnityCard } from '@/features/engine/connect/ConnectUnityCard'
import { StepHeading } from './StepHeading'

export function UnityStep({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation('onboarding')
  return (
    <div className="flex flex-col gap-5">
      <StepHeading title={t('unity.title')} lead={t('unity.lead')} />
      <ConnectUnityCard purpose="default" onLater={onDone} />
    </div>
  )
}
