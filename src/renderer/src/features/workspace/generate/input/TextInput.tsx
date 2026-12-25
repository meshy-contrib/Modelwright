import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown, Copy, History, Image as ImageIcon, Sparkles, X, Zap } from 'lucide-react'
import type { DirectorResult } from '@shared/domain/prompt'
import type { GenerationParams } from '@shared/domain/provider'
import { scaleSubtypeLabel } from '@shared/data/scale'
import { ErrorCallout } from '@/features/common'
import { useHotkey, useInvoke } from '@/hooks'
import { errorMessage, useFormat, useLocale, useText, useTranslation, pickText } from '@/i18n'
import { invoke } from '@/ipc/client'
import { asAppError } from '@/lib/errors'
import { useWorkspaceLocation } from '@/lib/paths'
import { useAdvanced } from '@/stores'
import { Badge, Button, Callout, Chip, Field, Input, RadioCards, Textarea, Tooltip, cn } from '@/ui'
import { SettingsLink, TextLink, usePlanContext } from '../context'
import { adoptDirector, directorCurrent, directorFaces, directorPreset, restoreBeforeDirector } from '../model'
import { fillLastPrompt, lastPrompt } from '../restore'
import { useDraft } from '../store'
import type { TextRoute } from '../store'

/** Keeps the spent `上一条` chip in place for longer than a double click. */
const CHIP_HOLD_MS = 600

function fill(template: string, subject: string, style: string): string {
  return template.replace('{SUBJECT}', () => subject).replace('{STYLE}', () => style)
}

export function useConceptReady(): boolean {
  const plan = usePlanContext()
  const chosen = plan.settings.image.defaultProvider
  // `tripo-image` uses the Tripo key
  return chosen !== null && plan.statuses.some((row) => row.ref.family === 'image' && row.ref.id === chosen && row.configured)
}

