import type { ReactNode } from 'react'
import { RefreshCw } from 'lucide-react'
import type { AssetVersion } from '@shared/domain/asset'
import { isGenerateRequest } from '@shared/domain/provider'
import type { CloudRequest, GenerationParams } from '@shared/domain/provider'
import { ProviderBadge, Thumb } from '@/features/common'
import { useInvoke } from '@/hooks'
import { useFormat, useLocale, useText, useTranslation, pickText } from '@/i18n'
import { useModel3dCatalog, usePresetTables } from '@/stores'
import { Button, Section, Tooltip } from '@/ui'
import { imageIdsOf, regenerateRequest } from '../../frame/recipe'
import type { Shown } from '../../frame/useShown'
import { summarizePostprocess } from '../../panels/postprocessSummary'
import { useWorkspace } from '../../store'

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 text-sm">
      <dt className="shrink-0 text-muted">{label}</dt>
      <dd className="min-w-0 text-right text-fg">{children}</dd>
    </div>
  )
}

function Prompt({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-1 text-sm">
      <dt className="text-muted">{label}</dt>
      <dd data-selectable className="max-h-28 overflow-y-auto rounded-sm border border-line bg-raised px-2 py-1.5 text-fg">
        {value}
      </dd>
    </div>
  )
}

function ParamRows({ params }: { params: GenerationParams }) {
  const { t } = useTranslation('workspace')
  const f = useFormat()
  const texture = !params.texture && !params.pbr ? t('recipe.texture.none') : `${t(params.pbr ? 'recipe.texture.pbr' : 'recipe.texture.color')} · ${t(`quality.texture.${params.textureQuality}`)}`
  return (
    <>
      <Row label={t('recipe.faces')}>{params.targetFaces === null ? t('recipe.adaptive') : f.number(params.targetFaces)}</Row>
      <Row label={t('recipe.topology')}>
        {t(`topology.${params.topology}`)}
        {params.lowPoly ? ` · ${t('recipe.lowPoly')}` : ''}
      </Row>
      <Row label={t('recipe.textureRow')}>{texture}</Row>
      {params.geometryQuality === 'detailed' && <Row label={t('recipe.geometry')}>{t('recipe.geometryDetailed')}</Row>}
      {params.seed !== null && (
        <Row label={t('recipe.seed')}>
          <span data-selectable className="font-mono">
            {params.seed}
          </span>
        </Row>
      )}
    </>
  )
}

function OpRows({ request }: { request: CloudRequest }) {
  const { t } = useTranslation('workspace')
  const f = useFormat()
  switch (request.op) {
    case 'text_to_3d':
    case 'image_to_3d':
    case 'multiview_to_3d':
      return <ParamRows params={request.params} />
    case 'texture':
      return (
        <>
          <Row label={t('recipe.textureRow')}>
            {t(request.pbr ? 'recipe.texture.pbr' : 'recipe.texture.color')} · {t(`quality.texture.${request.textureQuality}`)}
          </Row>
          <Row label={t('texture.source.label')}>{t(`texture.source.${request.prompt.kind === 'multiview' ? 'image' : request.prompt.kind}`)}</Row>
        </>
      )
    case 'remesh':
      return (
        <>
          <Row label={t('remesh.mode.label')}>{t(`remesh.mode.${request.mode}.name`)}</Row>
          <Row label={t('recipe.faces')}>{request.targetFaces === null ? t('recipe.adaptive') : f.number(request.targetFaces)}</Row>
          <Row label={t('recipe.topology')}>{t(`topology.${request.topology}`)}</Row>
          <Row label={t('remesh.bake.label')}>{t(request.bakeTextures ? 'common:state.yes' : 'common:state.no')}</Row>
        </>
      )
    case 'rig':
      return (
        <>
          <Row label={t('rig.type.label')}>{t(`rig.type.${request.rigType}`)}</Row>
          <Row label={t('rig.skeleton.label')}>{t(`rig.skeleton.${request.skeleton}.name`)}</Row>
          <Row label={t('rig.format.label')}>{request.outFormat.toUpperCase()}</Row>
        </>
      )
    case 'animate':
      return (
        <>
          <Row label={t('animate.presets.label')}>{f.number(request.animations.length)}</Row>
          <Row label={t('animate.inPlace.label')}>{t(request.inPlace ? 'common:state.yes' : 'common:state.no')}</Row>
        </>
      )
    case 'convert':
      return <Row label={t('recipe.format')}>{request.format.toUpperCase()}</Row>
    case 'segment':
      return null
  }
}

function useModelLabel(request: CloudRequest | null): string | null {
  const text = useText()
  const catalog = useModel3dCatalog(request?.provider)
  if (request === null) return null
  if (isGenerateRequest(request)) {
    const model = catalog?.models.find((entry) => entry.id === request.params.model)
    return model !== undefined ? text(model.label) : request.params.model
  }
  if (request.op === 'texture' || request.op === 'rig' || request.op === 'segment') {
    if (request.model === null) return null
    const option = catalog?.opCaps[request.op]?.models.find((entry) => entry.id === request.model)
    return option !== undefined ? text(option.label) : request.model
  }
  return null
}

