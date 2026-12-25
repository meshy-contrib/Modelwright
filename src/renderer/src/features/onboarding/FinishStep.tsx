import type { ReactNode } from 'react'
import { Gamepad2, Sparkles } from 'lucide-react'
import type { Model3dProviderId } from '@shared/domain/provider'
import { editorName, serviceLevelOf } from '@/features/home/lib/unity'
import { useText, useTranslation } from '@/i18n'
import { findProject, useAutomaticDelivery, useConnectedEditors, useModel3dCatalog, useUnityProjects } from '@/stores'
import { Button, Checkbox } from '@/ui'
import { needsNoKey } from './ProviderStep'
import { StepHeading } from './StepHeading'

function SummaryRow({ icon, label, value, detail, onEdit, editLabel }: { icon: ReactNode; label: string; value: ReactNode; detail: ReactNode; onEdit: () => void; editLabel: string }) {
  return (
    <div className="flex items-center gap-3 px-4 py-3">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-hover text-muted [&_svg]:size-[18px]">{icon}</span>
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="text-sm text-subtle">{label}</span>
        <span className="flex min-w-0 items-baseline gap-2">
          <span className="min-w-0 truncate text-md font-semibold text-fg">{value}</span>
          <span className="min-w-0 truncate text-sm text-muted">{detail}</span>
        </span>
      </div>
      <Button size="sm" variant="ghost" onClick={onEdit}>
        {editLabel}
      </Button>
    </div>
  )
}

export interface FinishStepProps {
  provider: Model3dProviderId
  rights: boolean
  onRightsChange: (acknowledged: boolean) => void
  onEdit: (step: 'provider' | 'unity') => void
}

export function FinishStep({ provider, rights, onRightsChange, onEdit }: FinishStepProps) {
  const { t } = useTranslation('onboarding')
  const text = useText()
  const catalog = useModel3dCatalog(provider)
  const projects = useUnityProjects()
  const editors = useConnectedEditors()
  // default target, else the project of the only open editor
  const project = findProject(projects, useAutomaticDelivery().path)
  const editor = project !== undefined ? editorName(project.editor) : null

  return (
    <div className="mx-auto flex w-full max-w-[680px] flex-col gap-5">
      <StepHeading title={t('finish.title')} lead={t('finish.lead')} />

      <section className="flex flex-col divide-y divide-line rounded-lg border border-line bg-panel">
        <SummaryRow
          icon={<Sparkles aria-hidden />}
          label={t('finish.provider')}
          value={catalog !== undefined ? text(catalog.label) : t(`common:provider.model3d.${provider}`)}
          detail={t(catalog !== undefined && needsNoKey(catalog) ? 'finish.providerDemo' : 'finish.providerKeyed')}
          onEdit={() => onEdit('provider')}
          editLabel={t('finish.change')}
        />
        <SummaryRow
          icon={<Gamepad2 aria-hidden />}
          label={t('finish.unity')}
          value={project?.name ?? <span className="font-normal text-muted">{t('finish.unityNone')}</span>}
          detail={
            project !== undefined
              ? [editor !== null ? t(`unity.project.${editor.flavor}`, { version: editor.version }) : null, t(`common:delivery.level.${serviceLevelOf(project, editors)}`)]
                  .filter((part) => part !== null)
                  .join(' · ')
              : null
          }
          onEdit={() => onEdit('unity')}
          editLabel={t('finish.change')}
        />
      </section>

      <section className="flex flex-col gap-2.5 rounded-lg border border-line bg-panel p-4">
        <h2 className="text-sm text-subtle">{t('finish.rights.title')}</h2>
        <Checkbox checked={rights} onCheckedChange={(next) => onRightsChange(next === true)} label={t('finish.rights.label')} description={t('finish.rights.description')} />
        {!rights && <p className="pl-6 text-sm text-subtle">{t('finish.rights.later')}</p>}
      </section>
    </div>
  )
}