export function TextInput() {
  const { t } = useTranslation('generate')
  const plan = usePlanContext()
  const draft = useDraft()
  const locale = useLocale()
  const templates = useInvoke('prompt:templates', undefined)
  const conceptReady = useConceptReady()
  const advanced = useAdvanced()

  const directing = draft.directing !== null
  const limit = plan.catalog.prompt.maxChars
  const negativeLimit = plan.catalog.prompt.negativeMaxChars
  const typeRow = plan.tables.assetTypes.find((row) => row.id === plan.selection.assetType)
  const typeLabel = typeRow === undefined ? '' : pickText(typeRow, locale)
  const assetTemplate = templates.data?.assetTypes.find((row) => row.assetType === plan.selection.assetType)
  const styleTemplate = templates.data?.styles.find((row) => row.style === plan.selection.style)
  const styleSuffix = styleTemplate?.model3dSuffixEn ?? ''
  const hasStyle = styleSuffix !== '' && draft.prompt.toLowerCase().includes((styleSuffix.split(',')[0] ?? styleSuffix).trim().toLowerCase())
  const prompt = draft.prompt.trim()
  const [chipSpent, setChipSpent] = useState(false)
  const chipTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(
    () => () => {
      if (chipTimer.current !== null) clearTimeout(chipTimer.current)
    },
    []
  )
  const previous = draft.prompt === '' || chipSpent ? lastPrompt(draft) : null
  const fillPrevious = (): void => {
    if (chipSpent) return
    fillLastPrompt()
    setChipSpent(true)
    chipTimer.current = setTimeout(() => setChipSpent(false), CHIP_HOLD_MS)
  }

  const direct = (): void => {
    if (prompt.length === 0 || directing) return
    const requestId = crypto.randomUUID()
    const wanted = (): boolean => useDraft.getState().directing === requestId
    draft.patch({ directing: requestId, directError: null })
    invoke('prompt:direct', {
      requestId,
      brief: prompt,
      platform: plan.selection.platform,
      style: draft.selectionTouched ? plan.selection.style : null,
      assetType: draft.selectionTouched ? plan.selection.assetType : null,
      provider: plan.provider,
      imageIds: [],
      mode: 'auto'
    }).then(
      (result) => {
        if (wanted()) draft.patch({ directing: null, director: result, directorBrief: prompt })
      },
      (thrown: unknown) => {
        if (wanted()) draft.patch({ directing: null, directError: asAppError(thrown) })
      }
    )
  }

  const applyTemplate = (): void => {
    if (assetTemplate === undefined || prompt.length === 0) return
    draft.patch({ prompt: fill(assetTemplate.model3dPromptEn, prompt, styleSuffix).slice(0, limit) })
  }
  const addStyle = (): void => {
    if (styleSuffix === '' || prompt.length === 0) return
    draft.patch({ prompt: `${prompt}, ${styleSuffix}`.slice(0, limit) })
  }
  const negativeTerms = draft.negativePrompt
    .split(',')
    .map((term) => term.trim().toLowerCase())
    .filter((term) => term.length > 0)
  const toggleAvoid = (term: string): void => {
    const has = negativeTerms.includes(term.toLowerCase())
    const next = has
      ? draft.negativePrompt
          .split(',')
          .map((part) => part.trim())
          .filter((part) => part.length > 0 && part.toLowerCase() !== term.toLowerCase())
          .join(', ')
      : [draft.negativePrompt.trim(), term].filter((part) => part.length > 0).join(', ')
    draft.patch({ negativePrompt: negativeLimit !== null ? next.slice(0, negativeLimit) : next })
  }

  return (
    <div className="flex flex-col gap-3">
      <Textarea
        value={draft.prompt}
        onChange={(event) => draft.patch({ prompt: event.target.value, ...(event.target.value === '' ? { directing: null, directError: null } : {}) })}
        placeholder={t('text.placeholder')}
        limit={limit}
        minRows={4}
        maxRows={9}
        overLimitText={t('text.overLimit')}
        aria-label={t('mode.text')}
        footer={
          <Tooltip content={t('text.optimizeHint')}>
            <Button size="sm" variant="ghost" leadingIcon={<Sparkles aria-hidden />} loading={directing} disabled={prompt.length === 0} onClick={direct}>
              {directing ? t('text.optimizing') : t('text.optimize')}
            </Button>
          </Tooltip>
        }
      />

      {previous !== null && (
        <button
          type="button"
          onClick={fillPrevious}
          title={previous}
          aria-disabled={chipSpent || undefined}
          className={cn(
            '-mt-1.5 flex max-w-full min-w-0 cursor-default items-center gap-1 self-start rounded-full border border-line bg-raised px-2 py-0.5 text-left text-sm text-muted transition-colors duration-150',
            chipSpent ? 'opacity-50' : 'hover:border-line-strong hover:text-fg'
          )}
        >
          <History aria-hidden className="size-3.5 shrink-0 text-subtle" />
          <span className="shrink-0 text-subtle">{t('restore.chip')}</span>
          <span className="min-w-0 truncate">{previous.replace(/\s+/g, ' ').trim()}</span>
        </button>
      )}

      {advanced && assetTemplate !== undefined && (
        <div className="flex flex-wrap gap-1.5">
          <Tooltip content={t('text.templateHint')}>
            <Chip size="sm" selected={false} disabled={prompt.length === 0 || hasStyle} onClick={applyTemplate}>
              {t('text.template', { type: typeLabel })}
            </Chip>
          </Tooltip>
          <Chip size="sm" selected={hasStyle} disabled={prompt.length === 0 || hasStyle} onClick={addStyle}>
            {t('text.styleChip')}
          </Chip>
        </div>
      )}

      {draft.directError !== null && <ErrorCallout error={draft.directError} title={t('director.failed')} compact onRetry={direct} onDismiss={() => draft.patch({ directError: null })} />}
      {draft.director !== null && <DirectorCard result={draft.director} onRetry={direct} />}

      {advanced && negativeLimit !== null && (
        <Field
          label={t('text.negative')}
          extra={
            templates.data !== undefined && draft.negativePrompt.trim() === '' ? (
              <TextLink onClick={() => draft.patch({ negativePrompt: (templates.data?.negative3dEn ?? '').slice(0, negativeLimit) })}>{t('text.negativeFill')}</TextLink>
            ) : undefined
          }
          error={draft.negativePrompt.length > negativeLimit ? t('text.overLimit') : undefined}
        >
          <Input
            size="sm"
            value={draft.negativePrompt}
            onChange={(event) => draft.patch({ negativePrompt: event.target.value })}
            placeholder={t('text.negativePlaceholder')}
            suffix={
              <span className="tabular-nums">
                {draft.negativePrompt.length} / {negativeLimit}
              </span>
            }
          />
          {assetTemplate !== undefined && (
            <div className="mt-1.5 flex flex-col gap-1">
              <span className="text-xs text-subtle">{t('text.avoid')}</span>
              <div className="flex flex-wrap gap-1">
                {assetTemplate.avoidEn.map((term, index) => (
                  <Chip key={term} size="sm" selected={negativeTerms.includes(term.toLowerCase())} onClick={() => toggleAvoid(term)}>
                    {locale === 'zh-CN' ? (assetTemplate.avoidZh[index] ?? term) : term}
                  </Chip>
                ))}
              </div>
            </div>
          )}
        </Field>
      )}

      {(advanced || conceptReady) && (
      <Field label={t('text.routeLabel')}>
        <RadioCards<TextRoute>
          columns={1}
          size="sm"
          clampDescription={false}
          value={draft.textRoute === 'concept' && !conceptReady ? 'direct' : draft.textRoute}
          onValueChange={(route) => draft.patch({ textRoute: route })}
          options={[
            { value: 'direct', title: t('text.routeDirect'), description: t('text.routeDirectHint'), icon: <Zap aria-hidden /> },
            {
              value: 'concept',
              title: t('text.routeConcept'),
              description: t('text.routeConceptHint'),
              icon: <ImageIcon aria-hidden />,
              disabled: !conceptReady,
              badge: conceptReady ? (
                <Badge tone="accent" size="sm">
                  {t('text.recommended')}
                </Badge>
              ) : undefined
            }
          ]}
        />
        {!conceptReady && (
          <p className="mt-1.5 text-sm text-subtle">
            {t('text.conceptOff')} <SettingsLink section="image">{t('text.conceptSetup')}</SettingsLink>
          </p>
        )}
      </Field>
      )}
    </div>
  )
}

