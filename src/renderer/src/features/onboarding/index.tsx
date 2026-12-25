// First-run onboarding (`/onboarding`): 欢迎 -> 选择生成服务 -> 连接 Unity（可跳过） -> 完成
// Ends with `ui.onboardingCompleted`. "跳过" keeps a provider that is set up, else the offline demo provider.

import { useState } from 'react'
import { ArrowLeft, ArrowRight, Check } from 'lucide-react'
import { useNavigate } from 'react-router'
import type { AppError } from '@shared/common'
import type { Model3dProviderId } from '@shared/domain/provider'
import { useAsyncCallback } from '@/hooks'
import { useTranslation } from '@/i18n'
import { ROUTES } from '@/lib/paths'
import { presentError } from '@/lib/present-error'
import { useProviderCatalogs, useSettingsStore } from '@/stores'
import { Button, cn } from '@/ui'
import { FinishStep } from './FinishStep'
import { ProviderStep, needsNoKey } from './ProviderStep'
import { useProviderReadiness } from './readiness'
import { UnityStep } from './UnityStep'
import { WelcomeStep } from './WelcomeStep'

const STEPS = ['welcome', 'provider', 'unity', 'finish'] as const
type StepId = (typeof STEPS)[number]

const DEMO: Model3dProviderId = 'demo'

function Stepper({ current, onGo }: { current: StepId; onGo: (step: StepId) => void }) {
  const { t } = useTranslation('onboarding')
  const at = STEPS.indexOf(current)
  return (
    <nav aria-label={t('step.label')}>
      <ol className="flex items-center justify-center gap-2.5">
        {STEPS.map((id, index) => {
          const state = index < at ? 'done' : index === at ? 'current' : 'todo'
          const body = (
            <>
              <span
                className={cn(
                  'flex size-5 shrink-0 items-center justify-center rounded-full text-xs leading-none font-semibold tabular-nums transition-colors duration-150',
                  state === 'done' && 'bg-accent/25 text-accent-text',
                  state === 'current' && 'bg-accent-solid text-accent-fg',
                  state === 'todo' && 'bg-hover text-subtle'
                )}
              >
                {state === 'done' ? <Check aria-hidden className="size-3" strokeWidth={3} /> : index + 1}
              </span>
              <span className={cn('whitespace-nowrap', state === 'current' ? 'text-fg' : state === 'done' ? 'text-muted' : 'text-subtle')}>{t(`step.${id}`)}</span>
              {id === 'unity' && <span className="text-xs whitespace-nowrap text-subtle">{t('step.optional')}</span>}
            </>
          )
          return (
            <li key={id} className="flex items-center gap-2.5" aria-current={state === 'current' ? 'step' : undefined}>
              {index > 0 && <span aria-hidden className={cn('h-px w-9', index <= at ? 'bg-accent/50' : 'bg-line-strong')} />}
              {state === 'done' ? (
                <button type="button" onClick={() => onGo(id)} className="flex cursor-default items-center gap-2 rounded-sm text-base hover:[&>span:nth-child(2)]:text-fg">
                  {body}
                </button>
              ) : (
                <span className="flex items-center gap-2 text-base">{body}</span>
              )}
            </li>
          )
        })}
      </ol>
    </nav>
  )
}

