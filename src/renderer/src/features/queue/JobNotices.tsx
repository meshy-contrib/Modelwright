import { useNavigate } from 'react-router'
import type { Job, JobNotice } from '@shared/domain/job'
import { errorMessage, useLocale, useTranslation } from '@/i18n'
import { workspacePath } from '@/lib/paths'
import { Callout, cn } from '@/ui'
import { isLostReason, resultTarget } from './model'

export function useNoticeText(): (notice: JobNotice) => string {
  const { t } = useTranslation('queue')
  const locale = useLocale()
  return (notice) => noticeSentence(notice, t, locale)
}

const NAMED_FILES = 5

export function noticeSentence(notice: JobNotice, t: (key: string, options?: Record<string, unknown>) => string, locale: Parameters<typeof errorMessage>[1]): string {
  switch (notice.type) {
    case 'rig_skipped':
      return t('notice.rigSkipped', { reason: errorMessage(notice.error, locale) })
    case 'resubmitted':
      return notice.reason === 'clip_expired'
        ? t('notice.resubmitted_clip_expired', { taskId: notice.taskId, expired: notice.expiredTaskId ?? '—' })
        : t('notice.resubmitted', { taskId: notice.taskId, reason: isLostReason(notice.reason) ? t(`attention.task_lost.reason.${notice.reason}`) : notice.reason })
    case 'motions_skipped':
      return t(`notice.motionsSkipped_${notice.reason}`, { detail: notice.detail ?? '—' })
    case 'stage_file_missing':
      return t(`notice.stageFileMissing_${notice.reason}`, { taskId: notice.taskId })
    case 'stage_kept':
      return t('notice.stageKept', { taskId: notice.taskId, reason: errorMessage(notice.error, locale) })
    case 'formats_skipped':
      return t('notice.formatsSkipped', { count: notice.formats.length, formats: notice.formats.map((format) => format.toUpperCase()).join(t('notice.formatSeparator')) })
    case 'textures_missing':
      return t('notice.texturesMissing', { files: [...notice.files.slice(0, NAMED_FILES), ...(notice.files.length > NAMED_FILES ? ['…'] : [])].join(t('notice.formatSeparator')) })
    case 'motions_partial':
      return t('notice.motionsPartial', {
        left: notice.left
          .map((left) => t(left.limit === null ? `notice.motionsPartialItemNone_${left.reason}` : `notice.motionsPartialItem_${left.reason}`, { template: t(`notice.template_${left.template}`), limit: left.limit }))
          .join(t('notice.listSeparator'))
      })
    case 'version_held_back': {
      // no codes: recovery after a restart could not check the files again
      const key = notice.codes.length > 0 ? 'notice.versionHeldBack' : 'notice.versionHeldBackUnchecked'
      return t(notice.deliverySkipped === true ? `${key}_delivery` : key, { codes: notice.codes.join(', ') })
    }
  }
}

export interface JobNoticesProps {
  job: Job
  className?: string
}

/** Warnings of a job that went on (`Job.notices`). */
export function JobNotices({ job, className }: JobNoticesProps) {
  const { t } = useTranslation('queue')
  const noticeText = useNoticeText()
  const navigate = useNavigate()
  const notices = job.notices ?? []
  if (notices.length === 0) return null
  const target = resultTarget(job)
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      {notices.map((notice) => (
        <Callout key={`${notice.type}:${notice.stepId}`} tone="warning" compact>
          <p data-selectable className="[overflow-wrap:anywhere]">
            {noticeText(notice)}
          </p>
          {target !== null && ((notice.type === 'motions_skipped' && notice.reason !== 'no_skeleton') || notice.type === 'motions_partial') && (
            <button
              type="button"
              className="mt-1 cursor-default rounded-xs text-subtle underline decoration-line-strong underline-offset-2 hover:text-fg"
              onClick={() => void navigate(workspacePath({ ...target, module: 'motion' }))}
            >
              {t('notice.openMotion')}
            </button>
          )}
          {target !== null && notice.type === 'stage_kept' && (
            <button
              type="button"
              className="mt-1 cursor-default rounded-xs text-subtle underline decoration-line-strong underline-offset-2 hover:text-fg"
              onClick={() => void navigate(workspacePath({ ...target, module: 'texture' }))}
            >
              {t('notice.openTexture')}
            </button>
          )}
          {target !== null && notice.type === 'rig_skipped' && (
            <button
              type="button"
              className="mt-1 cursor-default rounded-xs text-subtle underline decoration-line-strong underline-offset-2 hover:text-fg"
              onClick={() => void navigate(workspacePath({ ...target, module: 'rig' }))}
            >
              {t('notice.retryRig')}
            </button>
          )}
        </Callout>
      ))}
    </div>
  )
}
