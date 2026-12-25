import { Trash2 } from 'lucide-react'
import { ErrorCallout, Thumb } from '@/features/common'
import { useTranslation } from '@/i18n'
import { PICTURE_ACCEPT } from '@/lib/pictures'
import { Callout, DropZone, Field, IconButton, Textarea, toast } from '@/ui'
import { usePlanContext } from '../context'
import { intakeBatchFiles } from '../intake'
import { batchPromptsOf } from '../model'
import { useDraft } from '../store'
import { WorkProgress, nameOfEntry } from './ImageInput'

export function BatchInput() {
  const { t } = useTranslation('generate')
  const plan = usePlanContext()
  const prompts = useDraft((s) => s.batchPrompts)
  const images = useDraft((s) => s.batchImages)
  const work = useDraft((s) => s.work)
  const error = useDraft((s) => s.imageError)
  const lines = batchPromptsOf(prompts)
  const dismissError = (): void => useDraft.getState().patch({ imageError: null })

  return (
    <div className="flex flex-col gap-3">
      <Field label={t('batch.promptsLabel')}>
        <Textarea
          value={prompts}
          onChange={(event) => useDraft.getState().patch({ batchPrompts: event.target.value })}
          placeholder={t('batch.promptsPlaceholder')}
          minRows={4}
          maxRows={8}
          showCount={false}
        />
      </Field>

      <Field label={t('batch.imagesLabel')}>
        <div className="flex flex-col gap-2">
          {images.length > 0 && (
            <ul className="grid grid-cols-4 gap-1.5">
              {images.map((entry, index) => (
                <li key={entry.prepared.id} className="group/item relative" title={nameOfEntry(entry, t('image.unnamed'))}>
                  <Thumb src={entry.prepared.url} size={70} className="w-full" style={{ height: 70 }} />
                  <IconButton
                    size="xs"
                    variant="secondary"
                    label={t('batch.removeItem')}
                    className="absolute top-0.5 right-0.5 opacity-0 group-focus-within/item:opacity-100 group-hover/item:opacity-100"
                    onClick={() => useDraft.getState().patch({ batchImages: images.filter((_, i) => i !== index) })}
                  >
                    <Trash2 aria-hidden />
                  </IconButton>
                </li>
              ))}
            </ul>
          )}
          {work !== null ? (
            <WorkProgress work={work} />
          ) : (
            <DropZone
              size="sm"
              multiple
              accept={PICTURE_ACCEPT}
              title={t('batch.addImages')}
              description={t('batch.dropHint')}
              onFiles={(files) => void intakeBatchFiles(files, plan.provider)}
              onReject={() => toast.error(t('image.notImage'))}
            />
          )}
          {error !== null &&
            error.target === 'batch' &&
            (error.files !== undefined && error.files.length > 1 ? (
              <Callout tone="danger" compact title={t('batch.imagesFailed', { count: error.files.length })} onDismiss={dismissError}>
                <p data-selectable className="[overflow-wrap:anywhere]">
                  {error.files.join(' · ')}
                </p>
              </Callout>
            ) : (
              <ErrorCallout error={error.error} title={t('image.failed')} compact onDismiss={dismissError} />
            ))}
        </div>
      </Field>

      <p className="text-sm text-subtle">
        {lines.length + images.length === 0 ? t('batch.empty') : t('batch.count', { prompts: lines.length, images: images.length })}
      </p>
    </div>
  )
}
