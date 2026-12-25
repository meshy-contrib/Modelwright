import { useEffect } from 'react'
import { CircleCheck, ClipboardPaste, Images, LayoutGrid, Pencil, Replace, Scissors, Trash2, TriangleAlert } from 'lucide-react'
import { IMAGE_FINDING_TEXTS, describeImageFinding } from '@shared/data/checklists'
import type { InputImage } from '@shared/domain/image'
import type { Model3dProviderId } from '@shared/domain/provider'
import { ErrorCallout, Thumb } from '@/features/common'
import { dismissSheet, sortFindings, worstSeverity } from '@/features/imageprep'
import type { PreparedInput } from '@/features/imageprep'
import { useInvoke } from '@/hooks'
import { useText, useTranslation } from '@/i18n'
import { invoke } from '@/ipc/client'
import { PICTURE_ACCEPT, isPictureFile } from '@/lib/pictures'
import { presentError } from '@/lib/present-error'
import { useAdvanced } from '@/stores'
import { Badge, Button, Callout, DropZone, IconButton, Progress, Tooltip, cn, toast } from '@/ui'
import { useConceptOpen } from '../conceptOpen'
import { usePlanContext } from '../context'
import { cancelIntake, editEntry, intakeDropped, intakeFile, intakeSheet, intakeStored } from '../intake'
import { useConceptReady } from './TextInput'
import { useDraft } from '../store'
import type { ImageWork } from '../store'

export function usePasteImage(onImage: (file: Blob) => void, enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return
    const onPaste = (event: ClipboardEvent): void => {
      // the panel stays mounted (hidden) while another module is open
      const panel = document.querySelector<HTMLElement>('[data-panel="generate"]')
      if (panel === null || panel.offsetParent === null || document.querySelector('[role="dialog"]') !== null) return
      const target = event.target
      if (target instanceof HTMLElement && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return
      const file = Array.from(event.clipboardData?.files ?? []).find(isPictureFile)
      if (file === undefined) return
      event.preventDefault()
      // Chromium invents this name for a pasted bitmap
      onImage(file.name === 'image.png' ? new Blob([file], { type: file.type }) : file)
    }
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
  }, [onImage, enabled])
}

async function pasteFromClipboard(onImage: (file: Blob) => void, emptyText: string): Promise<void> {
  try {
    const clip = await invoke('images:readClipboard')
    if (clip === null) {
      toast.info(emptyText)
      return
    }
    onImage(new Blob([clip.bytes.slice()], { type: clip.mime }))
  } catch (thrown) {
    presentError(thrown)
  }
}

export function WorkProgress({ work, compact = false }: { work: ImageWork; compact?: boolean }) {
  const { t } = useTranslation('generate')
  const prep = useTranslation('imageprep').t
  const label = work.stage !== null ? prep(`stage.${work.stage}`) : t('image.preparing')
  return (
    <div className={cn('flex items-center gap-2', compact ? '' : 'rounded-md border border-line bg-raised px-3 py-2.5')}>
      <Progress className="min-w-0 flex-1" variant={work.fraction === null ? 'indeterminate' : 'determinate'} value={work.fraction !== null ? work.fraction * 100 : null} label={label} showValue={false} size="sm" />
      {!compact && (
        <Button size="sm" variant="ghost" onClick={cancelIntake}>
          {t('image.cancel')}
        </Button>
      )}
    </div>
  )
}

function usePreparedMeta(): (entry: PreparedInput) => string {
  const { t } = useTranslation('generate')
  const prep = useTranslation('imageprep').t
  return (entry) => {
    const image = entry.prepared
    const background = image.prep?.background ?? null
    return background === null || background === 'transparent'
      ? t('image.metaTransparent', { width: image.width, height: image.height })
      : t('image.meta', { width: image.width, height: image.height, background: prep(`framing.backgrounds.${background}`) })
  }
}

export function nameOfEntry(entry: PreparedInput, fallback: string): string {
  const origin = entry.source?.origin ?? entry.prepared.origin
  return origin.type === 'file' ? origin.name : fallback
}

