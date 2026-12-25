import { useMemo, useState } from 'react'
import type { BatchId } from '@shared/common'
import { ConfirmDialog } from '@/features/common'
import { useFormat, useTranslation } from '@/i18n'
import { presentError } from '@/lib/present-error'
import { useBatch, useJobList, useJobsStore } from '@/stores'
import { Button, Checkbox, Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Field, NumberField } from '@/ui'
import { groupKindOf, stopKind } from './model'

interface BatchDialogProps {
  batchId: BatchId
  onClose: () => void
}

/** Confirms `jobs:stopBatch`: running jobs stop, unsubmitted ones are held. */
export function StopBatchDialog({ batchId, onClose }: BatchDialogProps) {
  const { t } = useTranslation('queue')
  const jobs = useJobList()
  const batch = useBatch(batchId)
  const members = useMemo(() => jobs.filter((job) => job.batchId === batchId), [jobs, batchId])
  const run = groupKindOf(batch ?? null, members) !== 'generate'
  const keepsBilling = useMemo(() => members.some((job) => job.status === 'running' && stopKind(job) === 'stop_waiting'), [members])
  const confirm = async (): Promise<void> => {
    try {
      await useJobsStore.getState().stopBatch(batchId)
    } catch (thrown) {
      presentError(thrown, { title: t(run ? 'failed.stopRun' : 'failed.stopBatch'), id: `batch-stop-${batchId}` })
      throw thrown
    }
  }
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      tone="danger"
      title={t(run ? 'run.stopTitle' : 'batch.stopTitle')}
      description={t(run ? 'run.stopBody' : 'batch.stopBody')}
      confirmLabel={t(run ? 'run.stopConfirm' : 'batch.stopConfirm')}
      cancelLabel={t(run ? 'run.stopKeep' : 'batch.stopKeep')}
      onConfirm={confirm}
    >
      {keepsBilling && <p className="text-sm text-subtle">{t('batch.stopBilling')}</p>}
    </ConfirmDialog>
  )
}

/** `jobs:resumeBatch`: releases held jobs with a new budget cap, null = 不设上限. */
export function ResumeBatchDialog({ batchId, onClose }: BatchDialogProps) {
  const { t } = useTranslation('queue')
  const { t: tc } = useTranslation('common')
  const f = useFormat()
  const batch = useBatch(batchId)
  const used = batch?.actualCredits ?? 0
  const suggested = Math.max(Math.ceil(batch?.estimatedCredits ?? 0), Math.ceil(batch?.budgetCapCredits ?? 0), Math.ceil(used))
  const [noCap, setNoCap] = useState(batch === undefined || batch.budgetCapCredits === null)
  const [cap, setCap] = useState<number | null>(suggested > 0 ? suggested : null)
  const [busy, setBusy] = useState(false)

  const tooLow = !noCap && cap !== null && cap <= used
  const invalid = !noCap && (cap === null || tooLow)

  const confirm = (): void => {
    if (invalid) return
    setBusy(true)
    useJobsStore
      .getState()
      .resumeBatch(batchId, noCap ? null : cap)
      .then(onClose, (thrown: unknown) => {
        setBusy(false)
        presentError(thrown, { title: t('failed.resumeBatch'), id: `batch-resume-${batchId}` })
      })
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose()
      }}
    >
      <DialogContent size="sm" className="app-no-drag" closeLabel={tc('action.close')}>
        <DialogHeader>
          <DialogTitle>{t('batch.resumeTitle')}</DialogTitle>
          <DialogDescription>{t('batch.resumeBody', { count: batch?.held ?? 0, formatted: f.number(batch?.held ?? 0) })}</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-3">
          {batch !== undefined && (batch.actualCredits !== null || batch.estimatedCredits !== null) && (
            <p className="text-sm text-muted tabular-nums">
              {batch.estimatedCredits !== null
                ? t('batch.cost', { used: f.credits(used), estimated: f.credits(batch.estimatedCredits) })
                : t('batch.costUsedOnly', { used: f.credits(used) })}
            </p>
          )}
          {batch?.unreported === true && <p className="text-sm text-subtle">{t('batch.costUnreported')}</p>}
          <Field label={t('batch.capLabel')} hint={t('batch.capHint')} error={tooLow ? t('batch.capTooLow', { used: f.credits(used) }) : undefined} disabled={noCap}>
            <NumberField value={cap} onValueChange={setCap} min={0} step={10} allowEmpty unit={tc('unit.credits')} format={(value) => f.number(value)} />
          </Field>
          <Checkbox checked={noCap} onCheckedChange={(checked) => setNoCap(checked === true)} label={t('batch.noCap')} />
        </DialogBody>
        <DialogFooter>
          <Button variant="secondary" aria-disabled={busy || undefined} onClick={onClose}>
            {tc('action.cancel')}
          </Button>
          <Button variant="primary" loading={busy} aria-disabled={invalid || undefined} onClick={confirm}>
            {t('batch.resumeConfirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