export default function OnboardingPage() {
  const { t } = useTranslation('onboarding')
  const navigate = useNavigate()
  const [step, setStep] = useState<StepId>('welcome')
  const [picked, setPicked] = useState<Model3dProviderId | null>(null)
  const [committed, setCommitted] = useState<Model3dProviderId | null>(null)
  const [rights, setRights] = useState(() => useSettingsStore.getState().settings?.defaults.contentRightsAcknowledged ?? false)

  const catalogs = useProviderCatalogs()
  const readiness = useProviderReadiness()
  const isReady = (id: Model3dProviderId): boolean => readiness(id) === 'ready'

  const list = catalogs?.model3d ?? []
  const preset = list.find((catalog) => !needsNoKey(catalog) && isReady(catalog.id))?.id ?? list[0]?.id ?? DEMO
  const chosen = picked ?? committed ?? preset
  const chosenReady = isReady(chosen)

  const at = STEPS.indexOf(step)
  const goHome = (): void => void navigate(ROUTES.home, { replace: true })
  const failed = (error: AppError): void => {
    presentError(error, { title: t('nav.failed') })
  }

  const advance = useAsyncCallback(
    async (): Promise<StepId | 'home'> => {
      const settings = useSettingsStore.getState()
      if (step === 'provider') {
        await settings.patch({ model3d: { defaultProvider: chosen } })
        setCommitted(chosen)
      }
      if (step === 'finish') {
        const provider = committed !== null && isReady(committed) ? committed : DEMO
        await settings.patch({
          model3d: { defaultProvider: provider },
          ...(rights ? { defaults: { contentRightsAcknowledged: true } } : {}),
          ui: { onboardingCompleted: true }
        })
        return 'home'
      }
      return STEPS[at + 1] ?? 'finish'
    },
    { onSuccess: (next) => (next === 'home' ? goHome() : setStep(next)), onError: failed }
  )

  const kept = picked === DEMO ? null : ([chosen, committed].find((id) => id !== null && id !== DEMO && isReady(id)) ?? null)
  const skip = useAsyncCallback(
    () =>
      useSettingsStore.getState().patch({
        model3d: { defaultProvider: kept ?? DEMO },
        ...(rights ? { defaults: { contentRightsAcknowledged: true } } : {}),
        ui: { onboardingCompleted: true }
      }),
    { onSuccess: goHome, onError: failed }
  )

  const blocked = step === 'provider' && !chosenReady

  return (
    <div className="flex size-full flex-col">
      <div className="shrink-0 px-8 pt-1 pb-4">
        <Stepper current={step} onGo={setStep} />
      </div>

      {/* stable gutter: steps keep their place when the scrollbar appears */}
      <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable_both-edges]">
        <div className="mx-auto flex min-h-full w-full max-w-[960px] flex-col px-8 pt-3 pb-8">
          {step === 'welcome' && <WelcomeStep />}
          {step === 'provider' && <ProviderStep chosen={chosen} onChoose={setPicked} />}
          {step === 'unity' && <UnityStep onDone={() => setStep('finish')} />}
          {step === 'finish' && <FinishStep provider={committed !== null && isReady(committed) ? committed : DEMO} rights={rights} onRightsChange={setRights} onEdit={setStep} />}
        </div>
      </div>

      <footer className="shrink-0 border-t border-line bg-raised/70">
        <div className="mx-auto flex w-full max-w-[960px] items-center gap-2.5 px-8 py-3">
          <Button variant="ghost" loading={skip.loading} aria-disabled={advance.loading || undefined} onClick={() => void skip.run()}>
            {t(kept !== null ? 'nav.skipKeep' : 'nav.skipDemo')}
          </Button>
          <span className="flex-1" />
          {blocked && (
            <span className="min-w-0 truncate text-sm text-subtle">
              {t(readiness(chosen) === 'rejected' ? 'nav.keyRejected' : 'nav.needsKey')}
            </span>
          )}
          {at > 0 && (
            <Button variant="secondary" leadingIcon={<ArrowLeft aria-hidden />} onClick={() => setStep(STEPS[at - 1] ?? 'welcome')}>
              {t('nav.back')}
            </Button>
          )}
          <Button
            variant={step === 'finish' ? 'gradient' : 'primary'}
            trailingIcon={step === 'finish' ? undefined : <ArrowRight aria-hidden />}
            loading={advance.loading}
            aria-disabled={blocked || skip.loading || undefined}
            onClick={() => void advance.run()}
          >
            {t(step === 'finish' ? 'nav.start' : 'nav.next')}
          </Button>
        </div>
      </footer>
    </div>
  )
}