export function RecipeSection({ shown, version }: { shown: Shown; version: AssetVersion }) {
  const { t } = useTranslation('workspace')
  const { t: tc } = useTranslation('common')
  const f = useFormat()
  const locale = useLocale()
  const tables = usePresetTables()
  const recipe = version.recipe
  const request = recipe.kind === 'cloud' ? recipe.request : null
  const modelLabel = useModelLabel(request)
  const imageIds = request !== null ? imageIdsOf(request) : version.inputImageIds
  const images = useInvoke('images:get', { ids: imageIds }, { enabled: imageIds.length > 0 })
  const regenerate = shown.asset !== null ? regenerateRequest(shown.asset, version, shown.versions) : null

  const selection = version.preset?.selection ?? null
  const name = (row: { zh: string; en: string } | undefined): string | null => (row === undefined ? null : pickText(row, locale))
  const presetText =
    selection === null
      ? null
      : [
          name(tables?.assetTypes.find((row) => row.id === selection.assetType)),
          name(tables?.platforms.find((row) => row.id === selection.platform)),
          name(tables?.styles.find((row) => row.id === selection.style))
        ]
          .filter((part): part is string => part !== null)
          .join(' · ')

  const prompt = request !== null && request.op === 'text_to_3d' ? request.prompt : request !== null && request.op === 'texture' && request.prompt.kind === 'text' ? request.prompt.text : null
  const negative = request !== null && request.op === 'text_to_3d' ? request.negativePrompt : null
  const provider = version.provenance?.provider ?? request?.provider ?? null
  const credits = version.provenance?.creditsUsed ?? null

  return (
    <Section title={t('recipe.title')} summary={t(`op.${version.op}`)}>
      <div className="flex flex-col gap-3">
        <dl className="flex flex-col gap-1.5">
          <Row label={t('recipe.method')}>
            {recipe.kind === 'cloud' ? tc(`op.${recipe.request.op}`) : recipe.kind === 'postprocess' ? t('recipe.local') : recipe.kind === 'local_convert' ? t('recipe.localConvert', { from: recipe.from.toUpperCase() }) : recipe.kind === 'texture_edit' ? t('recipe.textureEdit', { count: recipe.images.length }) : t('recipe.imported')}
          </Row>
          {provider !== null && (
            <Row label={t('recipe.provider')}>
              <ProviderBadge provider={provider} size="md" />
            </Row>
          )}
          {modelLabel !== null && (
            <Row label={t('recipe.model')}>
              {modelLabel}
            </Row>
          )}
          {recipe.kind === 'import' && (
            <Row label={t('recipe.file')}>
              <span data-selectable className="break-all">
                {recipe.fileName}
              </span>
            </Row>
          )}
          {presetText !== null && presetText !== '' && (
            <Row label={t('recipe.preset')}>
              {presetText}
            </Row>
          )}
          {request !== null && <OpRows request={request} />}
          {credits !== null && (
            <Row label={t('recipe.credits')}>
              {version.provenance?.creditsPartial === true ? tc('cost.usedPartial', { amount: f.credits(credits) }) : f.credits(credits)}
            </Row>
          )}
          <Row label={t('recipe.created')}>
            <span className="tabular-nums">{f.dateTime(version.createdAt)}</span>
          </Row>
        </dl>
        {recipe.kind === 'postprocess' && (
          <ul className="flex flex-wrap gap-1">
            {(recipe.options.motionsOnly === true
              ? (version.pipeline?.motions?.clips ?? []).map((clip) => ({ id: clip, text: clip }))
              : summarizePostprocess(recipe.options, version.pipeline?.budget?.before ?? null, (key, values) => t(key, values ?? {}), f)
            ).map((item) => (
              <li key={item.id} className="rounded-full border border-line bg-raised px-2 py-0.5 text-xs text-muted">
                {item.text}
              </li>
            ))}
          </ul>
        )}
        {prompt !== null && prompt !== '' && <Prompt label={t('recipe.prompt')} value={prompt} />}
        {negative !== null && negative !== '' && <Prompt label={t('recipe.negative')} value={negative} />}
        {imageIds.length > 0 && (
          <div className="flex flex-col gap-1 text-sm">
            <span className="text-muted">{t('recipe.images')}</span>
            <div className="flex flex-wrap gap-1.5">
              {(images.data?.images ?? []).map((image) => (
                <Thumb key={image.id} src={image.url} size={56} fit="cover" />
              ))}
              {images.data === undefined && imageIds.map((id) => <Thumb key={id} src={null} size={56} />)}
            </div>
          </div>
        )}
        {regenerate !== null && (
          <Tooltip content={t('recipe.regenerateHint')}>
            <Button
              variant="secondary"
              size="sm"
              fullWidth
              leadingIcon={<RefreshCw aria-hidden />}
              onClick={() => {
                useWorkspace.getState().seedGenerate({ kind: 'recipe', request: regenerate })
                shown.setWhere({ module: 'generate' })
              }}
            >
              {t('recipe.regenerate')}
            </Button>
          </Tooltip>
        )}
      </div>
    </Section>
  )
}