function PreparedCard({ entry, provider, onRemove }: { entry: PreparedInput; provider: Model3dProviderId; onRemove: () => void }) {
  const { t } = useTranslation('generate')
  const prep = useTranslation('imageprep').t
  const text = useText()
  const meta = usePreparedMeta()
  const worst = worstSeverity(entry.findings)
  const advanced = useAdvanced()
  // the simple view lists the others with their fixes below the settings
  const shown = sortFindings(advanced ? entry.findings : entry.findings.filter((finding) => finding.severity === 'info')).slice(0, 3)
  const edit = (): void => void editEntry('image', provider).catch((thrown: unknown) => presentError(thrown))
  return (
    <div className="flex flex-col gap-2 rounded-md border border-line bg-raised p-2.5">
      <div className="flex gap-2.5">
        <button type="button" onClick={edit} className="group/thumb relative shrink-0 cursor-default rounded-sm" aria-label={t('image.edit')}>
          <Thumb src={entry.prepared.url} size={84} fit="contain" className="bg-[repeating-conic-gradient(var(--color-elevated)_0_25%,var(--color-active)_0_50%)] bg-[length:12px_12px]" />
          <span className="absolute inset-0 hidden items-center justify-center rounded-sm bg-scrim text-fg group-hover/thumb:flex">
            <Pencil aria-hidden className="size-4" />
          </span>
        </button>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <p className="truncate text-base text-fg" title={nameOfEntry(entry, t('image.unnamed'))}>
            {nameOfEntry(entry, t('image.unnamed'))}
          </p>
          {advanced && <p className="text-xs text-subtle tabular-nums">{meta(entry)}</p>}
          {advanced && entry.maskSource !== null && <p className="truncate text-xs text-subtle">{t(`image.maskUsed.${entry.maskSource === 'input-alpha' && entry.source?.hasAlpha === false ? 'none' : entry.maskSource}`)}</p>}
          {advanced && entry.reducedFrom != null && (
            <p className="truncate text-xs text-subtle">
              {t('image.reduced', { from: Math.max(entry.reducedFrom.width, entry.reducedFrom.height), to: Math.max(entry.source?.width ?? 0, entry.source?.height ?? 0) })}
            </p>
          )}
          <div className="mt-auto flex items-center gap-1">
            <Tooltip content={t('image.editHint')}>
              <Button size="sm" variant="secondary" leadingIcon={<Pencil aria-hidden />} onClick={edit}>
                {t('image.edit')}
              </Button>
            </Tooltip>
            <IconButton size="sm" label={t('image.remove')} variant="ghost" onClick={onRemove}>
              <Trash2 aria-hidden />
            </IconButton>
          </div>
        </div>
      </div>
      {worst === null && entry.review !== null && entry.review.verdict !== 'ready' ? (
        <p className="flex items-center gap-1.5 text-sm text-muted">
          <TriangleAlert aria-hidden className="size-3.5 shrink-0 text-warning" />
          {t('image.reviewVerdict', { verdict: prep(`ai.verdict.${entry.review.verdict}`) })}
        </p>
      ) : worst === null ? (
        <p className="flex items-center gap-1.5 text-sm text-muted">
          <CircleCheck aria-hidden className="size-3.5 shrink-0 text-success" />
          {t('image.clean')}
        </p>
      ) : (
        <div className="flex flex-col gap-1">
          {shown.map((finding, index) => (
            <p key={`${finding.id}-${index}`} className="flex items-start gap-1.5 text-sm text-muted" title={text(describeImageFinding(finding))}>
              <TriangleAlert aria-hidden className={cn('mt-0.5 size-3.5 shrink-0', finding.severity === 'block' ? 'text-danger' : finding.severity === 'warn' ? 'text-warning' : 'text-info')} />
              <span className="min-w-0">{text(IMAGE_FINDING_TEXTS[finding.id].found)}</span>
            </p>
          ))}
        </div>
      )}
    </div>
  )
}

