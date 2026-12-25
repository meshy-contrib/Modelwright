import type { Job, JobStep } from '@shared/domain/job'
import { i18n, useFormat, useTranslation } from '@/i18n'
import type { Formatters } from '@/i18n'
import { Progress } from '@/ui'
import type { ProgressProps } from '@/ui'
import { focusStep, stepProgress } from './model'

/** "云端生成 · 精修", without unknown stages. */
export function useStepLabel(): (step: JobStep) => string {
  const { t } = useTranslation('common')
  return (step) => {
    const parts = [t(`job.step.${step.kind}`)]
    if (step.stage !== null && i18n.exists(`common:job.stage.${step.stage}`)) parts.push(t(`job.stage.${step.stage}`))
    return parts.join(' · ')
  }
}

/** "连接超时（cdn.example.com），正在重试（第 2 / 5 次）…" while a transfer is retried, else null. */
export function useStepNotice(): (step: JobStep) => string | null {
  const { t } = useTranslation('common')
  return (step) => {
    const retrying = step.retrying ?? null
    if (retrying === null) return null
    return t(`job.retrying.${retrying.reason}`, { host: retrying.host, attempt: retrying.attempt, total: retrying.maxAttempts, status: retrying.httpStatus ?? '' })
  }
}

/** Bytes for transfers, else a percentage ("约 62%" when estimated). */
function stepValueText(step: JobStep, f: Formatters, bytesText: (done: string, total: string) => string): string | null {
  const progress = stepProgress(step)
  if (step.bytes !== null && step.bytes.total !== null && step.bytes.total > 0) return bytesText(f.bytes(step.bytes.done), f.bytes(step.bytes.total))
  if (step.bytes !== null && step.bytes.done > 0 && progress.value === null) return f.bytes(step.bytes.done)
  if (progress.value === null) return null
  return f.percent(progress.value, progress.variant === 'estimated')
}

export interface JobProgressProps extends Pick<ProgressProps, 'size' | 'className'> {
  job: Job
  showLabel?: boolean
}

/** Striped = time-based estimate, indeterminate = nothing known, still = waiting for the user. */
export function JobProgress({ job, size = 'sm', showLabel = true, className }: JobProgressProps) {
  const { t } = useTranslation('queue')
  const f = useFormat()
  const stepLabel = useStepLabel()
  const step = focusStep(job)
  if (step === null) return null
  const paused = job.status === 'waiting_stopped' || job.status === 'needs_attention'
  if (job.status !== 'running' && !paused) return null
  const progress = stepProgress(step)
  if (paused && progress.value === null) return null
  const valueText = stepValueText(step, f, (done, total) => t('row.bytes', { done, total }))
  const label = stepLabel(step)
  return (
    <Progress
      value={progress.value}
      variant={paused ? 'determinate' : progress.variant}
      tone={paused ? 'warning' : 'accent'}
      size={size}
      label={showLabel ? label : undefined}
      aria-label={showLabel ? undefined : `${label} · ${t('row.progress')}`}
      showValue={showLabel && valueText !== null}
      valueText={valueText ?? undefined}
      className={className}
    />
  )
}
