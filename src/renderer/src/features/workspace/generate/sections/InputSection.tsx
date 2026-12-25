import { useEffect, useState } from 'react'
import { History, RotateCcw } from 'lucide-react'
import { useTranslation } from '@/i18n'
import { presentError } from '@/lib/present-error'
import { useAdvanced } from '@/stores'
import { Button, IconButton, Section, SegmentedControl, toast } from '@/ui'
import { usePlanContext } from '../context'
import { BatchInput } from '../input/BatchInput'
import { ImageInput, nameOfEntry } from '../input/ImageInput'
import { MultiviewInput } from '../input/MultiviewInput'
import { TextInput } from '../input/TextInput'
import { cancelIntake } from '../intake'
import { batchPromptsOf } from '../model'
import { restorable, restoreLast } from '../restore'
import { useDraft } from '../store'
import type { InputMode } from '../store'

/** Keeps 恢复上一条 in place for longer than a double click. */
const RESTORE_HOLD_MS = 600

export function InputSection() {
  const { t } = useTranslation('generate')
  const plan = usePlanContext()
  const draft = useDraft()
  const advanced = useAdvanced()
  const multiview = plan.viewSlots.length > 0
  const [restoring, setRestoring] = useState(false)
  const offer = restorable(draft)
  const restore = (): void => {
    if (restoring) return
    setRestoring(true)
    const pressed = Date.now()
    restoreLast(plan)
      .then((outcome) => {
        if (outcome === 'missing') toast.warning(t('restore.missing'), { id: 'generate-restore' })
        else if (outcome === 'partial') toast.warning(t('restore.partial'), { id: 'generate-restore' })
      })
      .catch((thrown: unknown) => presentError(thrown, { title: t('restore.failed'), id: 'generate-restore' }))
      .finally(() => setTimeout(() => setRestoring(false), Math.max(0, RESTORE_HOLD_MS - (Date.now() - pressed))))
  }

  const reset = (): void => {
    cancelIntake()
    draft.clearInput()
  }

  useEffect(() => {
    if (draft.mode === 'multiview' && !multiview && plan.mapping !== null) draft.setMode('image')
  }, [draft, multiview, plan.mapping])

  const viewCount = Object.values(draft.views).filter((view) => view !== undefined).length
  const batchCount = batchPromptsOf(draft.batchPrompts).length + draft.batchImages.length
  const summary =
    draft.mode === 'text'
      ? draft.prompt.trim().length > 0
        ? draft.prompt.trim().replace(/\s+/g, ' ')
        : t('summary.textEmpty')
      : draft.mode === 'image'
        ? draft.image !== null
          ? t('summary.image', { name: nameOfEntry(draft.image, t('image.unnamed')) })
          : t('summary.imageEmpty')
        : draft.mode === 'multiview'
          ? t('summary.multiview', { count: viewCount })
          : t('summary.batch', { count: batchCount })

  const modes: Array<{ value: InputMode; label: string }> = [
    { value: 'text', label: t('mode.text') },
    { value: 'image', label: t('mode.image') },
    ...(multiview && (advanced || draft.mode === 'multiview' || viewCount > 0) ? [{ value: 'multiview' as const, label: t('mode.multiview') }] : []),
    ...(advanced || draft.mode === 'batch' || batchCount > 0 || draft.work?.target === 'batch' ? [{ value: 'batch' as const, label: t('mode.batch') }] : [])
  ]

  return (
    <Section
      step={advanced ? 1 : undefined}
      title={t('step.input')}
      summary={summary}
      done={plan.inputIssue === null}
      open={draft.open.input}
      onOpenChange={(open) => draft.setOpen('input', open)}
      actions={
        <>
          {(offer !== null || restoring) && (
            <Button size="sm" variant="ghost" className="h-6 px-1.5" leadingIcon={<History aria-hidden />} loading={restoring} onClick={restore} title={t('restore.hint')}>
              {t('restore.button')}
            </Button>
          )}
          <IconButton size="xs" label={t('reset')} onClick={reset}>
            <RotateCcw aria-hidden />
          </IconButton>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <SegmentedControl<InputMode> fullWidth size="sm" className="[&>button]:flex-auto" aria-label={t('mode.label')} value={draft.mode} onValueChange={draft.setMode} options={modes} />
        {draft.mode === 'text' && <TextInput />}
        {draft.mode === 'image' && <ImageInput />}
        {draft.mode === 'multiview' && multiview && <MultiviewInput />}
        {draft.mode === 'batch' && <BatchInput />}
      </div>
    </Section>
  )
}
