// Asks for a format when the project cannot take the planned one: no glTF importer, a rigged asset without FBX, or a
// pinned FBX that does not exist yet.

import type { ReactNode } from 'react'
import { Bone, CloudUpload, FileBox, PackagePlus } from 'lucide-react'
import type { AskDecision, FormatChoice, UnityProject } from '@shared/domain/engine'
import type { Model3dProviderId } from '@shared/domain/provider'
import { useFormat, useText, useTranslation } from '@/i18n'
import { useModel3dCatalog } from '@/stores'
import { Badge, Checkbox, RadioCards } from '@/ui'
import type { RadioCardOption } from '@/ui'
import { rememberedFormat } from '../model'

const CHOICE_ICON: Record<FormatChoice, ReactNode> = {
  'install-gltfast': <PackagePlus aria-hidden />,
  'cloud-fbx': <CloudUpload aria-hidden />,
  'local-obj': <FileBox aria-hidden />,
  'glb-generic': <Bone aria-hidden />
}

export function initialChoice(decision: AskDecision): FormatChoice | null {
  return decision.recommended === 'cloud-fbx' ? null : decision.recommended
}

export interface FormatQuestionProps {
  decision: AskDecision
  value: FormatChoice | null
  onValueChange: (choice: FormatChoice) => void
  project: UnityProject | null
  connected: boolean
  /** null = unknown */
  convertCredits: number | null
  convertProvider: Model3dProviderId | null
  remember: boolean
  onRememberChange: (remember: boolean) => void
  disabled: boolean
  hideReason?: boolean
}

export function FormatQuestion({
  decision,
  value,
  onValueChange,
  project,
  connected,
  convertCredits,
  convertProvider,
  remember,
  onRememberChange,
  disabled,
  hideReason = false
}: FormatQuestionProps) {
  const { t } = useTranslation('engine')
  const f = useFormat()
  const text = useText()
  const reason = text(decision.reason)
  const dropped = decision.dropped !== undefined ? text(decision.dropped.reason) : ''
  const gltfast = project?.gltfImporter.recommendedGltfast ?? null
  const providerCatalog = useModel3dCatalog(convertProvider)
  const providerName = convertProvider === null ? null : providerCatalog !== undefined ? text(providerCatalog.label) : t(`common:provider.model3d.${convertProvider}`)

  // next to "GLB as it is", converting is about a Humanoid rig
  const aboutRig =
    decision.options.includes('glb-generic') ||
    (decision.options.includes('install-gltfast') && decision.options.includes('cloud-fbx') && !decision.options.includes('local-obj'))
  const free = (
    <Badge size="sm" tone="success" appearance="outline">
      {t('common:cost.free')}
    </Badge>
  )

  const options: RadioCardOption<FormatChoice>[] = decision.options.map((option) => {
    let title: string
    let description: string
    let badge: ReactNode = null
    if (option === 'install-gltfast') {
      title = gltfast !== null ? t('question.install.titleVersion', { version: gltfast }) : t('question.install.title')
      description = t(connected ? 'question.install.live' : 'question.install.offline')
      if (aboutRig) description = `${description}${t('question.install.rig')}`
      badge = free
    } else if (option === 'cloud-fbx') {
      title = t('question.cloud.title')
      if (aboutRig) description = providerName !== null ? t('question.cloud.rigBy', { provider: providerName }) : t('question.cloud.rig')
      else description = providerName !== null ? t('question.cloud.descriptionBy', { provider: providerName }) : t('question.cloud.description')
      badge = (
        <Badge size="sm" tone="warning" appearance="outline">
          {convertCredits !== null ? `≈ ${f.credits(convertCredits)}` : t('question.cloud.costUnknown')}
        </Badge>
      )
    } else if (option === 'glb-generic') {
      title = t('question.glb.title')
      description = t('question.glb.description')
      badge = free
    } else {
      title = t('question.obj.title')
      description = t('question.obj.description')
      badge = free
    }
    return {
      value: option,
      icon: CHOICE_ICON[option],
      title,
      description,
      badge: (
        <>
          {decision.recommended === option && decision.options.length > 1 && (
            <Badge size="sm" tone="accent">
              {t('question.recommended')}
            </Badge>
          )}
          {badge}
        </>
      )
    }
  })

  // glTFast installation is not a format to remember
  const remembered = value !== null ? rememberedFormat(value) : null
  const rememberable = project !== null && remembered !== null

  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      {!hideReason && (reason !== '' || dropped !== '') && (
        <div className="flex min-w-0 flex-col gap-0.5">
          {reason !== '' && <p className="text-base text-fg">{reason}</p>}
          {dropped !== '' && (
            <p className="text-sm text-muted">{dropped}</p>
          )}
        </div>
      )}
      <RadioCards
        columns={1}
        size="sm"
        options={options}
        value={value ?? undefined}
        onValueChange={onValueChange}
        disabled={disabled}
        aria-label={t('question.label')}
        clampDescription={false}
      />
      {value === 'cloud-fbx' && <p className="text-sm text-warning">{t('question.cloud.billing')}</p>}
      {rememberable && (
        <Checkbox
          checked={remember}
          disabled={disabled}
          onCheckedChange={(checked) => onRememberChange(checked === true)}
          label={t('question.remember')}
          description={t(remembered === 'fbx' ? 'question.rememberCloud' : remembered === 'glb' ? 'question.rememberGlb' : 'question.rememberObj')}
        />
      )}
    </div>
  )
}