function RecentImages({ onPick }: { onPick: (image: InputImage) => void }) {
  const { t } = useTranslation('generate')
  const recent = useInvoke('images:list', { kind: null, offset: 0, limit: 24 })
  const images = (recent.data?.images ?? []).filter((image) => image.kind !== 'source').slice(0, 8)
  if (images.length === 0) return null
  return (
    <div className="flex flex-col gap-1.5">
      <span className="flex items-center gap-1.5 text-xs text-subtle">
        <Images aria-hidden className="size-3.5" />
        {t('image.recent')}
      </span>
      <div className="grid grid-cols-4 gap-1.5">
        {images.map((image) => (
          <Tooltip key={image.id} content={t('image.reuse')}>
            <button type="button" onClick={() => onPick(image)} className="group/recent relative cursor-default rounded-sm">
              <Thumb src={image.url} size={72} fit="contain" className="w-full border-line group-hover/recent:border-accent" style={{ height: 72 }} />
              {image.kind === 'concept' && (
                <Badge size="sm" tone="cyan" className="absolute bottom-1 left-1">
                  {t('image.kind.concept')}
                </Badge>
              )}
            </button>
          </Tooltip>
        ))}
      </div>
    </div>
  )
}

export function ImageInput() {
  const { t } = useTranslation('generate')
  const plan = usePlanContext()
  const image = useDraft((s) => s.image)
  const work = useDraft((s) => s.work)
  const error = useDraft((s) => s.imageError)
  const provider = plan.provider
  const conceptReady = useConceptReady()

  const take = (file: Blob): void => void intakeFile(file, 'image', provider)
  usePasteImage(take, work === null || work.target === 'image' || work.target === 'sheet')

  const looksLikeSheet = image !== null && image.findings.some((finding) => finding.id === 'input.looks_like_sheet')

  return (
    <div className="flex flex-col gap-3">
      {work !== null ? (
        <WorkProgress work={work} />
      ) : image !== null ? (
        <>
          <PreparedCard entry={image} provider={provider} onRemove={() => useDraft.getState().setImage(null)} />
          {conceptReady && plan.viewSlots.length > 0 && !looksLikeSheet && (
            <Tooltip content={t('image.makeSheetHint')}>
              <Button size="sm" variant="secondary" className="self-start" leadingIcon={<LayoutGrid aria-hidden />} onClick={() => useConceptOpen.getState().openConcept(image.prepared)}>
                {t('image.makeSheet')}
              </Button>
            </Tooltip>
          )}
          {looksLikeSheet && plan.viewSlots.length > 0 && (
            <Callout
              tone="info"
              compact
              action={
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="sm" variant="secondary" leadingIcon={<Scissors aria-hidden />} onClick={() => void intakeSheet(image.source ?? image.prepared, provider)}>
                    {t('image.sheetSplit')}
                  </Button>
                  <Tooltip content={t('image.sheetNotHint')}>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        dismissSheet(image.prepared.id)
                        useDraft.getState().setImage({ ...image, findings: image.findings.filter((finding) => finding.id !== 'input.looks_like_sheet') })
                      }}
                    >
                      {t('image.sheetNot')}
                    </Button>
                  </Tooltip>
                </div>
              }
            >
              {t('image.sheetHint')}
            </Callout>
          )}
        </>
      ) : null}

      {error !== null && (error.target === 'image' || error.target === 'sheet') && (
        <ErrorCallout error={error.error} title={error.target === 'sheet' ? t('multiview.splitFailed') : t('image.failed')} compact onDismiss={() => useDraft.getState().patch({ imageError: null })} />
      )}

      {work === null && (
        <DropZone
          size={image === null ? 'md' : 'sm'}
          accept={PICTURE_ACCEPT}
          multiple
          onFiles={(files) => void intakeDropped(files, provider)}
          onReject={() => toast.error(t('image.notImage'))}
          icon={image === null ? undefined : <Replace aria-hidden />}
          title={image === null ? t('image.dropTitle') : t('image.replace')}
          description={image === null ? t('image.dropHint') : undefined}
        />
      )}

      {work === null && image === null && (
        <>
          <Button size="sm" variant="ghost" className="self-start" leadingIcon={<ClipboardPaste aria-hidden />} onClick={() => void pasteFromClipboard(take, t('image.pasteEmpty'))}>
            {t('image.paste')}
          </Button>
          <RecentImages onPick={(stored) => void intakeStored(stored, provider)} />
        </>
      )}
    </div>
  )
}
