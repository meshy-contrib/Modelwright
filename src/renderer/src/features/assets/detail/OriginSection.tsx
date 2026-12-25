import type { ReactNode } from 'react'
import { Copy } from 'lucide-react'
import type { Asset, AssetVersion } from '@shared/domain/asset'
import { ProviderBadge, Thumb, usePresetLabel } from '@/features/common'
import { useInvoke } from '@/hooks'
import { useFormat, useTranslation } from '@/i18n'
import { IconButton, Section, toast } from '@/ui'

function Line({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 items-start gap-3">
      <dt className="w-[76px] shrink-0 text-sm leading-5 text-muted">{label}</dt>
      <dd className="flex min-w-0 flex-1 items-start gap-1.5 text-sm leading-5 text-fg">{children}</dd>
    </div>
  )
}

/** 0.02 → "2%", 0.0041 → "0.41%" */
function percent(share: number): string {
  const value = share * 100
  return `${Number(value.toPrecision(2))}%`
}

export interface OriginSectionProps {
  asset: Asset
  version: AssetVersion
}

export function OriginSection({ asset, version }: OriginSectionProps) {
  const { t } = useTranslation('assets')
  const { t: tc } = useTranslation('common')
  const f = useFormat()
  const recipe = version.recipe
  const provenance = version.provenance
  const labelOf = usePresetLabel()
  const presetLabel = version.preset === null ? null : labelOf(version.preset.selection)
  const imageIds = version.inputImageIds
  const images = useInvoke('images:get', { ids: imageIds }, { enabled: imageIds.length > 0 })

  const request = recipe.kind === 'cloud' ? recipe.request : null
  const provider = provenance?.provider ?? request?.provider ?? null
  const model = provenance?.model ?? (request !== null && 'params' in request ? request.params.model : request !== null && 'model' in request ? request.model : null)
  const prompt = version.prompt ?? (request !== null && request.op === 'text_to_3d' ? request.prompt : null)
  const negative = request !== null && request.op === 'text_to_3d' ? request.negativePrompt : null
  const method =
    recipe.kind === 'import'
      ? t('origin.imported')
      : recipe.kind === 'postprocess'
        ? `${t('versions.op.postprocess')} · ${t('origin.local')}`
        : recipe.kind === 'local_convert'
          ? t('origin.localConvert', { from: recipe.from.toUpperCase() })
          : recipe.kind === 'texture_edit'
            ? t('origin.textureEdit', { count: recipe.images.length })
            : tc(`op.${recipe.request.op}`)
  const credits = provenance?.creditsUsed ?? null
  // a motion bake runs no processing step
  const options = recipe.kind === 'postprocess' && recipe.options.motionsOnly !== true ? recipe.options : null
  // null = no triangle budget
  const budget = recipe.kind === 'postprocess' ? (version.pipeline?.budget ?? null) : null
  const outcome = budget === null ? null : budget.before <= budget.max ? 'untouched' : budget.reached ? 'reduced' : budget.after < budget.before ? 'missed' : 'over'

  const copyPrompt = (): void => {
    if (prompt === null) return
    navigator.clipboard.writeText(prompt).then(
      () => toast.success(t('toast.promptCopied')),
      () => undefined
    )
  }

  return (
    <Section title={t('origin.title')} summary={tc(`asset.origin.${asset.origin}`)} defaultOpen={false}>
      <dl className="flex flex-col gap-2">
        <Line label={t('origin.method')}>
          {method}
        </Line>
        {provider !== null && (
          <Line label={t('origin.provider')}>
            <span className="flex h-5 items-center">
              <ProviderBadge provider={provider} />
            </span>
          </Line>
        )}
        {model !== null && model !== '' && (
          <Line label={t('origin.model')}>
            <span className="truncate font-mono text-xs leading-5" data-selectable>
              {model}
            </span>
          </Line>
        )}
        {prompt !== null && prompt !== '' && (
          <Line label={t('origin.prompt')}>
            <span className="min-w-0 flex-1 break-words whitespace-pre-wrap" data-selectable>
              {prompt}
            </span>
            <IconButton size="xs" label={t('origin.copyPrompt')} className="-my-0.5 shrink-0" onClick={copyPrompt}>
              <Copy aria-hidden />
            </IconButton>
          </Line>
        )}
        {negative !== null && negative !== '' && (
          <Line label={t('origin.negativePrompt')}>
            <span className="min-w-0 flex-1 break-words whitespace-pre-wrap text-muted" data-selectable>
              {negative}
            </span>
          </Line>
        )}
        {imageIds.length > 0 && (
          <Line label={t('origin.images')}>
            <span className="flex flex-wrap gap-1.5">
              {(images.data?.images ?? []).map((image, index) => (
                <Thumb key={image.id} src={image.url} alt={t('origin.image', { index: index + 1 })} size={56} fit="cover" />
              ))}
              {images.data === undefined && imageIds.map((id) => <Thumb key={id} src={null} size={56} />)}
            </span>
          </Line>
        )}
        {recipe.kind === 'import' && (
          <Line label={t('origin.file')}>
            <span className="truncate" title={recipe.fileName} data-selectable>
              {recipe.fileName}
            </span>
          </Line>
        )}
        {presetLabel !== null && (
          <Line label={t('origin.preset')}>
            <span className="truncate" title={presetLabel}>
              {presetLabel}
            </span>
          </Line>
        )}
        {options !== null && (
          <>
            {options.triangleBudget !== null && (
              <Line label={t('origin.budget')}>
                <span className="tabular-nums">{t('origin.budgetValue', { target: f.number(options.triangleBudget.target), max: f.number(options.triangleBudget.max) })}</span>
              </Line>
            )}
            {budget !== null && outcome !== null && (
              <Line label={t('origin.reduction')}>
                <span className={outcome === 'missed' || outcome === 'over' ? 'text-warning tabular-nums' : 'tabular-nums'}>
                  {t(`origin.reductionValue.${outcome}`, {
                    before: f.number(budget.before),
                    after: f.number(budget.after),
                    max: f.number(budget.max),
                    tolerance: percent(budget.errorBound),
                    moved: percent(budget.errorUsed)
                  })}
                </span>
              </Line>
            )}
            <Line label={t('origin.lodLevels')}>
              <span className="tabular-nums">LOD0 + {options.lods.levels.length}</span>
            </Line>
            <Line label={t('origin.collider')}>
              {t(`origin.colliderMode.${options.collider.mode}`)}
            </Line>
            {options.textures.maxSize !== null && (
              <Line label={t('origin.textureCap')}>
                <span className="tabular-nums">{options.textures.maxSize} px</span>
              </Line>
            )}
          </>
        )}
        {credits !== null && (
          <Line label={t('origin.credits')}>
            <span className="tabular-nums">
              {provenance?.creditsPartial === true ? tc('cost.usedPartial', { amount: f.credits(credits) }) : credits > 0 ? f.credits(credits) : tc('cost.free')}
            </span>
          </Line>
        )}
      </dl>
    </Section>
  )
}