function DirectorCard({ result, onRetry }: { result: DirectorResult; onRetry: () => void }) {
  const { t } = useTranslation('generate')
  const plan = usePlanContext()
  const draft = useDraft()
  const text = useText()
  const f = useFormat()
  const locale = useLocale()
  const [showImage, setShowImage] = useState(false)
  const [copied, setCopied] = useState<string | null>(null)
  const [where] = useWorkspaceLocation()
  const close = (): void => draft.patch({ director: null, directorBrief: null })
  // the panel stays mounted (hidden) while another module is open
  useHotkey('escape', close, { enabled: (where.module ?? 'generate') === 'generate' })

  const typeRow = plan.tables.assetTypes.find((row) => row.id === result.asset.assetType)
  const styleRow = plan.tables.styles.find((row) => row.id === result.asset.style)
  const label = (row: { zh: string; en: string } | undefined): string => (row === undefined ? '' : pickText(row, locale))
  const presetMatches = plan.selection.assetType === result.asset.assetType && plan.selection.style === result.asset.style
  const inUse = draft.prompt.trim() === result.model3d.promptEn.trim()
  const restore = restoreBeforeDirector(draft, result)
  const current = directorCurrent(draft)
  const params = plan.params
  const s = result.params

  const applyPreset = (): void => draft.setSelection(directorPreset(plan.selection, result.asset, !draft.selectionRemembered), false)

  type Key = keyof Omit<GenerationParams, 'extra'>
  const suggestions: Array<{ id: string; label: string; value: string; applied: boolean; apply: () => void }> = []
  const suggest = <K extends Key>(key: K, labelKey: string, value: GenerationParams[K], shown: string): void => {
    suggestions.push({
      id: key,
      label: t(`director.suggest.${labelKey}`),
      value: shown,
      applied: params !== null && params[key] === value,
      apply: () => draft.setParam(key, value)
    })
  }
  const onOff = (on: boolean): string => t(on ? 'director.suggest.on' : 'director.suggest.off')
  if (plan.model !== null) {
    if (plan.model.features.includes('quad') || s.topology === 'triangle') suggest('topology', 'topology', s.topology, t(`director.suggest.${s.topology}`))
    const faces = directorFaces(plan.model, s)
    if (plan.model.faces !== null) suggest('targetFaces', 'faces', faces, f.number(faces))
    if (plan.model.features.includes('low_poly')) suggest('lowPoly', 'lowPoly', s.lowPoly, onOff(s.lowPoly))
    if (plan.model.features.includes('texture')) suggest('texture', 'texture', s.texture, onOff(s.texture))
    if (plan.model.features.includes('pbr')) suggest('pbr', 'pbr', s.pbr, onOff(s.pbr))
    if (s.textureQuality === 'standard' || plan.model.features.includes('texture_detailed')) suggest('textureQuality', 'textureQuality', s.textureQuality, t(`params.quality.${s.textureQuality}`))
  }
  if (plan.resolved !== null) {
    suggestions.push({
      id: 'rig',
      label: t('director.suggest.rig'),
      value: onOff(s.autoRig),
      applied: plan.resolved.rig.apply === s.autoRig,
      apply: () => draft.setOverrides({ rig: s.autoRig }, plan.selection)
    })
  }
  const pending = suggestions.filter((entry) => !entry.applied)
  const labelColumn = locale === 'zh-CN' ? 'grid-cols-[72px_minmax(0,1fr)_auto]' : 'grid-cols-[104px_minmax(0,1fr)_auto]'

  const copy = (id: string, value: string): void => {
    void navigator.clipboard.writeText(value).then(
      () => {
        setCopied(id)
        setTimeout(() => setCopied((current) => (current === id ? null : current)), 1500)
      },
      () => undefined
    )
  }

  return (
    <div className="flex flex-col gap-2.5 rounded-md border border-line-strong bg-raised p-2.5">
      <div className="flex items-center gap-2">
        <Sparkles aria-hidden className="size-3.5 shrink-0 text-accent-text" />
        <span className="text-sm font-semibold text-fg">{t('director.title')}</span>
        <Badge tone={result.source === 'llm' ? 'accent' : 'neutral'} size="sm">
          {result.source === 'llm' && result.llm !== null ? t('director.llm', { model: result.llm.model }) : t('director.offline')}
        </Badge>
        <button
          type="button"
          aria-label={t('director.close')}
          onClick={close}
          className="ml-auto flex size-5 cursor-default items-center justify-center rounded-xs text-subtle hover:bg-hover hover:text-fg"
        >
          <X aria-hidden className="size-3.5" />
        </button>
      </div>

      {result.source === 'offline' && result.fallback === null && (
        <p className="text-sm text-subtle">
          {t('director.offlineNote')} <SettingsLink section="llm">{t('director.offlineSetup')}</SettingsLink>
        </p>
      )}
      {result.fallback !== null && (
        <Callout tone="warning" compact title={t('director.fallback')}>
          <span className="text-sm text-muted" data-selectable>
            {errorMessage(result.fallback, locale)}
          </span>{' '}
          <TextLink className="text-sm" onClick={onRetry}>
            {t('director.retry')}
          </TextLink>
        </Callout>
      )}
      {!current && draft.prompt.trim().length > 0 && (
        <p className="text-sm text-warning">
          {t('director.outdated')} <TextLink onClick={onRetry}>{t('director.again')}</TextLink>
        </p>
      )}

      <div className="flex flex-col gap-1.5">
        <span className="text-xs text-subtle">{t('director.prompt3d')}</span>
        <p className="rounded-sm border border-line bg-surface px-2 py-1.5 text-sm text-fg" data-selectable>
          {result.model3d.promptEn}
        </p>
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant={inUse ? 'ghost' : 'secondary'}
            leadingIcon={inUse ? <Check aria-hidden /> : undefined}
            aria-disabled={inUse || undefined}
            onClick={() => {
              const negative = result.model3d.negativeEn.trim()
              draft.patch({
                ...adoptDirector(draft, result),
                ...(negative.length > 0 && plan.catalog.prompt.negativeMaxChars !== null && draft.negativePrompt.trim() === '' ? { negativePrompt: negative } : {})
              })
            }}
          >
            {inUse ? t('director.used') : t('director.use')}
          </Button>
          {restore !== null && (
            <TextLink onClick={() => draft.patch(restore)}>
              {t('director.restore')}
            </TextLink>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2">
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="text-xs text-subtle">{t('director.recognized')}</span>
          <span className="text-sm text-fg">
            {t('director.recognizedValue', { type: label(typeRow), style: label(styleRow) })}
            {result.asset.sizeSubtype !== null && (
              <span className="text-muted">
                {' · '}
                {text(scaleSubtypeLabel(result.asset.sizeSubtype))}
              </span>
            )}
            {result.asset.sizeSubtype === null && result.asset.sizeMeters !== null && <span className="text-muted"> · {f.meters(result.asset.sizeMeters)}</span>}
          </span>
        </div>
        <Button size="sm" variant={presetMatches ? 'ghost' : 'secondary'} aria-disabled={presetMatches || undefined} leadingIcon={presetMatches ? <Check aria-hidden /> : undefined} onClick={applyPreset}>
          {presetMatches ? t('director.presetApplied') : t('director.applyPreset')}
        </Button>
      </div>

      {suggestions.length > 0 && (
        <div className="flex flex-col gap-1">
          <div className="flex items-center">
            <span className="text-xs text-subtle">{t('director.suggestions')}</span>
            {pending.length > 1 && (
              <TextLink className="ml-auto text-xs" onClick={() => pending.forEach((entry) => entry.apply())}>
                {t('director.applyAll')}
              </TextLink>
            )}
          </div>
          <ul className={cn('grid items-center gap-x-2 text-sm', labelColumn)}>
            {pending.map((entry) => (
              <li key={entry.id} className="contents">
                <span className="flex min-h-6 items-center text-muted">{entry.label}</span>
                <span className="min-w-0 truncate text-fg tabular-nums">{entry.value}</span>
                <TextLink className="text-xs" onClick={entry.apply}>
                  {t('director.apply')}
                </TextLink>
              </li>
            ))}
            {pending.length < suggestions.length && (
              <li className="col-span-3 flex min-h-6 items-start gap-1.5 py-0.5 text-subtle">
                <Check aria-hidden className="mt-1 size-3 shrink-0" />
                <span className="min-w-0">{pending.length === 0 ? t('director.allApplied') : t('director.someApplied', { count: suggestions.length - pending.length })}</span>
              </li>
            )}
            <li className="contents">
              <span className="flex min-h-6 items-center self-start text-muted">{t('director.suggest.pipeline')}</span>
              <span className="col-span-2 min-w-0 py-0.5 text-fg">
                {t(s.pipeline === 'multiview_to_3d' ? 'director.suggest.pipelineMultiview' : s.pipeline === 'image_to_3d' ? 'director.suggest.pipelineImage' : 'director.suggest.pipelineText')}
              </span>
            </li>
          </ul>
        </div>
      )}

      {result.source === 'llm' && (
        <div className={cn('grid items-center gap-x-2 text-sm', labelColumn)}>
          <span className="text-muted">{t('director.name')}</span>
          <span className="min-w-0 truncate text-fg">
            {locale === 'zh-CN' ? result.asset.nameZh : result.asset.nameEn}
            <span className="pl-1.5 font-mono text-xs text-subtle">{result.asset.slug}</span>
          </span>
          {(draft.name !== null || draft.slug !== null) && (
            <TextLink className="text-xs" onClick={() => draft.patch({ name: null, slug: null })}>
              {t('director.useName')}
            </TextLink>
          )}
        </div>
      )}

      {result.warnings.map((warning, index) => (
        <Callout key={`${warning.code}-${index}`} tone={warning.code === 'ip_risk' || warning.code === 'multiple_objects' ? 'warning' : 'info'} compact>
          <span className="text-sm">{text(warning.message)}</span>
        </Callout>
      ))}

      {result.splitSuggestions.length > 0 && (
        <div className="flex flex-col gap-1">
          <span className="text-sm text-muted">{t('director.split')}</span>
          <div className="flex flex-wrap gap-1">
            {result.splitSuggestions.map((item) => (
              <Chip
                key={item}
                size="sm"
                selected={false}
                onClick={() => draft.patch({ batchPrompts: [draft.batchPrompts.trim(), item].filter((line) => line.length > 0).join('\n') })}
              >
                + {item}
              </Chip>
            ))}
          </div>
        </div>
      )}

      <div className="flex flex-col gap-1.5">
        <button
          type="button"
          aria-expanded={showImage}
          onClick={() => setShowImage(!showImage)}
          className="flex cursor-default items-center gap-1 self-start rounded-xs text-xs text-subtle hover:text-fg"
        >
          <ChevronDown aria-hidden className={cn('size-3 transition-transform', !showImage && '-rotate-90')} />
          {t('director.imagePrompt')}
        </button>
        {showImage &&
          (
            [
              ['zh', t('director.imagePromptZh'), result.image.promptZh],
              ['en', t('director.imagePromptEn'), result.image.promptEn]
            ] as const
          ).map(([id, name, value]) => (
            <div key={id} className="flex flex-col gap-1 rounded-sm border border-line bg-surface px-2 py-1.5">
              <div className="flex items-center">
                <span className="text-xs text-subtle">{name}</span>
                <button type="button" onClick={() => copy(id, value)} className="ml-auto flex cursor-default items-center gap-1 rounded-xs text-xs text-subtle hover:text-fg">
                  {copied === id ? <Check aria-hidden className="size-3" /> : <Copy aria-hidden className="size-3" />}
                  {copied === id ? t('director.copied') : t('director.copy')}
                </button>
              </div>
              <p className="max-h-24 overflow-y-auto text-xs text-muted" data-selectable>
                {value}
              </p>
            </div>
          ))}
      </div>
    </div>
  )
}
